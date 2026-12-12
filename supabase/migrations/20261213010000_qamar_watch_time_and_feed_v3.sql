-- Qamar watch-time controls, extra-time requests, and richer feed metadata.
-- All writes to the new tables go through security-definer RPCs; direct table
-- writes are revoked so a viewer cannot extend their own time or forge usage.

-- Local calendar helper used for daily limits (Egypt local day by default).
create or replace function private.qamar_local_date(p_at timestamptz default now())
returns date
language sql
stable
set search_path = ''
as $$
  select (p_at at time zone 'Africa/Cairo')::date;
$$;

revoke all on function private.qamar_local_date(timestamptz) from public, anon, authenticated;

-- Tables -------------------------------------------------------------------
create table if not exists public.qamar_parental_controls (
  audience_profile_id uuid primary key references public.audience_profiles(id) on delete cascade,
  daily_limit_minutes integer,
  updated_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qamar_parental_controls_limit_check
    check (daily_limit_minutes is null or daily_limit_minutes between 5 and 720)
);

create table if not exists public.qamar_watch_sessions (
  id uuid primary key default gen_random_uuid(),
  audience_profile_id uuid not null references public.audience_profiles(id) on delete cascade,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  seconds_watched integer not null default 0,
  ended_at timestamptz,
  constraint qamar_watch_sessions_seconds_check
    check (seconds_watched >= 0 and seconds_watched <= 86400)
);

create index if not exists qamar_watch_sessions_profile_day_idx
  on public.qamar_watch_sessions (audience_profile_id, started_at desc);

create table if not exists public.qamar_watch_bonuses (
  id uuid primary key default gen_random_uuid(),
  audience_profile_id uuid not null references public.audience_profiles(id) on delete cascade,
  bonus_minutes integer not null,
  for_date date not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint qamar_watch_bonuses_minutes_check check (bonus_minutes between 1 and 240)
);

create index if not exists qamar_watch_bonuses_profile_date_idx
  on public.qamar_watch_bonuses (audience_profile_id, for_date);

create table if not exists public.qamar_watch_time_requests (
  id uuid primary key default gen_random_uuid(),
  audience_profile_id uuid not null references public.audience_profiles(id) on delete cascade,
  requested_minutes integer not null default 10,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  constraint qamar_watch_time_requests_minutes_check
    check (requested_minutes between 5 and 60),
  constraint qamar_watch_time_requests_status_check
    check (status in ('pending', 'approved', 'rejected'))
);

create index if not exists qamar_watch_time_requests_pending_idx
  on public.qamar_watch_time_requests (audience_profile_id, created_at desc)
  where status = 'pending';

-- RLS ----------------------------------------------------------------------
alter table public.qamar_parental_controls enable row level security;
alter table public.qamar_watch_sessions enable row level security;
alter table public.qamar_watch_bonuses enable row level security;
alter table public.qamar_watch_time_requests enable row level security;

drop policy if exists "owners can read their parental controls" on public.qamar_parental_controls;
create policy "owners can read their parental controls" on public.qamar_parental_controls
  for select to authenticated
  using (exists (
    select 1 from public.audience_profiles ap
    where ap.id = qamar_parental_controls.audience_profile_id
      and ap.owner_id = (select auth.uid())
  ));

drop policy if exists "owners can read their watch sessions" on public.qamar_watch_sessions;
create policy "owners can read their watch sessions" on public.qamar_watch_sessions
  for select to authenticated
  using (exists (
    select 1 from public.audience_profiles ap
    where ap.id = qamar_watch_sessions.audience_profile_id
      and ap.owner_id = (select auth.uid())
  ));

drop policy if exists "owners can read their watch bonuses" on public.qamar_watch_bonuses;
create policy "owners can read their watch bonuses" on public.qamar_watch_bonuses
  for select to authenticated
  using (exists (
    select 1 from public.audience_profiles ap
    where ap.id = qamar_watch_bonuses.audience_profile_id
      and ap.owner_id = (select auth.uid())
  ));

drop policy if exists "owners can read their extra time requests" on public.qamar_watch_time_requests;
create policy "owners can read their extra time requests" on public.qamar_watch_time_requests
  for select to authenticated
  using (exists (
    select 1 from public.audience_profiles ap
    where ap.id = qamar_watch_time_requests.audience_profile_id
      and ap.owner_id = (select auth.uid())
  ));

