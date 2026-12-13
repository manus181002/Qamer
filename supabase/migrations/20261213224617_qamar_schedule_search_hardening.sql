-- Follow-up hardening: serialize scheduled lesson slots and treat LIKE metacharacters literally.
-- No existing bookings or user data are modified.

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
  -- Serialize schedule checks per teacher so concurrent requests cannot both pass.
  perform pg_advisory_xact_lock(hashtextextended(p_teacher_id::text, 8172));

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
  v_pattern text;
begin
  v_pattern := replace(replace(replace(v_search, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_');
  if not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'invalid_pagination';
  end if;
  if coalesce(p_event_type, 'all') not in ('all', 'account_created', 'video_uploaded', 'video_viewed', 'watch_session', 'commented', 'liked', 'saved', 'account_suspended', 'account_restored') then
    raise exception using errcode = '22023', message = 'invalid_activity_filter';
  end if;
  if v_search is not null and (char_length(v_search) < 2 or char_length(v_search) > 120) then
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
    and (v_search is null or a.account_name ilike '%' || v_pattern || '%' escape chr(92)
         or coalesce(a.related_title, '') ilike '%' || v_pattern || '%' escape chr(92)
         or coalesce(a.related_title, '') ilike '%' || replace(v_pattern, ' ', '%') || '%' escape chr(92))
  order by a.occurred_at desc, a.event_id desc
  limit p_limit offset p_offset;
end;
$$;
revoke all on function public.search_qamar_admin_activity(integer, integer, text, text) from public, anon;
grant execute on function public.search_qamar_admin_activity(integer, integer, text, text) to authenticated;

-- Serialize account restriction Edge Function operations while auth and audit writes run.
create table if not exists public.qamar_account_restriction_locks (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  operation_id uuid not null,
  locked_until timestamptz not null
);
alter table public.qamar_account_restriction_locks enable row level security;
revoke all on public.qamar_account_restriction_locks from public, anon, authenticated;
grant select, insert, update, delete on public.qamar_account_restriction_locks to service_role;

create or replace function public.claim_qamar_account_restriction_lock(p_owner_id uuid, p_operation_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_acquired_owner uuid;
begin
  if p_owner_id is null or p_operation_id is null then
    raise exception using errcode = '22023', message = 'invalid_restriction_lock';
  end if;
  insert into public.qamar_account_restriction_locks as held(owner_id, operation_id, locked_until)
  values (p_owner_id, p_operation_id, clock_timestamp() + interval '5 minutes')
  on conflict (owner_id) do update
    set operation_id = excluded.operation_id,
        locked_until = excluded.locked_until
    where held.locked_until <= clock_timestamp()
  returning owner_id into v_acquired_owner;
  return v_acquired_owner is not null;
end;
$$;
revoke all on function public.claim_qamar_account_restriction_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_qamar_account_restriction_lock(uuid, uuid) to service_role;

create or replace function public.release_qamar_account_restriction_lock(p_owner_id uuid, p_operation_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_released_owner uuid;
begin
  delete from public.qamar_account_restriction_locks
  where owner_id = p_owner_id and operation_id = p_operation_id
  returning owner_id into v_released_owner;
  return v_released_owner is not null;
end;
$$;
revoke all on function public.release_qamar_account_restriction_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_qamar_account_restriction_lock(uuid, uuid) to service_role;

do $$
begin
  if has_function_privilege('anon', 'public.claim_qamar_account_restriction_lock(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.claim_qamar_account_restriction_lock(uuid,uuid)', 'EXECUTE') then
    raise exception 'restriction lock must be service_role only';
  end if;
  if not has_function_privilege('service_role', 'public.claim_qamar_account_restriction_lock(uuid,uuid)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.release_qamar_account_restriction_lock(uuid,uuid)', 'EXECUTE') then
    raise exception 'service_role restriction lock grants missing';
  end if;
end;
$$;
