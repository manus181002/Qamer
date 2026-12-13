-- Qamar account enforcement, privacy-limited admin activity, and moderation metrics.
-- Apply after 20261213110000_qamar_admin_control_center.sql.

create table if not exists public.qamar_account_restrictions (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'suspended')),
  reason text,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  constraint qamar_account_restriction_reason_check check (
    (status = 'active' and reason is null and expires_at is null)
    or (status = 'suspended' and char_length(btrim(coalesce(reason, ''))) between 4 and 500)
  )
);

comment on table public.qamar_account_restrictions is
  'Current account access restriction. Client access is denied; changes are made by the admin-account-restriction Edge Function.';

alter table public.qamar_account_restrictions enable row level security;
revoke all on public.qamar_account_restrictions from public, anon, authenticated;
grant select, insert, update, delete on public.qamar_account_restrictions to service_role;

create table if not exists public.qamar_account_admin_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  admin_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('suspend', 'restore')),
  reason text,
  duration_hours integer,
  created_at timestamptz not null default now(),
  constraint qamar_account_admin_event_reason_check check (
    (action = 'suspend' and char_length(btrim(coalesce(reason, ''))) between 4 and 500)
    or action = 'restore'
  ),
  constraint qamar_account_admin_event_duration_check check (
    duration_hours is null or duration_hours between 1 and 876000
  )
);

create index if not exists qamar_account_admin_events_owner_created_idx
  on public.qamar_account_admin_events (owner_id, created_at desc);

alter table public.qamar_account_admin_events enable row level security;
revoke all on public.qamar_account_admin_events from public, anon, authenticated;
grant select, insert on public.qamar_account_admin_events to service_role;

create or replace function public.qamar_current_account_is_suspended()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.qamar_account_restrictions r
    where r.owner_id = (select auth.uid())
      and r.status = 'suspended'
      and (r.expires_at is null or r.expires_at > now())
  );
$$;
revoke all on function public.qamar_current_account_is_suspended() from public, anon;
grant execute on function public.qamar_current_account_is_suspended() to authenticated;

