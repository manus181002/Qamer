-- Qamar security follow-up: server-side PIN throttling and idempotent manual wallet credits.
-- This migration does not change existing wallet balances or account restriction rows.

-- Identifies the latest Edge Function restriction attempt so compensation after
-- an audit-write failure cannot overwrite a newer concurrent admin action.
alter table public.qamar_account_restrictions
  add column if not exists last_operation_id uuid;
alter table public.qamar_account_admin_events
  add column if not exists operation_id uuid;
create unique index if not exists qamar_account_admin_events_operation_id_idx
  on public.qamar_account_admin_events(operation_id)
  where operation_id is not null;

-- ---------------------------------------------------------------------------
-- Parent PIN: one shared failure budget per authenticated parent, enforced in
-- the database so direct RPC calls and simultaneous requests cannot bypass it.
-- Five failures trigger a 15-minute lock. A successful verification resets it.
-- ---------------------------------------------------------------------------
create table if not exists public.qamar_parent_pin_attempts (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  failed_attempts smallint not null default 0 check (failed_attempts between 0 and 5),
  locked_until timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.qamar_parent_pin_attempts enable row level security;
revoke all on public.qamar_parent_pin_attempts from public, anon, authenticated, service_role;

create or replace function private.qamar_check_parent_pin(
  p_owner_id uuid,
  p_profile_id uuid,
  p_pin text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_failed smallint;
  v_locked_until timestamptz;
  v_now timestamptz := clock_timestamp();
  v_matches boolean := false;
begin
  if p_owner_id is null or p_profile_id is null then
    return 'invalid';
  end if;

  select pc.parent_pin_hash into v_hash
  from public.qamar_parental_controls pc
  where pc.audience_profile_id = p_profile_id;
  if v_hash is null then
    return 'not_set';
  end if;

  insert into public.qamar_parent_pin_attempts(owner_id)
  values (p_owner_id)
  on conflict (owner_id) do nothing;

  select a.failed_attempts, a.locked_until
    into v_failed, v_locked_until
  from public.qamar_parent_pin_attempts a
  where a.owner_id = p_owner_id
  for update;

  v_now := clock_timestamp();
  if v_locked_until is not null and v_locked_until > v_now then
    return 'locked';
  end if;
  if v_locked_until is not null then
    v_failed := 0;
  end if;

  if p_pin is not null and p_pin ~ '^[0-9]{4,6}$' then
    v_matches := v_hash = extensions.crypt(p_pin, v_hash);
  end if;

  if v_matches then
    update public.qamar_parent_pin_attempts
    set failed_attempts = 0, locked_until = null, updated_at = v_now
    where owner_id = p_owner_id;
    return 'verified';
  end if;

  v_failed := least(coalesce(v_failed, 0) + 1, 5)::smallint;
  update public.qamar_parent_pin_attempts
  set failed_attempts = v_failed,
      locked_until = case when v_failed >= 5 then v_now + interval '15 minutes' else null end,
      updated_at = v_now
  where owner_id = p_owner_id;
  return case when v_failed >= 5 then 'locked' else 'invalid' end;
end;
$$;
revoke all on function private.qamar_check_parent_pin(uuid, uuid, text) from public, anon, authenticated, service_role;

-- Replace the existing boolean RPC without changing its signature. Locked callers
-- receive a distinct error so the UI can explain the cooldown without leaking PIN data.
create or replace function public.verify_qamar_parent_pin(p_profile_id uuid, p_pin text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_result text;
begin
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    return false;
  end if;

  v_result := private.qamar_check_parent_pin(v_owner, p_profile_id, p_pin);
  if v_result = 'locked' then
    raise exception using errcode = '42501', message = 'parent_pin_locked';
  end if;
  return v_result = 'verified';
end;
$$;
revoke all on function public.verify_qamar_parent_pin(uuid, text) from public, anon;
grant execute on function public.verify_qamar_parent_pin(uuid, text) to authenticated;

-- Route direct lesson requests through the same server-side attempt budget.
create or replace function public.request_qamar_live_session(
  p_teacher_id uuid,
  p_student_profile_id uuid,
  p_subject text,
  p_parent_pin text
)
returns table (out_session_id uuid, out_room_code text, out_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_teacher_verified boolean;
  v_session_id uuid;
  v_room text;
  v_pin_result text;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_student_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  select tp.is_verified into v_teacher_verified
  from public.qamar_teacher_profiles tp
  where tp.user_id = p_teacher_id;
  if not coalesce(v_teacher_verified, false) then
    raise exception using errcode = '42501', message = 'teacher_not_verified';
  end if;

  v_pin_result := private.qamar_check_parent_pin(v_owner, p_student_profile_id, p_parent_pin);
  if v_pin_result = 'not_set' then
    raise exception using errcode = 'P0001', message = 'parent_pin_not_set';
  elsif v_pin_result = 'locked' then
    raise exception using errcode = '42501', message = 'parent_pin_locked';
  elsif v_pin_result <> 'verified' then
    raise exception using errcode = '42501', message = 'parent_pin_invalid';
  end if;

  insert into public.qamar_live_sessions (teacher_id, student_profile_id, subject, parent_consent_at)
  values (p_teacher_id, p_student_profile_id, nullif(btrim(coalesce(p_subject, '')), ''), now())
  returning id, room_code into v_session_id, v_room;
  return query select v_session_id, v_room, 'requested'::text;
end;
$$;
revoke all on function public.request_qamar_live_session(uuid, uuid, text, text) from public, anon;
grant execute on function public.request_qamar_live_session(uuid, uuid, text, text) to authenticated;

-- Scheduled lesson booking is another direct PIN verification path; preserve its
-- existing validations and booking contract while applying the same lockout.
create or replace function public.request_qamar_scheduled_live_session(
  p_teacher_id uuid,
  p_student_profile_id uuid,
  p_subject text,
  p_parent_pin text,
  p_scheduled_at timestamptz,
  p_duration_minutes integer
)
returns table(session_id uuid, room_code text, status text, price_sar numeric)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_pin_result text;
  v_price numeric;
  v_status text;
  v_session_id uuid;
  v_room text;
  v_end timestamptz;
  v_local time;
  v_weekday integer;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_scheduled_at is null or p_scheduled_at <= now() then
    raise exception using errcode = '22023', message = 'invalid_schedule';
  end if;
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_student_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  select tp.live_price_sar, tp.live_pricing_status into v_price, v_status
  from public.qamar_teacher_profiles tp
  where tp.user_id = p_teacher_id and tp.is_verified = true and tp.is_available = true;
  if v_status is null then
    raise exception using errcode = '42501', message = 'teacher_not_available';
  end if;
  if v_status <> 'approved' then
    raise exception using errcode = 'P0001', message = 'teacher_pricing_not_approved';
  end if;
  if p_duration_minutes <> (select live_duration_minutes from public.qamar_teacher_profiles where user_id = p_teacher_id) then
    raise exception using errcode = '22023', message = 'duration_not_allowed';
  end if;
  v_end := p_scheduled_at + make_interval(mins => p_duration_minutes);
  v_local := (p_scheduled_at at time zone 'Asia/Riyadh')::time;
  v_weekday := extract(isodow from (p_scheduled_at at time zone 'Asia/Riyadh'))::integer % 7;
  if not exists (
    select 1 from public.qamar_teacher_availability a
    where a.teacher_id = p_teacher_id and a.is_active and a.weekday = v_weekday
      and v_local >= a.starts_at and (v_end at time zone 'Asia/Riyadh')::time <= a.ends_at
  ) then
    raise exception using errcode = 'P0001', message = 'outside_teacher_availability';
  end if;
  if exists (
    select 1 from public.qamar_live_sessions s
    where s.teacher_id = p_teacher_id and s.status in ('requested', 'accepted', 'live')
      and s.scheduled_at < v_end
      and (s.scheduled_at + make_interval(mins => s.duration_minutes)) > p_scheduled_at
  ) then
    raise exception using errcode = '23P01', message = 'lesson_slot_taken';
  end if;

  v_pin_result := private.qamar_check_parent_pin(v_owner, p_student_profile_id, p_parent_pin);
  if v_pin_result = 'not_set' then
    raise exception using errcode = 'P0001', message = 'parent_pin_not_set';
  elsif v_pin_result = 'locked' then
    raise exception using errcode = '42501', message = 'parent_pin_locked';
  elsif v_pin_result <> 'verified' then
    raise exception using errcode = '42501', message = 'parent_pin_invalid';
  end if;

  insert into public.qamar_live_sessions(
    teacher_id, student_profile_id, subject, status, parent_consent_at,
    scheduled_at, duration_minutes, price_sar, payment_status
  ) values (
    p_teacher_id, p_student_profile_id, nullif(btrim(coalesce(p_subject, '')), ''),
    'requested', now(), p_scheduled_at, p_duration_minutes, v_price,
    case when v_price > 0 then 'pending' else 'not_required' end
  ) returning id, room_code into v_session_id, v_room;
  return query select v_session_id, v_room, 'requested'::text, v_price;
end;
$$;
revoke all on function public.request_qamar_scheduled_live_session(uuid, uuid, text, text, timestamptz, integer) from public, anon;
grant execute on function public.request_qamar_scheduled_live_session(uuid, uuid, text, text, timestamptz, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Manual wallet credit idempotency. The unique request key is serialized before
-- balance mutation; retries with the same payload return the existing event and
-- cannot credit a second time. A key cannot be reused for a different operation.
-- ---------------------------------------------------------------------------
alter table public.qamar_admin_wallet_events
  add column if not exists idempotency_key uuid,
  add column if not exists transaction_id uuid references public.qamar_wallet_transactions(id) on delete set null;
create unique index if not exists qamar_admin_wallet_events_idempotency_key_idx
  on public.qamar_admin_wallet_events(idempotency_key)
  where idempotency_key is not null;

create or replace function public.admin_credit_qamar_wallet(
  p_owner_id uuid,
  p_amount_sar numeric,
  p_note text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_amount numeric(12,2);
  v_before numeric(12,2);
  v_tx_id uuid;
  v_event_id uuid;
  v_note text := btrim(coalesce(p_note, ''));
  v_existing public.qamar_admin_wallet_events%rowtype;
begin
  if not public.has_qamar_admin_permission('wallet') then
    raise exception using errcode = '42501', message = 'wallet_permission_required';
  end if;
  if p_owner_id is null or p_amount_sar is null or p_amount_sar <= 0 or p_amount_sar > 100000
     or p_idempotency_key is null or char_length(v_note) not between 4 and 500 then
    raise exception using errcode = '22023', message = 'invalid_wallet_credit';
  end if;
  v_amount := round(p_amount_sar, 2);
  if v_amount <= 0 then
    raise exception using errcode = '22023', message = 'invalid_wallet_credit';
  end if;

  -- Hash collisions only serialize unrelated requests; they never merge their keys.
  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text, 7319));
  select e.* into v_existing
  from public.qamar_admin_wallet_events e
  where e.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.account_id is distinct from p_owner_id
       or v_existing.admin_id is distinct from (select auth.uid())
       or v_existing.amount_sar is distinct from v_amount
       or v_existing.note is distinct from v_note then
      raise exception using errcode = '22023', message = 'idempotency_key_reused';
    end if;
    return coalesce(v_existing.id, v_existing.transaction_id);
  end if;

  if not exists (select 1 from auth.users u where u.id = p_owner_id) then
    raise exception using errcode = 'P0002', message = 'account_not_found';
  end if;
  insert into public.qamar_wallets(owner_id, balance_sar)
  values (p_owner_id, 0)
  on conflict (owner_id) do nothing;
  select w.balance_sar into v_before
  from public.qamar_wallets w
  where w.owner_id = p_owner_id
  for update;

  update public.qamar_wallets
  set balance_sar = balance_sar + v_amount, updated_at = now()
  where owner_id = p_owner_id;
  insert into public.qamar_wallet_transactions(owner_id, amount_sar, transaction_type, status, note, admin_id)
  values (p_owner_id, v_amount, 'admin_credit', 'completed', v_note, (select auth.uid()))
  returning id into v_tx_id;
  insert into public.qamar_admin_wallet_events(
    account_id, admin_id, action, amount_sar, previous_balance_sar,
    new_balance_sar, note, idempotency_key, transaction_id
  ) values (
    p_owner_id, (select auth.uid()), 'manual_credit', v_amount,
    v_before, v_before + v_amount, v_note, p_idempotency_key, v_tx_id
  ) returning id into v_event_id;
  return v_event_id;
end;
$$;
revoke all on function public.admin_credit_qamar_wallet(uuid, numeric, text, uuid) from public, anon;
grant execute on function public.admin_credit_qamar_wallet(uuid, numeric, text, uuid) to authenticated;

-- Fail closed for older clients that still call the unsafe 3-argument RPC. The
-- updated dashboard uses the 4-argument idempotent contract after deployment.
create or replace function public.admin_credit_qamar_wallet(p_owner_id uuid, p_amount_sar numeric, p_note text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.has_qamar_admin_permission('wallet') then
    raise exception using errcode = '42501', message = 'wallet_permission_required';
  end if;
  raise exception using errcode = '22023', message = 'idempotency_key_required';
end;
$$;
revoke all on function public.admin_credit_qamar_wallet(uuid, numeric, text) from public, anon;
grant execute on function public.admin_credit_qamar_wallet(uuid, numeric, text) to authenticated;

-- Fail-closed assertions for the grants and invariants this migration introduces.
do $$
begin
  if has_function_privilege('anon', 'public.admin_credit_qamar_wallet(uuid,numeric,text,uuid)', 'EXECUTE') then
    raise exception 'anon must not execute manual wallet credit';
  end if;
  if has_function_privilege('authenticated', 'private.qamar_check_parent_pin(uuid,uuid,text)', 'EXECUTE') then
    raise exception 'clients must not execute the private PIN helper';
  end if;
  if not has_function_privilege('authenticated', 'public.admin_credit_qamar_wallet(uuid,numeric,text,uuid)', 'EXECUTE') then
    raise exception 'authenticated dashboard RPC grant missing';
  end if;
end;
$$;


-- Full-result-set search for the activity screen. The legacy 3-argument RPC
-- remains available while the dashboard migrates to this server-filtered path.
create or replace function public.search_qamar_admin_activity(
  p_limit integer default 50,
  p_offset integer default 0,
  p_event_type text default 'all',
  p_search text default null
)
returns table (
  event_id text,
  owner_id uuid,
  account_name text,
  event_type text,
  occurred_at timestamptz,
  related_video_id uuid,
  related_title text,
  watch_seconds integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'invalid_pagination';
  end if;
  if coalesce(p_event_type, 'all') not in ('all', 'account_created', 'video_uploaded', 'video_viewed', 'watch_session', 'commented', 'liked', 'saved', 'account_suspended', 'account_restored') then
    raise exception using errcode = '22023', message = 'invalid_activity_filter';
  end if;
  if v_search is not null and (char_length(v_search) < 2 or char_length(v_search) > 120 or v_search ~ '[%_]') then
    raise exception using errcode = '22023', message = 'invalid_activity_search';
  end if;

  return query
  with activity as (
    select 'profile:' || p.id::text || ':' || extract(epoch from p.created_at)::bigint::text as event_id,
      p.id as owner_id, coalesce(nullif(p.display_name, ''), 'حساب بلا اسم') as account_name,
      'account_created'::text as event_type, p.created_at as occurred_at,
      null::uuid as related_video_id, null::text as related_title, null::integer as watch_seconds
    from public.profiles p

    union all
    select 'upload:' || vs.id::text, vs.submitted_by, coalesce(nullif(p.display_name, ''), 'حساب بلا اسم'),
      'video_uploaded'::text, vs.submitted_at, vs.id, vs.title, null::integer
    from public.video_submissions vs join public.profiles p on p.id = vs.submitted_by

    union all
    select 'view:' || vv.video_submission_id::text || ':' || vv.audience_profile_id::text,
      ap.owner_id, coalesce(nullif(p.display_name, ''), 'حساب بلا اسم'),
      'video_viewed'::text, vv.viewed_at, vs.id, vs.title, null::integer
    from public.qamar_video_views vv
    join public.audience_profiles ap on ap.id = vv.audience_profile_id
    join public.profiles p on p.id = ap.owner_id
    join public.video_submissions vs on vs.id = vv.video_submission_id

    union all
    select 'watch:' || ws.id::text, ap.owner_id, coalesce(nullif(p.display_name, ''), 'حساب بلا اسم'),
      'watch_session'::text, ws.started_at, null::uuid, null::text, ws.seconds_watched
    from public.qamar_watch_sessions ws
    join public.audience_profiles ap on ap.id = ws.audience_profile_id
    join public.profiles p on p.id = ap.owner_id

    union all
    select 'comment:' || c.id::text, ap.owner_id, coalesce(nullif(p.display_name, ''), 'حساب بلا اسم'),
      'commented'::text, c.created_at, vs.id, vs.title, null::integer
    from public.video_comments c
    join public.audience_profiles ap on ap.id = c.audience_profile_id
    join public.profiles p on p.id = ap.owner_id
    join public.video_submissions vs on vs.id = c.video_submission_id

    union all
    select 'like:' || l.video_submission_id::text || ':' || l.audience_profile_id::text,
      ap.owner_id, coalesce(nullif(p.display_name, ''), 'حساب بلا اسم'),
      'liked'::text, l.created_at, vs.id, vs.title, null::integer
    from public.video_likes l
    join public.audience_profiles ap on ap.id = l.audience_profile_id
    join public.profiles p on p.id = ap.owner_id
    join public.video_submissions vs on vs.id = l.video_submission_id

    union all
    select 'save:' || s.video_submission_id::text || ':' || s.audience_profile_id::text,
      ap.owner_id, coalesce(nullif(p.display_name, ''), 'حساب بلا اسم'),
      'saved'::text, s.created_at, vs.id, vs.title, null::integer
    from public.video_saves s
    join public.audience_profiles ap on ap.id = s.audience_profile_id
    join public.profiles p on p.id = ap.owner_id
    join public.video_submissions vs on vs.id = s.video_submission_id

    union all
    select 'account-admin:' || e.id::text, e.owner_id, coalesce(nullif(p.display_name, ''), 'حساب محذوف'),
      case when e.action = 'suspend' then 'account_suspended' else 'account_restored' end,
      e.created_at, null::uuid, e.reason, null::integer
    from public.qamar_account_admin_events e
    left join public.profiles p on p.id = e.owner_id
  )
  select a.event_id, a.owner_id, a.account_name, a.event_type, a.occurred_at,
         a.related_video_id, a.related_title, a.watch_seconds
  from activity a
  where (p_event_type = 'all' or a.event_type = p_event_type)
    and (v_search is null or a.account_name ilike '%' || v_search || '%'
         or coalesce(a.related_title, '') ilike '%' || v_search || '%'
         or coalesce(a.related_title, '') ilike '%' || replace(v_search, ' ', '%') || '%')
  order by a.occurred_at desc, a.event_id desc
  limit p_limit offset p_offset;
end;
$$;
revoke all on function public.search_qamar_admin_activity(integer, integer, text, text) from public, anon;
grant execute on function public.search_qamar_admin_activity(integer, integer, text, text) to authenticated;
