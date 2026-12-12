-- Qamar: parent PIN, TikTok-style creator profiles, video views, and teacher live lessons.

-- ---------------------------------------------------------------------------
-- 1) Parent PIN (separate from the account password)
-- ---------------------------------------------------------------------------
alter table public.qamar_parental_controls
  add column if not exists parent_pin_hash text;

create or replace function public.set_qamar_parent_pin(p_profile_id uuid, p_pin text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,6}$' then
    raise exception using errcode = '22023', message = 'invalid_parent_pin';
  end if;
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  insert into public.qamar_parental_controls (audience_profile_id, updated_by, parent_pin_hash)
  values (p_profile_id, (select auth.uid()), extensions.crypt(p_pin, extensions.gen_salt('bf')))
  on conflict (audience_profile_id) do update
    set parent_pin_hash = excluded.parent_pin_hash,
        updated_by = excluded.updated_by,
        updated_at = now();
end;
$$;
revoke all on function public.set_qamar_parent_pin(uuid, text) from public, anon;
grant execute on function public.set_qamar_parent_pin(uuid, text) to authenticated;

create or replace function public.has_qamar_parent_pin(p_profile_id uuid)
returns boolean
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
  where ap.id = p_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    return false;
  end if;
  return exists (
    select 1 from public.qamar_parental_controls pc
    where pc.audience_profile_id = p_profile_id and pc.parent_pin_hash is not null
  );
end;
$$;
revoke all on function public.has_qamar_parent_pin(uuid) from public, anon;
grant execute on function public.has_qamar_parent_pin(uuid) to authenticated;

