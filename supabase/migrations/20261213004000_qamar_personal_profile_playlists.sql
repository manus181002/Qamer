-- Personal profile statistics and owner-managed lists of public, approved videos.
-- List tables are private to RPCs; direct client reads cannot bypass audience matching.

create table if not exists public.qamar_creator_playlists (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists qamar_creator_playlists_creator_idx
  on public.qamar_creator_playlists (creator_id, created_at, id);

create table if not exists public.qamar_creator_playlist_videos (
  playlist_id uuid not null references public.qamar_creator_playlists (id) on delete cascade,
  video_id uuid not null references public.video_submissions (id) on delete cascade,
  position integer not null default 0 check (position >= 0),
  created_at timestamptz not null default now(),
  primary key (playlist_id, video_id)
);

create index if not exists qamar_creator_playlist_videos_order_idx
  on public.qamar_creator_playlist_videos (playlist_id, position, created_at);

alter table public.qamar_creator_playlists enable row level security;
alter table public.qamar_creator_playlist_videos enable row level security;
revoke all on public.qamar_creator_playlists from public, anon, authenticated;
revoke all on public.qamar_creator_playlist_videos from public, anon, authenticated;

comment on table public.qamar_creator_playlists is
  'Private owner-managed collections. Public profile clients receive only videos that pass the profile-specific moderation and audience-match RPC.';
comment on table public.qamar_creator_playlist_videos is
  'Private membership rows for creator playlists. Reads and writes are restricted to validated SECURITY DEFINER RPCs.';

create or replace function public.get_qamar_my_creator_profile_v1(p_profile_id uuid)
returns table (
  creator_id uuid,
  display_name text,
  avatar_path text,
  video_count bigint,
  like_count bigint,
  follower_count bigint,
  following_count bigint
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
  if p_profile_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  return query
  select
    (select auth.uid()),
    coalesce(nullif(btrim(cp.display_name), ''), 'منشئ قمر'),
    cp.avatar_path,
    count(vs.id)::bigint,
    coalesce(sum(like_totals.total_likes), 0)::bigint,
    (select count(*) from public.qamar_creator_follows qcf where qcf.creator_id = (select auth.uid())),
    (select count(*) from public.qamar_creator_follows qcf where qcf.follower_id = (select auth.uid()))
  from (select 1) as seed
  left join public.qamar_creator_profiles cp on cp.user_id = (select auth.uid())
  left join public.video_submissions vs
    on vs.submitted_by = (select auth.uid())
   and private.qamar_video_matches_profile(vs.id, p_profile_id)
  left join lateral (
    select count(*)::bigint as total_likes
    from public.video_likes vl
    where vl.video_submission_id = vs.id
  ) like_totals on true
  group by cp.display_name, cp.avatar_path;
end;
$$;
revoke all on function public.get_qamar_my_creator_profile_v1(uuid) from public, anon;
grant execute on function public.get_qamar_my_creator_profile_v1(uuid) to authenticated;

create or replace function public.get_qamar_creator_playlists_v1(p_profile_id uuid)
returns table (
  id uuid,
  name text,
  video_count bigint,
  video_ids uuid[]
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
  if p_profile_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  return query
  select
    pl.id,
    pl.name,
    count(vs.id)::bigint,
    coalesce(
      array_agg(vs.id order by pv.position, pv.created_at) filter (where vs.id is not null),
      '{}'::uuid[]
    )
  from public.qamar_creator_playlists pl
  left join public.qamar_creator_playlist_videos pv on pv.playlist_id = pl.id
  left join public.video_submissions vs
    on vs.id = pv.video_id
   and vs.submitted_by = (select auth.uid())
   and private.qamar_video_matches_profile(vs.id, p_profile_id)
  where pl.creator_id = (select auth.uid())
  group by pl.id, pl.name, pl.created_at
  order by pl.created_at, pl.id;
end;
$$;
revoke all on function public.get_qamar_creator_playlists_v1(uuid) from public, anon;
grant execute on function public.get_qamar_creator_playlists_v1(uuid) to authenticated;

create or replace function public.get_qamar_creator_playlist_videos_v1(
  p_playlist_id uuid,
  p_profile_id uuid,
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  id uuid,
  title text,
  description text,
  storage_path text,
  submitted_at timestamptz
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
  if p_playlist_id is null or p_profile_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if not exists (
    select 1 from public.qamar_creator_playlists pl
    where pl.id = p_playlist_id and pl.creator_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'playlist_not_owned';
  end if;
  if p_offset < 0 or p_offset > 5000 then
    raise exception using errcode = '22023', message = 'invalid_playlist_offset';
  end if;
  v_limit := least(greatest(coalesce(p_limit, 24), 1), 48);

  return query
  select vs.id, vs.title, vs.description, vs.storage_path, vs.submitted_at
  from public.qamar_creator_playlist_videos pv
  join public.video_submissions vs on vs.id = pv.video_id
  where pv.playlist_id = p_playlist_id
    and vs.submitted_by = (select auth.uid())
    and private.qamar_video_matches_profile(vs.id, p_profile_id)
  order by pv.position, pv.created_at, vs.id
  limit v_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_creator_playlist_videos_v1(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.get_qamar_creator_playlist_videos_v1(uuid, uuid, integer, integer) to authenticated;

create or replace function public.create_qamar_creator_playlist_v1(
  p_profile_id uuid,
  p_name text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_profile_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if char_length(v_name) not between 1 and 32 then
    raise exception using errcode = '22023', message = 'invalid_playlist_name';
  end if;
  if (select count(*) from public.qamar_creator_playlists pl where pl.creator_id = (select auth.uid())) >= 30 then
    raise exception using errcode = '22023', message = 'playlist_limit_reached';
  end if;

  insert into public.qamar_creator_playlists (creator_id, name)
  values ((select auth.uid()), v_name)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_qamar_creator_playlist_v1(uuid, text) from public, anon;
grant execute on function public.create_qamar_creator_playlist_v1(uuid, text) to authenticated;

create or replace function public.set_qamar_creator_playlist_video_v1(
  p_playlist_id uuid,
  p_video_id uuid,
  p_profile_id uuid,
  p_in_playlist boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position integer;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_playlist_id is null or p_video_id is null or p_profile_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if not exists (
    select 1 from public.qamar_creator_playlists pl
    where pl.id = p_playlist_id and pl.creator_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'playlist_not_owned';
  end if;

  if p_in_playlist then
    if not exists (
      select 1 from public.video_submissions vs
      where vs.id = p_video_id
        and vs.submitted_by = (select auth.uid())
        and private.qamar_video_matches_profile(vs.id, p_profile_id)
    ) then
      raise exception using errcode = '42501', message = 'video_not_eligible';
    end if;
    if (select count(*) from public.qamar_creator_playlist_videos pv where pv.playlist_id = p_playlist_id) >= 500
       and not exists (
         select 1 from public.qamar_creator_playlist_videos pv
         where pv.playlist_id = p_playlist_id and pv.video_id = p_video_id
       ) then
      raise exception using errcode = '22023', message = 'playlist_video_limit_reached';
    end if;
    select coalesce(max(pv.position) + 1, 0) into v_position
    from public.qamar_creator_playlist_videos pv
    where pv.playlist_id = p_playlist_id;
    insert into public.qamar_creator_playlist_videos (playlist_id, video_id, position)
    values (p_playlist_id, p_video_id, v_position)
    on conflict (playlist_id, video_id) do nothing;
  else
    delete from public.qamar_creator_playlist_videos pv
    where pv.playlist_id = p_playlist_id and pv.video_id = p_video_id;
  end if;
  return p_in_playlist;
end;
$$;
revoke all on function public.set_qamar_creator_playlist_video_v1(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.set_qamar_creator_playlist_video_v1(uuid, uuid, uuid, boolean) to authenticated;
