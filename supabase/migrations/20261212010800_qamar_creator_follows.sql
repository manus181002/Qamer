-- Account-level creator follows. Child audience profiles are never followed or exposed.
create table public.qamar_creator_follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, creator_id),
  constraint qamar_creator_follow_not_self check (follower_id <> creator_id)
);

create index qamar_creator_follows_creator_idx
  on public.qamar_creator_follows (creator_id, created_at desc);

alter table public.qamar_creator_follows enable row level security;
revoke all on public.qamar_creator_follows from public, anon, authenticated;
grant select on public.qamar_creator_follows to authenticated;
create policy "accounts can read only their own creator follows"
on public.qamar_creator_follows for select to authenticated
using (follower_id = (select auth.uid()));

-- The video id, not an arbitrary account id, is used to follow/unfollow a creator.
-- The author identity remains server-side and is never returned to the client.
create or replace function public.toggle_qamar_creator_follow(
  p_video_id uuid,
  p_profile_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_creator_id uuid;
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

  -- Unfollowing remains possible even if the video was later removed from the feed.
  select creator_id into v_creator_id
  from public.qamar_creator_follows
  where follower_id = (select auth.uid())
    and creator_id = (
      select vs.submitted_by from public.video_submissions vs where vs.id = p_video_id
    );
  if found then
    delete from public.qamar_creator_follows
    where follower_id = (select auth.uid()) and creator_id = v_creator_id;
    return false;
  end if;

  select vs.submitted_by into v_creator_id
  from public.video_submissions vs
  where vs.id = p_video_id
    and vs.status = 'approved'
    and vs.submitted_by <> (select auth.uid())
    and private.qamar_video_matches_profile(vs.id, p_profile_id);
  if not found then
    raise exception using errcode = '42501', message = 'creator_video_not_available';
  end if;

  perform pg_advisory_xact_lock(hashtext((select auth.uid())::text || ':' || v_creator_id::text || ':follow'));
  insert into public.qamar_creator_follows (follower_id, creator_id)
  values ((select auth.uid()), v_creator_id)
  on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.toggle_qamar_creator_follow(uuid, uuid) from public, anon;
grant execute on function public.toggle_qamar_creator_follow(uuid, uuid) to authenticated;

-- A separate version leaves the existing feed RPC intact for older clients and adds
-- account-level follow state without returning any creator name, contact, or child data.
create or replace function public.get_qamar_feed_v2(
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
  like_count bigint,
  comment_count bigint,
  viewer_liked boolean,
  viewer_saved boolean,
  viewer_follows_creator boolean,
  can_follow_creator boolean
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
    (select count(*) from public.video_likes vl where vl.video_submission_id = vs.id),
    (select count(*) from public.video_comments vc where vc.video_submission_id = vs.id and vc.status = 'approved'),
    exists (
      select 1 from public.video_likes vl
      where vl.video_submission_id = vs.id and vl.audience_profile_id = p_profile_id
    ),
    exists (
      select 1 from public.video_saves vsave
      where vsave.video_submission_id = vs.id and vsave.audience_profile_id = p_profile_id
    ),
    exists (
      select 1 from public.qamar_creator_follows qcf
      where qcf.follower_id = (select auth.uid()) and qcf.creator_id = vs.submitted_by
    ),
    vs.submitted_by <> (select auth.uid())
  from public.video_submissions vs
  where private.qamar_video_matches_profile(vs.id, p_profile_id)
    and (
      nullif(btrim(coalesce(p_search, '')), '') is null
      or (vs.title || ' ' || vs.description) ilike ('%' || btrim(p_search) || '%')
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
revoke all on function public.get_qamar_feed_v2(uuid, text, integer, integer, uuid, boolean) from public, anon;
grant execute on function public.get_qamar_feed_v2(uuid, text, integer, integer, uuid, boolean) to authenticated;
