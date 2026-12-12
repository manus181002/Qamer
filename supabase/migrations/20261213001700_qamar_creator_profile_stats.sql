create or replace function public.get_qamar_creator_profile_v2(
  p_creator_id uuid,
  p_profile_id uuid
)
returns table (
  creator_id uuid,
  display_name text,
  avatar_path text,
  video_count bigint,
  like_count bigint,
  follower_count bigint,
  following_count bigint,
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
  if p_creator_id is null or p_profile_id is null or not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  return query
  select
    p_creator_id,
    coalesce(nullif(btrim(cp.display_name), ''), 'منشئ قمر'),
    cp.avatar_path,
    count(vs.id)::bigint,
    coalesce(sum(like_totals.total_likes), 0)::bigint,
    (select count(*) from public.qamar_creator_follows qcf where qcf.creator_id = p_creator_id),
    (select count(*) from public.qamar_creator_follows qcf where qcf.follower_id = p_creator_id),
    exists (
      select 1 from public.qamar_creator_follows qcf
      where qcf.creator_id = p_creator_id and qcf.follower_id = (select auth.uid())
    )
  from public.video_submissions vs
  left join public.qamar_creator_profiles cp on cp.user_id = p_creator_id
  left join lateral (
    select count(*)::bigint as total_likes
    from public.video_likes vl
    where vl.video_submission_id = vs.id
  ) like_totals on true
  where vs.submitted_by = p_creator_id
    and private.qamar_video_matches_profile(vs.id, p_profile_id)
  group by cp.display_name, cp.avatar_path
  having count(vs.id) > 0;
end;
$$;

revoke all on function public.get_qamar_creator_profile_v2(uuid, uuid) from public, anon;
grant execute on function public.get_qamar_creator_profile_v2(uuid, uuid) to authenticated;