-- Feed and video-access RPCs share this matcher; returning false also blocks
-- security-definer feed reads from an account holding an unexpired old JWT.
create or replace function private.qamar_video_matches_profile(
  p_video_id uuid,
  p_profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not public.qamar_current_account_is_suspended() and exists (
    select 1
    from public.video_submissions vs
    join public.audience_profiles ap
      on ap.id = p_profile_id and ap.owner_id = (select auth.uid())
    join public.audience_preferences pref
      on pref.audience_profile_id = ap.id
    where vs.id = p_video_id
      and vs.status = 'approved'
      and ap.age_band = any(vs.target_age_bands)
      and vs.languages && pref.languages
      and (
        pref.music_preference = 'any'
        or coalesce(vs.audio_policy, 'any') = pref.music_preference
        or (coalesce(vs.audio_policy, 'any') = 'any' and pref.music_preference = 'with_music')
        or (pref.music_preference = 'no_music' and vs.audio_policy = 'sound_effects_only')
      )
      and (pref.content_source = 'both' or vs.content_source = pref.content_source)
      and vs.sensory_flags @> pref.sensory_preferences
      and (
        not exists (
          select 1 from public.audience_category_preferences acp
          where acp.audience_profile_id = ap.id
        )
        or exists (
          select 1
          from public.video_submission_categories vsc
          join public.audience_category_preferences acp
            on acp.category_id = vsc.category_id and acp.audience_profile_id = ap.id
          where vsc.video_submission_id = vs.id
        )
      )
      and (
        pref.viewing_goal = 'both'
        or (
          pref.viewing_goal = 'learning'
          and exists (
            select 1 from public.video_submission_categories vsc
            join public.content_categories c on c.id = vsc.category_id
            where vsc.video_submission_id = vs.id and c.group_slug = 'تعليم'
          )
        )
        or (
          pref.viewing_goal = 'entertainment'
          and exists (
            select 1 from public.video_submission_categories vsc
            join public.content_categories c on c.id = vsc.category_id
            where vsc.video_submission_id = vs.id and c.group_slug <> 'تعليم'
          )
        )
      )
  );
$$;
revoke all on function private.qamar_video_matches_profile(uuid, uuid) from public, anon, authenticated;

create or replace function public.guard_suspended_qamar_account_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  -- Auth-admin and trusted service-role maintenance remain available.
  if v_user_id is null or public.is_qamar_admin() then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  if public.qamar_current_account_is_suspended() then
    raise exception using errcode = '42501', message = 'qamar_account_suspended';
  end if;

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;
revoke all on function public.guard_suspended_qamar_account_write() from public, anon, authenticated;

-- Block writes through either direct RLS-enabled tables or security-definer app RPCs.
-- A trigger reads the caller JWT identity, so a restricted account cannot bypass the
-- check by invoking an otherwise valid write RPC with its existing access token.
do $$
declare
  v_table text;
  v_tables text[] := array[
    'profiles', 'audience_profiles', 'audience_preferences', 'audience_category_preferences',
    'audience_profile_preferences', 'audience_profile_categories', 'audience_choice_answers',
    'video_submissions', 'video_likes', 'video_saves', 'video_comments', 'qamar_video_views',
    'qamar_creator_profiles', 'qamar_creator_follows', 'qamar_creator_playlists', 'qamar_creator_playlist_videos',
    'qamar_parental_controls', 'qamar_watch_sessions', 'qamar_watch_bonuses', 'qamar_watch_time_requests',
    'qamar_parent_activity_log', 'qamar_wallet_topup_requests', 'qamar_course_purchases',
    'qamar_wallets', 'qamar_wallet_transactions', 'qamar_notifications',
    'qamar_teacher_profiles', 'qamar_teacher_courses', 'qamar_teacher_availability', 'qamar_live_sessions'
  ];
begin
  foreach v_table in array v_tables loop
    if to_regclass('public.' || v_table) is not null then
      execute format('drop trigger if exists guard_suspended_qamar_account_write on public.%I', v_table);
      execute format(
        'create trigger guard_suspended_qamar_account_write before insert or update or delete on public.%I for each row execute function public.guard_suspended_qamar_account_write()',
        v_table
      );
    end if;
  end loop;
end;
$$;

-- Restrictive policies apply in addition to existing permissive policies, so a
-- suspended account cannot use an unexpired access token to read its app data or
-- access private media. Administrators remain unaffected.
do $$
declare
  v_table text;
  v_tables text[] := array[
    'profiles', 'audience_profiles', 'audience_preferences', 'audience_category_preferences',
    'audience_profile_preferences', 'audience_profile_categories', 'audience_choice_answers',
    'video_submissions', 'video_likes', 'video_saves', 'video_comments', 'qamar_video_views',
    'qamar_creator_profiles', 'qamar_creator_follows', 'qamar_creator_playlists', 'qamar_creator_playlist_videos',
    'qamar_parental_controls', 'qamar_watch_sessions', 'qamar_watch_bonuses', 'qamar_watch_time_requests',
    'qamar_parent_activity_log', 'qamar_wallet_topup_requests', 'qamar_course_purchases',
    'qamar_wallets', 'qamar_wallet_transactions', 'qamar_notifications',
    'qamar_teacher_profiles', 'qamar_teacher_courses', 'qamar_teacher_availability', 'qamar_live_sessions'
  ];
begin
  foreach v_table in array v_tables loop
    if exists (
      select 1 from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = v_table and c.relrowsecurity
    ) then
      execute format('drop policy if exists qamar_active_account_gate on public.%I', v_table);
      execute format(
        'create policy qamar_active_account_gate on public.%I as restrictive for all to authenticated using (not public.qamar_current_account_is_suspended() or public.is_qamar_admin()) with check (not public.qamar_current_account_is_suspended() or public.is_qamar_admin())',
        v_table
      );
    end if;
  end loop;
end;
$$;

drop policy if exists qamar_active_account_storage_gate on storage.objects;
create policy qamar_active_account_storage_gate on storage.objects
  as restrictive for all to authenticated
  using (not public.qamar_current_account_is_suspended() or public.is_qamar_admin())
  with check (not public.qamar_current_account_is_suspended() or public.is_qamar_admin());

-- Replace the earlier fixed-size account directory with bounded status filtering and
-- current restriction details. Auth phone/email and child names are intentionally omitted.
drop function if exists public.get_qamar_admin_accounts(text, integer, integer);
create function public.get_qamar_admin_accounts(
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0,
  p_status text default 'all'
)
returns table (
  owner_id uuid,
  display_name text,
  account_kind text,
  created_at timestamptz,
  child_count bigint,
  has_teacher_profile boolean,
  teacher_verified boolean,
  video_count bigint,
  wallet_balance_sar numeric,
  is_suspended boolean,
  suspension_reason text,
  suspension_expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'invalid_pagination';
  end if;
  if coalesce(p_status, 'all') not in ('all', 'active', 'suspended') then
    raise exception using errcode = '22023', message = 'invalid_account_status_filter';
  end if;

  return query
  select p.id, p.display_name, p.account_kind, p.created_at,
    (select count(*) from public.audience_profiles ap where ap.owner_id = p.id and ap.profile_type = 'child'),
    exists(select 1 from public.qamar_teacher_profiles tp where tp.user_id = p.id),
    coalesce((select tp.is_verified from public.qamar_teacher_profiles tp where tp.user_id = p.id), false),
    (select count(*) from public.video_submissions vs where vs.submitted_by = p.id),
    coalesce((select w.balance_sar from public.qamar_wallets w where w.owner_id = p.id), 0),
    coalesce(r.status = 'suspended' and (r.expires_at is null or r.expires_at > now()), false),
    case when r.status = 'suspended' and (r.expires_at is null or r.expires_at > now()) then r.reason else null end,
    case when r.status = 'suspended' and (r.expires_at is null or r.expires_at > now()) then r.expires_at else null end
  from public.profiles p
  left join public.qamar_account_restrictions r on r.owner_id = p.id
  where (nullif(btrim(coalesce(p_search, '')), '') is null or p.display_name ilike '%' || btrim(p_search) || '%')
    and (
      p_status = 'all'
      or (p_status = 'suspended' and r.status = 'suspended' and (r.expires_at is null or r.expires_at > now()))
      or (p_status = 'active' and not (r.status = 'suspended' and (r.expires_at is null or r.expires_at > now())))
    )
  order by p.created_at desc, p.id
  limit p_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_admin_accounts(text, integer, integer, text) from public, anon;
grant execute on function public.get_qamar_admin_accounts(text, integer, integer, text) to authenticated;

-- Recent platform activity intentionally excludes child profile names, private comment text,
-- phone/email, and raw session/device identifiers. Every returned event is account-level.
create or replace function public.get_qamar_admin_activity(
  p_limit integer default 100,
  p_offset integer default 0,
  p_event_type text default 'all'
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
  select a.event_id, a.owner_id, a.account_name, a.event_type, a.occurred_at, a.related_video_id, a.related_title, a.watch_seconds
  from activity a
  where p_event_type = 'all' or a.event_type = p_event_type
  order by a.occurred_at desc, a.event_id desc
  limit p_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_admin_activity(integer, integer, text) from public, anon;
grant execute on function public.get_qamar_admin_activity(integer, integer, text) to authenticated;

-- Extend the management overview with account enforcement and recent viewing activity.
drop function if exists public.get_qamar_admin_overview();
create function public.get_qamar_admin_overview()
returns table (
  total_accounts bigint,
  total_children bigint,
  total_teachers bigint,
  pending_teachers bigint,
  total_videos bigint,
  pending_videos bigint,
  approved_videos bigint,
  pending_comments bigint,
  pending_courses bigint,
  open_sessions bigint,
  pending_topups bigint,
  wallet_balance_sar numeric,
  suspended_accounts bigint,
  views_last_7_days bigint,
  generated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  return query select
    (select count(*) from public.profiles),
    (select count(*) from public.audience_profiles where profile_type = 'child'),
    (select count(*) from public.qamar_teacher_profiles where is_verified),
    (select count(*) from public.qamar_teacher_profiles where not is_verified),
    (select count(*) from public.video_submissions),
    (select count(*) from public.video_submissions where status = 'pending_review'),
    (select count(*) from public.video_submissions where status = 'approved'),
    (select count(*) from public.video_comments where status = 'pending'),
    (select count(*) from public.qamar_teacher_courses where status = 'pending_review'),
    (select count(*) from public.qamar_live_sessions where status in ('requested', 'accepted', 'live')),
    (select count(*) from public.qamar_wallet_topup_requests where status = 'pending'),
    coalesce((select sum(balance_sar) from public.qamar_wallets), 0),
    (select count(*) from public.qamar_account_restrictions r where r.status = 'suspended' and (r.expires_at is null or r.expires_at > now())),
    (select count(*) from public.qamar_video_views where viewed_at >= now() - interval '7 days'),
    now();
end;
$$;
revoke all on function public.get_qamar_admin_overview() from public, anon;
grant execute on function public.get_qamar_admin_overview() to authenticated;