create or replace function public.verify_qamar_parent_pin(p_profile_id uuid, p_pin text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_hash text;
begin
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    return false;
  end if;
  select pc.parent_pin_hash into v_hash
  from public.qamar_parental_controls pc
  where pc.audience_profile_id = p_profile_id;
  return v_hash is not null and v_hash = extensions.crypt(coalesce(p_pin, ''), v_hash);
end;
$$;
revoke all on function public.verify_qamar_parent_pin(uuid, text) from public, anon;
grant execute on function public.verify_qamar_parent_pin(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Creator public profile: username, bio, and stats
-- ---------------------------------------------------------------------------
alter table public.qamar_creator_profiles
  add column if not exists username text,
  add column if not exists bio text;

alter table public.qamar_creator_profiles
  drop constraint if exists qamar_creator_profiles_username_format;
alter table public.qamar_creator_profiles
  add constraint qamar_creator_profiles_username_format
  check (username is null or username ~ '^[a-z0-9._]{3,24}$');

create unique index if not exists qamar_creator_profiles_username_key
  on public.qamar_creator_profiles (lower(username))
  where username is not null;

grant insert (username, bio) on public.qamar_creator_profiles to authenticated;
grant update (username, bio) on public.qamar_creator_profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 3) Unique video views
-- ---------------------------------------------------------------------------
create table if not exists public.qamar_video_views (
  video_submission_id uuid not null references public.video_submissions (id) on delete cascade,
  audience_profile_id uuid not null references public.audience_profiles (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (video_submission_id, audience_profile_id)
);
create index if not exists qamar_video_views_video_idx
  on public.qamar_video_views (video_submission_id);

alter table public.qamar_video_views enable row level security;
revoke all on public.qamar_video_views from public, anon, authenticated;

create or replace function public.record_qamar_video_view(p_video_id uuid, p_profile_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_video_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if not private.qamar_video_matches_profile(p_video_id, p_profile_id) then
    raise exception using errcode = '42501', message = 'video_not_visible';
  end if;
  insert into public.qamar_video_views (video_submission_id, audience_profile_id)
  values (p_video_id, p_profile_id)
  on conflict do nothing;
end;
$$;
revoke all on function public.record_qamar_video_view(uuid, uuid) from public, anon;
grant execute on function public.record_qamar_video_view(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Creator profile + grid RPCs with TikTok-style stats
-- ---------------------------------------------------------------------------
drop function if exists public.get_qamar_creator_profile_v2(uuid, uuid);
create function public.get_qamar_creator_profile_v2(
  p_creator_id uuid,
  p_profile_id uuid
)
returns table (
  creator_id uuid,
  display_name text,
  username text,
  bio text,
  avatar_path text,
  video_count bigint,
  follower_count bigint,
  following_count bigint,
  likes_count bigint,
  viewer_follows_creator boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_creator_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  return query
  select
    p_creator_id,
    coalesce(nullif(btrim(cp.display_name), ''), 'منشئ قمر'),
    cp.username,
    cp.bio,
    cp.avatar_path,
    (
      select count(*)::bigint from public.video_submissions vs
      where vs.submitted_by = p_creator_id
        and vs.status = 'approved'
        and private.qamar_video_matches_profile(vs.id, p_profile_id)
    ),
    (select count(*)::bigint from public.qamar_creator_follows qcf where qcf.creator_id = p_creator_id),
    (select count(*)::bigint from public.qamar_creator_follows qcf where qcf.follower_id = p_creator_id),
    (
      select count(*)::bigint
      from public.video_likes vl
      join public.video_submissions vs on vs.id = vl.video_submission_id
      where vs.submitted_by = p_creator_id and vs.status = 'approved'
    ),
    exists (
      select 1 from public.qamar_creator_follows qcf
      where qcf.creator_id = p_creator_id and qcf.follower_id = (select auth.uid())
    )
  from (select 1) as one
  left join public.qamar_creator_profiles cp on cp.user_id = p_creator_id;
end;
$$;
revoke all on function public.get_qamar_creator_profile_v2(uuid, uuid) from public, anon;
grant execute on function public.get_qamar_creator_profile_v2(uuid, uuid) to authenticated;

drop function if exists public.get_qamar_creator_videos_v2(uuid, uuid, integer, integer);
create function public.get_qamar_creator_videos_v2(
  p_creator_id uuid,
  p_profile_id uuid,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  title text,
  description text,
  storage_path text,
  submitted_at timestamptz,
  view_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_creator_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if p_offset < 0 or p_offset > 5000 then
    raise exception using errcode = '22023', message = 'invalid_creator_offset';
  end if;
  v_limit := least(greatest(coalesce(p_limit, 24), 1), 48);

  return query
  select
    vs.id,
    vs.title,
    vs.description,
    vs.storage_path,
    vs.submitted_at,
    (select count(*)::bigint from public.qamar_video_views vv where vv.video_submission_id = vs.id)
  from public.video_submissions vs
  where vs.submitted_by = p_creator_id
    and private.qamar_video_matches_profile(vs.id, p_profile_id)
  order by vs.approved_at desc, vs.id desc
  limit v_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_creator_videos_v2(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.get_qamar_creator_videos_v2(uuid, uuid, integer, integer) to authenticated;

drop function if exists public.get_qamar_creator_liked_videos_v1(uuid, uuid, integer, integer);
create function public.get_qamar_creator_liked_videos_v1(
  p_creator_id uuid,
  p_profile_id uuid,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  title text,
  description text,
  storage_path text,
  submitted_at timestamptz,
  view_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_creator_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if p_offset < 0 or p_offset > 5000 then
    raise exception using errcode = '22023', message = 'invalid_creator_offset';
  end if;
  v_limit := least(greatest(coalesce(p_limit, 24), 1), 48);

  return query
  select
    vs.id,
    vs.title,
    vs.description,
    vs.storage_path,
    vs.submitted_at,
    (select count(*)::bigint from public.qamar_video_views vv where vv.video_submission_id = vs.id)
  from public.video_submissions vs
  join public.video_likes vl on vl.video_submission_id = vs.id
  join public.audience_profiles ap on ap.id = vl.audience_profile_id and ap.owner_id = p_creator_id
  where vs.status = 'approved'
    and private.qamar_video_matches_profile(vs.id, p_profile_id)
  group by vs.id, vs.title, vs.description, vs.storage_path, vs.submitted_at
  order by max(vl.created_at) desc
  limit v_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_creator_liked_videos_v1(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.get_qamar_creator_liked_videos_v1(uuid, uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Teachers
-- ---------------------------------------------------------------------------
create table if not exists public.qamar_teacher_profiles (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  display_name text not null,
  bio text,
  avatar_path text,
  subjects text[] not null default '{}',
  languages text[] not null default '{ar}',
  is_verified boolean not null default false,
  is_available boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qamar_teacher_name_length check (char_length(btrim(display_name)) between 2 and 60),
  constraint qamar_teacher_bio_length check (bio is null or char_length(bio) <= 500)
);

alter table public.qamar_teacher_profiles enable row level security;
revoke all on public.qamar_teacher_profiles from public, anon, authenticated;
grant select on public.qamar_teacher_profiles to authenticated;
grant insert (user_id, display_name, bio, avatar_path, subjects, languages) on public.qamar_teacher_profiles to authenticated;
grant update (display_name, bio, avatar_path, subjects, languages, is_available) on public.qamar_teacher_profiles to authenticated;

create policy "read verified teachers or own application"
on public.qamar_teacher_profiles for select to authenticated
using (is_verified or user_id = (select auth.uid()));

create policy "apply as a teacher"
on public.qamar_teacher_profiles for insert to authenticated
with check (user_id = (select auth.uid()) and is_verified = false);

create policy "teacher can update own public profile"
on public.qamar_teacher_profiles for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create index if not exists qamar_teacher_profiles_verified_idx
  on public.qamar_teacher_profiles (is_verified, is_available, created_at desc);

-- Teacher avatars live in the same private bucket and must be readable by viewers.
create or replace function private.qamar_creator_avatar_read_allowed(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    exists (
      select 1
      from public.qamar_creator_profiles cp
      where cp.avatar_path = p_path
        and (
          cp.user_id = (select auth.uid())
          or exists (
            select 1 from public.video_submissions vs
            where vs.submitted_by = cp.user_id and vs.status = 'approved'
          )
        )
    )
    or exists (
      select 1 from public.qamar_teacher_profiles tp
      where tp.avatar_path = p_path and tp.is_verified
    )
  );
$$;
revoke all on function private.qamar_creator_avatar_read_allowed(text) from public, anon, authenticated;
grant execute on function private.qamar_creator_avatar_read_allowed(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Live lessons
-- ---------------------------------------------------------------------------
create table if not exists public.qamar_live_sessions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  student_profile_id uuid not null references public.audience_profiles (id) on delete cascade,
  subject text,
  status text not null default 'requested'
    check (status in ('requested', 'accepted', 'live', 'ended', 'cancelled', 'declined')),
  room_code text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  parent_consent_at timestamptz,
  requested_at timestamptz not null default now(),
  accepted_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz
);

alter table public.qamar_live_sessions enable row level security;
revoke all on public.qamar_live_sessions from public, anon, authenticated;
grant select on public.qamar_live_sessions to authenticated;

create policy "participants can read their live sessions"
on public.qamar_live_sessions for select to authenticated
using (
  teacher_id = (select auth.uid())
  or exists (
    select 1 from public.audience_profiles ap
    where ap.id = student_profile_id and ap.owner_id = (select auth.uid())
  )
);

create index if not exists qamar_live_sessions_teacher_idx
  on public.qamar_live_sessions (teacher_id, requested_at desc);
create index if not exists qamar_live_sessions_student_idx
  on public.qamar_live_sessions (student_profile_id, requested_at desc);

create or replace function public.request_qamar_live_session(
  p_teacher_id uuid,
  p_student_profile_id uuid,
  p_subject text,
  p_parent_pin text
)
returns table (session_id uuid, room_code text, status text)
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
  v_hash text;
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
  select pc.parent_pin_hash into v_hash
  from public.qamar_parental_controls pc
  where pc.audience_profile_id = p_student_profile_id;
  if v_hash is null then
    raise exception using errcode = 'P0001', message = 'parent_pin_not_set';
  end if;
  if v_hash <> extensions.crypt(coalesce(p_parent_pin, ''), v_hash) then
    raise exception using errcode = '42501', message = 'parent_pin_invalid';
  end if;
  insert into public.qamar_live_sessions (teacher_id, student_profile_id, subject, parent_consent_at)
  values (p_teacher_id, p_student_profile_id, nullif(btrim(coalesce(p_subject, '')), ''), now())
  returning id, qamar_live_sessions.room_code into v_session_id, v_room;
  return query select v_session_id, v_room, 'requested'::text;
end;
$$;
revoke all on function public.request_qamar_live_session(uuid, uuid, text, text) from public, anon;
grant execute on function public.request_qamar_live_session(uuid, uuid, text, text) to authenticated;

create or replace function public.respond_qamar_live_session(p_session_id uuid, p_accept boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.qamar_live_sessions s
    where s.id = p_session_id and s.teacher_id = (select auth.uid()) and s.status = 'requested'
  ) then
    raise exception using errcode = '42501', message = 'live_session_not_available';
  end if;
  update public.qamar_live_sessions
  set status = case when p_accept then 'accepted' else 'declined' end,
      accepted_at = case when p_accept then now() else accepted_at end
  where id = p_session_id;
end;
$$;
revoke all on function public.respond_qamar_live_session(uuid, boolean) from public, anon;
grant execute on function public.respond_qamar_live_session(uuid, boolean) to authenticated;

create or replace function public.end_qamar_live_session(p_session_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.qamar_live_sessions s
    where s.id = p_session_id
      and s.status in ('accepted', 'live')
      and (
        s.teacher_id = (select auth.uid())
        or exists (
          select 1 from public.audience_profiles ap
          where ap.id = s.student_profile_id and ap.owner_id = (select auth.uid())
        )
      )
  ) then
    raise exception using errcode = '42501', message = 'live_session_not_available';
  end if;
  update public.qamar_live_sessions
  set status = 'ended', ended_at = now()
  where id = p_session_id;
end;
$$;
revoke all on function public.end_qamar_live_session(uuid) from public, anon;
grant execute on function public.end_qamar_live_session(uuid) to authenticated;

create or replace function public.get_qamar_live_sessions(p_profile_id uuid)
returns table (
  id uuid,
  teacher_id uuid,
  teacher_name text,
  teacher_avatar_path text,
  student_profile_id uuid,
  student_name text,
  subject text,
  status text,
  room_code text,
  requested_at timestamptz,
  accepted_at timestamptz,
  parent_consent_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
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
  return query
  select
    s.id,
    s.teacher_id,
    coalesce(nullif(btrim(tp.display_name), ''), 'مدرس قمر'),
    tp.avatar_path,
    s.student_profile_id,
    coalesce(nullif(btrim(ap.display_name), ''), 'طالب قمر'),
    s.subject,
    s.status,
    s.room_code,
    s.requested_at,
    s.accepted_at,
    s.parent_consent_at
  from public.qamar_live_sessions s
  left join public.qamar_teacher_profiles tp on tp.user_id = s.teacher_id
  join public.audience_profiles ap on ap.id = s.student_profile_id
  where s.teacher_id = (select auth.uid()) or s.student_profile_id = p_profile_id
  order by s.requested_at desc
  limit 50;
end;
$$;
revoke all on function public.get_qamar_live_sessions(uuid) from public, anon;
grant execute on function public.get_qamar_live_sessions(uuid) to authenticated;
