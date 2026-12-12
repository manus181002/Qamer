-- Normalize phone representation inside Auth's server-side guard. Supabase Auth may
-- persist phone values with a different presentation (for example, without '+'), while
-- approved phone requests and activation claims are stored in E.164 form.
create or replace function private.qamar_phone_activation_allowed(p_phone text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.qamar_phone_activation_claims c
    join public.phone_access_requests r on r.id = c.request_id
    where pg_catalog.regexp_replace(c.phone_e164, '[^0-9]', '', 'g') =
          pg_catalog.regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
      and pg_catalog.length(pg_catalog.regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')) between 8 and 15
      and r.phone_e164 = c.phone_e164
      and r.status = 'activating'
      and c.expires_at > now()
  );
$$;
revoke all on function private.qamar_phone_activation_allowed(text) from public, anon, authenticated;

-- Creator identity is deliberately separate from the private guardian account name and
-- audience/child profile. Only explicitly chosen public aliases and avatar paths are used.
create table if not exists public.qamar_creator_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'منشئ قمر'
    check (char_length(btrim(display_name)) between 2 and 32),
  avatar_path text,
  updated_at timestamptz not null default now(),
  constraint qamar_creator_profiles_avatar_path_owner check (
    avatar_path is null or
    avatar_path ~ ('^' || user_id::text || '/[A-Za-z0-9_-]+[.](png|jpe?g|webp)$')
  )
);
comment on table public.qamar_creator_profiles is
  'Optional public creator alias and avatar only; never contains guardian contact details or audience/child profile data.';

alter table public.qamar_creator_profiles enable row level security;
revoke all on public.qamar_creator_profiles from public, anon, authenticated;
grant select on public.qamar_creator_profiles to authenticated;
grant insert (user_id, display_name, avatar_path) on public.qamar_creator_profiles to authenticated;
grant update (display_name, avatar_path) on public.qamar_creator_profiles to authenticated;

create policy "creator can read own public profile settings"
on public.qamar_creator_profiles for select to authenticated
using (user_id = (select auth.uid()));
create policy "creator can create own public profile settings"
on public.qamar_creator_profiles for insert to authenticated
with check (user_id = (select auth.uid()));
create policy "creator can update own public profile settings"
on public.qamar_creator_profiles for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'qamar-creator-avatars',
  'qamar-creator-avatars',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "creator avatar owner can upload"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'qamar-creator-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
create policy "creator avatar owner can replace"
on storage.objects for update to authenticated
using (
  bucket_id = 'qamar-creator-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'qamar-creator-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
create or replace function private.qamar_creator_avatar_read_allowed(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and exists (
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
  );
$$;
revoke all on function private.qamar_creator_avatar_read_allowed(text) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.qamar_creator_avatar_read_allowed(text) to authenticated;

create policy "creator avatar is readable only by its owner or viewers of approved creators"
on storage.objects for select to authenticated
using (
  bucket_id = 'qamar-creator-avatars'
  and private.qamar_creator_avatar_read_allowed(storage.objects.name)
);
create policy "creator avatar owner can delete"
on storage.objects for delete to authenticated
using (
  bucket_id = 'qamar-creator-avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Extend the feed with only the explicitly public creator alias and avatar object path.
-- Drop/recreate is required because PostgreSQL cannot change a RETURNS TABLE row type in place.
drop function if exists public.get_qamar_feed_v2(uuid, text, integer, integer, uuid, boolean);
create function public.get_qamar_feed_v2(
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
      select 1 from public.video_saves vsave
      where vsave.video_submission_id = vs.id and vsave.audience_profile_id = p_profile_id
    ),
    exists (
      select 1 from public.qamar_creator_follows qcf
      where qcf.follower_id = (select auth.uid()) and qcf.creator_id = vs.submitted_by
    ),
    vs.submitted_by <> (select auth.uid())
  from public.video_submissions vs
  left join public.qamar_creator_profiles cp on cp.user_id = vs.submitted_by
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

create or replace function public.get_qamar_creator_profile_v1(
  p_creator_id uuid,
  p_profile_id uuid
)
returns table (
  creator_id uuid,
  display_name text,
  avatar_path text,
  video_count bigint,
  follower_count bigint,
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
    cp.avatar_path,
    count(vs.id)::bigint,
    (select count(*) from public.qamar_creator_follows qcf where qcf.creator_id = p_creator_id),
    exists (
      select 1 from public.qamar_creator_follows qcf
      where qcf.creator_id = p_creator_id and qcf.follower_id = (select auth.uid())
    )
  from public.video_submissions vs
  left join public.qamar_creator_profiles cp on cp.user_id = p_creator_id
  where vs.submitted_by = p_creator_id
    and private.qamar_video_matches_profile(vs.id, p_profile_id)
  group by cp.display_name, cp.avatar_path
  having count(vs.id) > 0;
end;
$$;
revoke all on function public.get_qamar_creator_profile_v1(uuid, uuid) from public, anon;
grant execute on function public.get_qamar_creator_profile_v1(uuid, uuid) to authenticated;

create or replace function public.get_qamar_creator_videos_v1(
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
  select vs.id, vs.title, vs.description, vs.storage_path, vs.submitted_at
  from public.video_submissions vs
  where vs.submitted_by = p_creator_id
    and private.qamar_video_matches_profile(vs.id, p_profile_id)
  order by vs.approved_at desc, vs.id desc
  limit v_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_creator_videos_v1(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.get_qamar_creator_videos_v1(uuid, uuid, integer, integer) to authenticated;
