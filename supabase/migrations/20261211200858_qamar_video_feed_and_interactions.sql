-- Qamar viewer feed: only approved content matching an owned audience profile is readable.
-- Likes and saves are private to the profile; comments are hidden until admin approval.

create table public.video_likes (
  video_submission_id uuid not null references public.video_submissions (id) on delete cascade,
  audience_profile_id uuid not null references public.audience_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_submission_id, audience_profile_id)
);
create index video_likes_profile_created_idx on public.video_likes (audience_profile_id, created_at desc);
create index video_likes_video_idx on public.video_likes (video_submission_id);

create table public.video_saves (
  video_submission_id uuid not null references public.video_submissions (id) on delete cascade,
  audience_profile_id uuid not null references public.audience_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_submission_id, audience_profile_id)
);
create index video_saves_profile_created_idx on public.video_saves (audience_profile_id, created_at desc);

create table public.video_comments (
  id uuid primary key default gen_random_uuid(),
  video_submission_id uuid not null references public.video_submissions (id) on delete cascade,
  audience_profile_id uuid not null references public.audience_profiles (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  moderated_at timestamptz,
  moderated_by uuid references auth.users (id) on delete set null
);
create index video_comments_video_status_created_idx on public.video_comments (video_submission_id, status, created_at desc);
create index video_comments_profile_created_idx on public.video_comments (audience_profile_id, created_at desc);

alter table public.video_likes enable row level security;
alter table public.video_saves enable row level security;
alter table public.video_comments enable row level security;

revoke all on public.video_likes from public, anon, authenticated;
revoke all on public.video_saves from public, anon, authenticated;
revoke all on public.video_comments from public, anon, authenticated;
grant select on public.video_likes, public.video_saves, public.video_comments to authenticated;

create policy "owners can read their own video likes"
on public.video_likes for select to authenticated
using (exists (
  select 1 from public.audience_profiles ap
  where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
));
create policy "owners can read their own video saves"
on public.video_saves for select to authenticated
using (exists (
  select 1 from public.audience_profiles ap
  where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
));
-- Only Auth Admin API flows can set this server-owned app_metadata marker. Public sign-up
-- remains blocked and continues to require the existing approved phone activation flow.
create or replace function private.guard_qamar_auth_user_creation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_id uuid;
begin
  if new.phone is null then
    return new;
  end if;

  if new.raw_app_meta_data ->> 'provider' = 'google' then
    return new;
  end if;

  if new.raw_app_meta_data ->> 'qamar_admin_provisioning' = 'true' then
    return new;
  end if;

  begin
    v_request_id := nullif(new.raw_app_meta_data ->> 'qamar_activation_request_id', '')::uuid;
  exception when invalid_text_representation then
    v_request_id := null;
  end;

  if v_request_id is null or not exists (
    select 1
    from public.phone_access_requests r
    where r.id = v_request_id
      and r.phone_e164 = new.phone
      and r.status = 'activating'
  ) then
    raise exception using errcode = '42501', message = 'phone_signup_requires_admin_approval';
  end if;

  return new;
end;
$$;
revoke all on function private.guard_qamar_auth_user_creation() from public, anon, authenticated;

-- A service-role-only claim prevents two concurrent first-admin setup requests.
create table private.qamar_admin_bootstrap_state (
  singleton boolean primary key default true check (singleton),
  claim_token uuid,
  claim_started_at timestamptz,
  completed_at timestamptz
);
insert into private.qamar_admin_bootstrap_state (singleton) values (true);
alter table private.qamar_admin_bootstrap_state enable row level security;
revoke all on private.qamar_admin_bootstrap_state from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, update on private.qamar_admin_bootstrap_state to service_role;

create or replace function public.claim_qamar_admin_bootstrap(p_claim_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_claim_token is null or exists (select 1 from public.qamar_admins) then
    return false;
  end if;
  update private.qamar_admin_bootstrap_state
  set claim_token = p_claim_token, claim_started_at = now()
  where singleton
    and completed_at is null
    and (claim_token is null or claim_started_at < now() - interval '1 hour');
  return found;
end;
$$;
revoke all on function public.claim_qamar_admin_bootstrap(uuid) from public, anon, authenticated;
grant execute on function public.claim_qamar_admin_bootstrap(uuid) to service_role;

create or replace function public.finish_qamar_admin_bootstrap(p_claim_token uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.qamar_admin_bootstrap_state
  set completed_at = now()
  where singleton and claim_token = p_claim_token and completed_at is null;
  if not found then
    raise exception using errcode = '22023', message = 'invalid_bootstrap_claim';
  end if;
end;
$$;
revoke all on function public.finish_qamar_admin_bootstrap(uuid) from public, anon, authenticated;
grant execute on function public.finish_qamar_admin_bootstrap(uuid) to service_role;

create or replace function public.release_qamar_admin_bootstrap(p_claim_token uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.qamar_admin_bootstrap_state
  set claim_token = null, claim_started_at = null
  where singleton and claim_token = p_claim_token and completed_at is null;
$$;
revoke all on function public.release_qamar_admin_bootstrap(uuid) from public, anon, authenticated;
grant execute on function public.release_qamar_admin_bootstrap(uuid) to service_role;

-- Internal matcher checks the supplied profile belongs to the signed-in account and
-- that the approved video satisfies its age, language, sound, content, category, goal,
-- and sensory preferences. It returns only a boolean.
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
  select exists (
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
        or vs.audio_policy = pref.music_preference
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

create or replace function public.can_view_qamar_video(p_video_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.audience_profiles ap
    where ap.owner_id = (select auth.uid())
      and private.qamar_video_matches_profile(p_video_id, ap.id)
  );
$$;
revoke all on function public.can_view_qamar_video(uuid) from public, anon;
grant execute on function public.can_view_qamar_video(uuid) to authenticated;

create policy "viewers can read approved comments and owners can read their own"
on public.video_comments for select to authenticated
using (
  (status = 'approved' and public.can_view_qamar_video(video_submission_id))
  or exists (
    select 1 from public.audience_profiles ap
    where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
  )
  or public.is_qamar_admin()
);

create policy "viewers can read only approved matching videos"
on public.video_submissions for select to authenticated
using (status = 'approved' and public.can_view_qamar_video(id));

-- Replace the admin-only read policy with a policy that also permits a matching viewer
-- to request a short-lived private Storage URL for an approved video.
drop policy if exists "only Qamar admins can read private video objects" on storage.objects;
create policy "admins and matching viewers can read approved Qamar videos"
on storage.objects for select to authenticated
using (
  bucket_id = 'qamar-videos'
  and (
    public.is_qamar_admin()
    or exists (
      select 1 from public.video_submissions vs
      where vs.storage_path = name
        and vs.status = 'approved'
        and public.can_view_qamar_video(vs.id)
    )
  )
);

create or replace function public.get_qamar_feed(
  p_profile_id uuid,
  p_search text default null,
  p_limit integer default 20,
  p_offset integer default 0,
  p_video_id uuid default null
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
  viewer_saved boolean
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
    )
  from public.video_submissions vs
  where private.qamar_video_matches_profile(vs.id, p_profile_id)
    and (
      nullif(btrim(coalesce(p_search, '')), '') is null
      or (vs.title || ' ' || vs.description) ilike ('%' || btrim(p_search) || '%')
    )
    and (p_video_id is null or vs.id = p_video_id)
  order by vs.approved_at desc, vs.id desc
  limit v_limit offset v_offset;
end;
$$;
revoke all on function public.get_qamar_feed(uuid, text, integer, integer, uuid) from public, anon;
grant execute on function public.get_qamar_feed(uuid, text, integer, integer, uuid) to authenticated;

create or replace function public.toggle_qamar_like(p_video_id uuid, p_profile_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if (select auth.uid()) is null or not private.qamar_video_matches_profile(p_video_id, p_profile_id) then
    raise exception using errcode = '42501', message = 'video_not_available';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_video_id::text || ':' || p_profile_id::text));
  insert into public.video_likes (video_submission_id, audience_profile_id)
  values (p_video_id, p_profile_id)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 1 then return true; end if;
  delete from public.video_likes
  where video_submission_id = p_video_id and audience_profile_id = p_profile_id;
  return false;
end;
$$;
revoke all on function public.toggle_qamar_like(uuid, uuid) from public, anon;
grant execute on function public.toggle_qamar_like(uuid, uuid) to authenticated;

create or replace function public.toggle_qamar_save(p_video_id uuid, p_profile_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if (select auth.uid()) is null or not private.qamar_video_matches_profile(p_video_id, p_profile_id) then
    raise exception using errcode = '42501', message = 'video_not_available';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_video_id::text || ':' || p_profile_id::text || ':save'));
  insert into public.video_saves (video_submission_id, audience_profile_id)
  values (p_video_id, p_profile_id)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 1 then return true; end if;
  delete from public.video_saves
  where video_submission_id = p_video_id and audience_profile_id = p_profile_id;
  return false;
end;
$$;
revoke all on function public.toggle_qamar_save(uuid, uuid) from public, anon;
grant execute on function public.toggle_qamar_save(uuid, uuid) to authenticated;

create or replace function public.get_video_comments(p_video_id uuid, p_limit integer default 50)
returns table (id uuid, body text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.can_view_qamar_video(p_video_id) then
    raise exception using errcode = '42501', message = 'video_not_available';
  end if;
  return query
  select vc.id, vc.body, vc.created_at
  from public.video_comments vc
  where vc.video_submission_id = p_video_id and vc.status = 'approved'
  order by vc.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 50);
end;
$$;
revoke all on function public.get_video_comments(uuid, integer) from public, anon;
grant execute on function public.get_video_comments(uuid, integer) to authenticated;

create or replace function public.submit_video_comment(
  p_video_id uuid,
  p_profile_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comment_id uuid;
  v_recent_count integer;
  v_body text := btrim(coalesce(p_body, ''));
begin
  if (select auth.uid()) is null or not private.qamar_video_matches_profile(p_video_id, p_profile_id) then
    raise exception using errcode = '42501', message = 'video_not_available';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 1000 then
    raise exception using errcode = '22023', message = 'invalid_comment_length';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_profile_id::text || ':comments'));
  select count(*)::integer into v_recent_count
  from public.video_comments vc
  where vc.audience_profile_id = p_profile_id
    and vc.created_at > now() - interval '1 hour';
  if v_recent_count >= 10 then
    raise exception using errcode = '22023', message = 'comment_rate_limited';
  end if;
  insert into public.video_comments (video_submission_id, audience_profile_id, body, status)
  values (p_video_id, p_profile_id, v_body, 'pending')
  returning id into v_comment_id;
  return v_comment_id;
end;
$$;
revoke all on function public.submit_video_comment(uuid, uuid, text) from public, anon;
grant execute on function public.submit_video_comment(uuid, uuid, text) to authenticated;

create or replace function public.moderate_video_comment(p_comment_id uuid, p_decision text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if (select auth.uid()) is null or not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '22023', message = 'invalid_comment_decision';
  end if;
  select status into v_status
  from public.video_comments
  where id = p_comment_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'comment_not_found';
  end if;
  if v_status <> 'pending' then
    raise exception using errcode = '22023', message = 'comment_already_reviewed';
  end if;
  update public.video_comments
  set status = p_decision, moderated_at = now(), moderated_by = (select auth.uid())
  where id = p_comment_id;
end;
$$;
revoke all on function public.moderate_video_comment(uuid, text) from public, anon;
grant execute on function public.moderate_video_comment(uuid, text) to authenticated;