revoke all on public.qamar_parental_controls from anon, authenticated;
revoke all on public.qamar_watch_sessions from anon, authenticated;
revoke all on public.qamar_watch_bonuses from anon, authenticated;
revoke all on public.qamar_watch_time_requests from anon, authenticated;

grant select on public.qamar_parental_controls to authenticated;
grant select on public.qamar_watch_sessions to authenticated;
grant select on public.qamar_watch_bonuses to authenticated;
grant select on public.qamar_watch_time_requests to authenticated;

drop trigger if exists set_qamar_parental_controls_updated_at on public.qamar_parental_controls;
create trigger set_qamar_parental_controls_updated_at
  before update on public.qamar_parental_controls
  for each row execute function public.set_updated_at();

-- Status helper ------------------------------------------------------------
create or replace function private.qamar_watch_status(p_profile_id uuid)
returns table (
  daily_limit_minutes integer,
  bonus_minutes integer,
  seconds_watched integer,
  remaining_seconds integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_limit integer;
  v_bonus integer;
  v_watched integer;
begin
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id;

  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  select pc.daily_limit_minutes into v_limit
  from public.qamar_parental_controls pc
  where pc.audience_profile_id = p_profile_id;

  select coalesce(sum(b.bonus_minutes), 0)::integer into v_bonus
  from public.qamar_watch_bonuses b
  where b.audience_profile_id = p_profile_id
    and b.for_date = private.qamar_local_date();

  select coalesce(sum(ws.seconds_watched), 0)::integer into v_watched
  from public.qamar_watch_sessions ws
  where ws.audience_profile_id = p_profile_id
    and private.qamar_local_date(ws.started_at) = private.qamar_local_date();

  return query
  select
    v_limit,
    v_bonus,
    v_watched,
    case
      when v_limit is null then null
      else greatest(0, (v_limit + v_bonus) * 60 - v_watched)
    end;
end;
$$;

revoke all on function private.qamar_watch_status(uuid) from public, anon, authenticated;

-- Public RPCs --------------------------------------------------------------
create or replace function public.get_qamar_watch_status(p_profile_id uuid)
returns table (
  daily_limit_minutes integer,
  bonus_minutes integer,
  seconds_watched integer,
  remaining_seconds integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.qamar_watch_status(p_profile_id);
$$;

create or replace function public.set_qamar_watch_limit(
  p_profile_id uuid,
  p_daily_limit_minutes integer
)
returns table (daily_limit_minutes integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id;

  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  if p_daily_limit_minutes is not null
     and (p_daily_limit_minutes < 5 or p_daily_limit_minutes > 720) then
    raise exception using errcode = '22023', message = 'invalid_daily_limit';
  end if;

  insert into public.qamar_parental_controls (audience_profile_id, daily_limit_minutes, updated_by)
  values (p_profile_id, p_daily_limit_minutes, (select auth.uid()))
  on conflict (audience_profile_id) do update
    set daily_limit_minutes = excluded.daily_limit_minutes,
        updated_by = excluded.updated_by,
        updated_at = now();

  return query select p_daily_limit_minutes;
end;
$$;

create or replace function public.start_qamar_watch_session(p_profile_id uuid)
returns table (
  session_id uuid,
  allowed boolean,
  remaining_seconds integer,
  daily_limit_minutes integer,
  bonus_minutes integer,
  seconds_watched integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_status record;
  v_session uuid;
begin
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id;

  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  -- A session left open for more than two hours is stale; close it first.
  update public.qamar_watch_sessions ws
  set ended_at = now()
  where ws.audience_profile_id = p_profile_id
    and ws.ended_at is null
    and ws.last_seen_at < now() - interval '2 hours';

  select * into v_status from private.qamar_watch_status(p_profile_id);

  if v_status.remaining_seconds is not null and v_status.remaining_seconds <= 0 then
    return query
    select null::uuid, false, 0, v_status.daily_limit_minutes,
           v_status.bonus_minutes, v_status.seconds_watched;
    return;
  end if;

  insert into public.qamar_watch_sessions (audience_profile_id)
  values (p_profile_id)
  returning id into v_session;

  return query
  select v_session, true, v_status.remaining_seconds, v_status.daily_limit_minutes,
         v_status.bonus_minutes, v_status.seconds_watched;
end;
$$;

create or replace function public.heartbeat_qamar_watch_session(
  p_session_id uuid,
  p_seconds integer
)
returns table (
  remaining_seconds integer,
  daily_limit_minutes integer,
  seconds_watched integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile uuid;
  v_owner uuid;
  v_delta integer;
  v_status record;
begin
  select ws.audience_profile_id, ap.owner_id
  into v_profile, v_owner
  from public.qamar_watch_sessions ws
  join public.audience_profiles ap on ap.id = ws.audience_profile_id
  where ws.id = p_session_id;

  if v_profile is null or v_owner is distinct from (select auth.uid()) then
    raise exception using errcode = '42501', message = 'watch_session_not_owned';
  end if;

  -- Never trust a client-reported jump: each heartbeat counts at most 30s.
  v_delta := least(greatest(coalesce(p_seconds, 0), 0), 30);

  if v_delta > 0 then
    update public.qamar_watch_sessions ws
    set seconds_watched = least(ws.seconds_watched + v_delta, 86400),
        last_seen_at = now()
    where ws.id = p_session_id
      and ws.ended_at is null;
  else
    update public.qamar_watch_sessions
    set last_seen_at = now()
    where id = p_session_id
      and ended_at is null;
  end if;

  select * into v_status from private.qamar_watch_status(v_profile);

  return query
  select v_status.remaining_seconds, v_status.daily_limit_minutes, v_status.seconds_watched;
end;
$$;

create or replace function public.end_qamar_watch_session(p_session_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.qamar_watch_sessions ws
  set ended_at = now()
  from public.audience_profiles ap
  where ws.id = p_session_id
    and ap.id = ws.audience_profile_id
    and ap.owner_id = (select auth.uid())
    and ws.ended_at is null;
end;
$$;

create or replace function public.request_qamar_extra_time(
  p_profile_id uuid,
  p_minutes integer default 10
)
returns table (
  request_id uuid,
  status text,
  requested_minutes integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_request uuid;
  v_status text;
  v_minutes integer;
begin
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id;

  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  if p_minutes is null or p_minutes < 5 or p_minutes > 60 then
    raise exception using errcode = '22023', message = 'invalid_requested_minutes';
  end if;

  select r.id, r.status, r.requested_minutes
  into v_request, v_status, v_minutes
  from public.qamar_watch_time_requests r
  where r.audience_profile_id = p_profile_id
    and r.status = 'pending'
  order by r.created_at desc
  limit 1;

  if v_request is not null then
    return query select v_request, v_status, v_minutes;
    return;
  end if;

  insert into public.qamar_watch_time_requests (audience_profile_id, requested_minutes)
  values (p_profile_id, p_minutes)
  returning id into v_request;

  return query select v_request, 'pending'::text, p_minutes;
end;
$$;

create or replace function public.get_qamar_watch_time_requests(p_profile_id uuid)
returns table (
  id uuid,
  requested_minutes integer,
  status text,
  created_at timestamptz,
  resolved_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id;

  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  return query
  select r.id, r.requested_minutes, r.status, r.created_at, r.resolved_at
  from public.qamar_watch_time_requests r
  where r.audience_profile_id = p_profile_id
  order by r.created_at desc
  limit 20;
end;
$$;

create or replace function public.resolve_qamar_watch_time_request(
  p_request_id uuid,
  p_approve boolean
)
returns table (
  id uuid,
  status text,
  requested_minutes integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile uuid;
  v_owner uuid;
  v_status text;
  v_minutes integer;
begin
  select r.audience_profile_id, ap.owner_id, r.status, r.requested_minutes
  into v_profile, v_owner, v_status, v_minutes
  from public.qamar_watch_time_requests r
  join public.audience_profiles ap on ap.id = r.audience_profile_id
  where r.id = p_request_id;

  if v_profile is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'watch_request_not_owned';
  end if;

  if v_status <> 'pending' then
    raise exception using errcode = '22023', message = 'watch_request_already_resolved';
  end if;

  update public.qamar_watch_time_requests r
  set status = case when p_approve then 'approved' else 'rejected' end,
      resolved_at = now(),
      resolved_by = (select auth.uid())
  where r.id = p_request_id;

  if p_approve then
    insert into public.qamar_watch_bonuses (audience_profile_id, bonus_minutes, for_date, created_by)
    values (v_profile, v_minutes, private.qamar_local_date(), (select auth.uid()));
  end if;

  return query
  select p_request_id, case when p_approve then 'approved' else 'rejected' end, v_minutes;
end;
$$;

revoke all on function public.get_qamar_watch_status(uuid) from public, anon;
revoke all on function public.set_qamar_watch_limit(uuid, integer) from public, anon;
revoke all on function public.start_qamar_watch_session(uuid) from public, anon;
revoke all on function public.heartbeat_qamar_watch_session(uuid, integer) from public, anon;
revoke all on function public.end_qamar_watch_session(uuid) from public, anon;
revoke all on function public.request_qamar_extra_time(uuid, integer) from public, anon;
revoke all on function public.get_qamar_watch_time_requests(uuid) from public, anon;
revoke all on function public.resolve_qamar_watch_time_request(uuid, boolean) from public, anon;

grant execute on function public.get_qamar_watch_status(uuid) to authenticated;
grant execute on function public.set_qamar_watch_limit(uuid, integer) to authenticated;
grant execute on function public.start_qamar_watch_session(uuid) to authenticated;
grant execute on function public.heartbeat_qamar_watch_session(uuid, integer) to authenticated;
grant execute on function public.end_qamar_watch_session(uuid) to authenticated;
grant execute on function public.request_qamar_extra_time(uuid, integer) to authenticated;
grant execute on function public.get_qamar_watch_time_requests(uuid) to authenticated;
grant execute on function public.resolve_qamar_watch_time_request(uuid, boolean) to authenticated;

-- Feed v3: same matching rules as v2 plus category/age/source metadata for the
-- caption badges, and a null-safe search that works when a description is empty.
create or replace function public.get_qamar_feed_v3(
  p_profile_id uuid,
  p_search text default null,
  p_limit integer default 20,
  p_offset integer default 0,
  p_video_id uuid default null,
  p_following_only boolean default false
)
returns table (
  id uuid,
  title text,
  description text,
  storage_path text,
  submitted_at timestamptz,
  creator_id uuid,
  creator_display_name text,
  creator_avatar_path text,
  like_count bigint,
  comment_count bigint,
  viewer_liked boolean,
  viewer_saved boolean,
  viewer_follows_creator boolean,
  can_follow_creator boolean,
  category_labels text[],
  target_age_bands text[],
  content_source text,
  audio_policy text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_offset integer;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;

  if not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  if p_offset < 0 or p_offset > 5000 then
    raise exception using errcode = '22023', message = 'invalid_feed_offset';
  end if;

  v_limit := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  return query
  select
    vs.id,
    vs.title,
    vs.description,
    vs.storage_path,
    vs.submitted_at,
    vs.submitted_by,
    coalesce(nullif(btrim(cp.display_name), ''), 'منشئ قمر'),
    cp.avatar_path,
    (select count(*) from public.video_likes vl where vl.video_submission_id = vs.id),
    (select count(*) from public.video_comments vc where vc.video_submission_id = vs.id and vc.status = 'approved'),
    exists (
      select 1 from public.video_likes vl
      where vl.video_submission_id = vs.id and vl.audience_profile_id = p_profile_id
    ),
    exists (
      select 1 from public.video_saves vsv
      where vsv.video_submission_id = vs.id and vsv.audience_profile_id = p_profile_id
    ),
    exists (
      select 1 from public.qamar_creator_follows qcf
      where qcf.follower_id = (select auth.uid()) and qcf.creator_id = vs.submitted_by
    ),
    vs.submitted_by <> (select auth.uid()),
    coalesce((
      select array_agg(cc.label_ar order by cc.sort_order)
      from public.video_submission_categories vsc
      join public.content_categories cc on cc.id = vsc.category_id
      where vsc.video_submission_id = vs.id
    ), '{}'::text[]),
    vs.target_age_bands,
    vs.content_source,
    vs.audio_policy
  from public.video_submissions vs
  left join public.qamar_creator_profiles cp on cp.user_id = vs.submitted_by
  where private.qamar_video_matches_profile(vs.id, p_profile_id)
    and (
      nullif(btrim(coalesce(p_search, '')), '') is null
      or (coalesce(vs.title, '') || ' ' || coalesce(vs.description, '')) ilike ('%' || btrim(p_search) || '%')
    )
    and (p_video_id is null or vs.id = p_video_id)
    and (
      not coalesce(p_following_only, false)
      or exists (
        select 1 from public.qamar_creator_follows qcf
        where qcf.follower_id = (select auth.uid()) and qcf.creator_id = vs.submitted_by
      )
    )
  order by vs.approved_at desc, vs.id desc
  limit v_limit offset v_offset;
end;
$$;

revoke all on function public.get_qamar_feed_v3(uuid, text, integer, integer, uuid, boolean) from public, anon;
grant execute on function public.get_qamar_feed_v3(uuid, text, integer, integer, uuid, boolean) to authenticated;
