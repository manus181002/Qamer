-- Qamar platform management: server-recorded rights declarations, safe feed diagnostics,
-- owner-only media access, and audited administrative video lifecycle operations.

alter table public.video_submissions
  add column rights_confirmed_at timestamptz;

comment on column public.video_submissions.rights_confirmed_at is
  'Server timestamp for the uploader declaration that they own or are licensed to use the submitted media.';

-- New uploads must go through the RPC below so the rights declaration is recorded by the server.
revoke insert on public.video_submissions from authenticated;

create or replace function public.create_qamar_video_submission(
  p_title text,
  p_description text,
  p_file_name text,
  p_mime_type text,
  p_file_size_bytes bigint,
  p_rights_confirmed boolean
)
returns table (id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid := (select auth.uid());
  v_id uuid := gen_random_uuid();
  v_storage_path text;
begin
  if v_owner_id is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_rights_confirmed is distinct from true then
    raise exception using errcode = '22023', message = 'rights_declaration_required';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 120
     or char_length(coalesce(p_description, '')) > 1000
     or char_length(coalesce(p_file_name, '')) not between 1 and 255
     or p_mime_type is null
     or p_mime_type not in ('video/mp4', 'video/webm')
     or p_file_size_bytes is null
     or p_file_size_bytes not between 1 and 52428800 then
    raise exception using errcode = '22023', message = 'invalid_video_submission';
  end if;

  v_storage_path := v_owner_id::text || '/' || v_id::text || '.' ||
    case p_mime_type when 'video/webm' then 'webm' else 'mp4' end;

  insert into public.video_submissions (
    id, submitted_by, title, description, storage_path, file_name, mime_type,
    file_size_bytes, status, rights_confirmed_at
  ) values (
    v_id, v_owner_id, btrim(p_title), coalesce(p_description, ''), v_storage_path,
    p_file_name, p_mime_type, p_file_size_bytes, 'pending_review', now()
  );

  return query select v_id, v_storage_path;
end;
$$;
revoke all on function public.create_qamar_video_submission(text, text, text, text, bigint, boolean) from public, anon;
grant execute on function public.create_qamar_video_submission(text, text, text, text, bigint, boolean) to authenticated;

-- A submitter may preview only their own private upload; this does not make any object public.
create policy "submitters can read only their own Qamar uploads"
on storage.objects for select to authenticated
using (
  bucket_id = 'qamar-videos'
  and exists (
    select 1 from public.video_submissions vs
    where vs.storage_path = name and vs.submitted_by = (select auth.uid())
  )
);

create policy "Qamar admins can delete private video objects"
on storage.objects for delete to authenticated
using (bucket_id = 'qamar-videos' and public.is_qamar_admin());

-- Admin audit survives permanent video deletion and stores no uploader identity or media contents.
create table public.qamar_video_admin_events (
  id uuid primary key default gen_random_uuid(),
  video_submission_id uuid not null,
  admin_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('metadata_updated', 'suspended', 'deleted')),
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.qamar_video_admin_events enable row level security;
revoke all on public.qamar_video_admin_events from public, anon, authenticated;
grant select on public.qamar_video_admin_events to authenticated;
create policy "only Qamar admins can read video admin events"
on public.qamar_video_admin_events for select to authenticated
using (public.is_qamar_admin());

create or replace function public.admin_update_qamar_video_metadata(
  p_video_id uuid,
  p_title text,
  p_description text
)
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
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 120
     or char_length(coalesce(p_description, '')) > 1000 then
    raise exception using errcode = '22023', message = 'invalid_video_metadata';
  end if;

  select status into v_status
  from public.video_submissions
  where id = p_video_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'video_not_found';
  end if;

  update public.video_submissions
  set title = btrim(p_title), description = coalesce(p_description, '')
  where id = p_video_id;

  insert into public.qamar_video_admin_events (video_submission_id, admin_id, action, details)
  values (p_video_id, (select auth.uid()), 'metadata_updated', jsonb_build_object('fields', jsonb_build_array('title', 'description'), 'status_at_edit', v_status));
end;
$$;
revoke all on function public.admin_update_qamar_video_metadata(uuid, text, text) from public, anon;
grant execute on function public.admin_update_qamar_video_metadata(uuid, text, text) to authenticated;

create or replace function public.admin_suspend_qamar_video(
  p_video_id uuid,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_storage_path text;
begin
  if (select auth.uid()) is null or not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 4 then
    raise exception using errcode = '22023', message = 'suspension_reason_required';
  end if;

  select status, storage_path into v_status, v_storage_path
  from public.video_submissions
  where id = p_video_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'video_not_found';
  end if;
  if v_status <> 'suspended' then
    update public.video_submissions set status = 'suspended' where id = p_video_id;
    insert into public.qamar_video_admin_events (video_submission_id, admin_id, action, reason)
    values (p_video_id, (select auth.uid()), 'suspended', left(btrim(p_reason), 1000));
  end if;
  return v_storage_path;
end;
$$;
revoke all on function public.admin_suspend_qamar_video(uuid, text) from public, anon;
grant execute on function public.admin_suspend_qamar_video(uuid, text) to authenticated;

create or replace function public.admin_delete_suspended_qamar_video(
  p_video_id uuid,
  p_reason text
)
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
  if char_length(btrim(coalesce(p_reason, ''))) < 4 then
    raise exception using errcode = '22023', message = 'deletion_reason_required';
  end if;

  select status into v_status
  from public.video_submissions
  where id = p_video_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'video_not_found';
  end if;
  if v_status <> 'suspended' then
    raise exception using errcode = '22023', message = 'video_must_be_suspended_first';
  end if;

  insert into public.qamar_video_admin_events (video_submission_id, admin_id, action, reason)
  values (p_video_id, (select auth.uid()), 'deleted', left(btrim(p_reason), 1000));
  delete from public.video_submissions where id = p_video_id;
end;
$$;
revoke all on function public.admin_delete_suspended_qamar_video(uuid, text) from public, anon;
grant execute on function public.admin_delete_suspended_qamar_video(uuid, text) to authenticated;

-- Explain an empty main feed without returning video IDs, titles, or other viewers' profiles.
create or replace function public.get_qamar_feed_empty_reason(p_profile_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_age_band text;
  v_languages text[];
  v_music_preference text;
  v_content_source text;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  select ap.age_band, pref.languages, pref.music_preference, pref.content_source
  into v_age_band, v_languages, v_music_preference, v_content_source
  from public.audience_profiles ap
  join public.audience_preferences pref on pref.audience_profile_id = ap.id
  where ap.id = p_profile_id and ap.owner_id = (select auth.uid());
  if not found then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  if not exists (select 1 from public.video_submissions vs where vs.status = 'approved') then
    return 'no_approved_videos';
  end if;
  if not exists (
    select 1 from public.video_submissions vs
    where vs.status = 'approved' and v_age_band = any(vs.target_age_bands)
  ) then
    return 'no_age_safe_match';
  end if;
  if not exists (
    select 1 from public.video_submissions vs
    where vs.status = 'approved' and v_age_band = any(vs.target_age_bands)
      and vs.languages && v_languages
  ) then
    return 'no_language_match';
  end if;
  if not exists (
    select 1 from public.video_submissions vs
    where vs.status = 'approved' and v_age_band = any(vs.target_age_bands)
      and vs.languages && v_languages
      and (v_music_preference = 'any' or vs.audio_policy = v_music_preference
        or (v_music_preference = 'no_music' and vs.audio_policy = 'sound_effects_only'))
  ) then
    return 'no_audio_match';
  end if;
  if v_content_source <> 'both' and not exists (
    select 1 from public.video_submissions vs
    where vs.status = 'approved' and v_age_band = any(vs.target_age_bands)
      and vs.languages && v_languages
      and (v_music_preference = 'any' or vs.audio_policy = v_music_preference
        or (v_music_preference = 'no_music' and vs.audio_policy = 'sound_effects_only'))
      and vs.content_source = v_content_source
  ) then
    return 'no_source_match';
  end if;
  return 'preferences_or_categories';
end;
$$;
revoke all on function public.get_qamar_feed_empty_reason(uuid) from public, anon;
grant execute on function public.get_qamar_feed_empty_reason(uuid) to authenticated;


-- Atomically update a viewer's own display name, age band, matching preferences,
-- selected categories, and administrator-configured onboarding answers.
create or replace function public.update_qamar_audience_profile(
  p_profile_id uuid,
  p_display_name text,
  p_age_band text,
  p_languages text[],
  p_music_preference text,
  p_content_source text,
  p_viewing_goal text,
  p_sensory_preferences text[],
  p_category_ids uuid[],
  p_choice_answers jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile_type text;
  v_category_count integer;
  v_category_distinct_count integer;
  v_languages text[] := coalesce(p_languages, '{}');
  v_sensory text[] := coalesce(p_sensory_preferences, '{}');
  v_categories uuid[] := coalesce(p_category_ids, '{}');
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if char_length(btrim(coalesce(p_display_name, ''))) not between 1 and 80
     or p_age_band is null
     or p_age_band not in ('3_5', '6_8', '9_12', '13_15', '16_17', '18_plus')
     or cardinality(v_languages) not between 1 and 4
     or not (v_languages <@ array['ar', 'en', 'zh', 'tr']::text[])
     or p_music_preference not in ('any', 'with_music', 'no_music', 'sound_effects_only', 'quiet_sounds')
     or p_content_source not in ('human', 'ai', 'both')
     or p_viewing_goal not in ('learning', 'entertainment', 'both')
     or not (v_sensory <@ array['reduce_flicker', 'reduce_fast_transitions', 'avoid_high_contrast', 'reduce_loud_sounds', 'calm_interface']::text[]) then
    raise exception using errcode = '22023', message = 'invalid_audience_preferences';
  end if;
  if cardinality(v_languages) <> (select count(distinct entry.value) from unnest(v_languages) as entry(value)) then
    raise exception using errcode = '22023', message = 'duplicate_language';
  end if;
  if cardinality(v_sensory) <> (select count(distinct entry.value) from unnest(v_sensory) as entry(value)) then
    raise exception using errcode = '22023', message = 'duplicate_sensory_preference';
  end if;
  if cardinality(v_categories) <> (select count(distinct entry.value) from unnest(v_categories) as entry(value)) then
    raise exception using errcode = '22023', message = 'duplicate_category';
  end if;

  select profile_type into v_profile_type
  from public.audience_profiles
  where id = p_profile_id and owner_id = (select auth.uid())
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if (v_profile_type = 'adult' and p_age_band <> '18_plus')
     or (v_profile_type = 'child' and p_age_band = '18_plus') then
    raise exception using errcode = '22023', message = 'age_band_profile_type_mismatch';
  end if;

  select count(*)::integer into v_category_count
  from public.content_categories c
  where c.id = any(v_categories) and c.is_active;
  v_category_distinct_count := cardinality(v_categories);
  if v_category_count <> v_category_distinct_count then
    raise exception using errcode = '22023', message = 'category_inactive_or_invalid';
  end if;

  update public.audience_profiles
  set display_name = btrim(p_display_name), age_band = p_age_band
  where id = p_profile_id;

  update public.audience_preferences
  set languages = v_languages, music_preference = p_music_preference,
      content_source = p_content_source, viewing_goal = p_viewing_goal,
      sensory_preferences = v_sensory
  where audience_profile_id = p_profile_id;
  if not found then
    insert into public.audience_preferences (
      audience_profile_id, languages, music_preference, content_source, viewing_goal, sensory_preferences
    ) values (p_profile_id, v_languages, p_music_preference, p_content_source, p_viewing_goal, v_sensory);
  end if;

  delete from public.audience_category_preferences where audience_profile_id = p_profile_id;
  insert into public.audience_category_preferences (audience_profile_id, category_id)
  select p_profile_id, selected.category_id
  from (select distinct unnest(v_categories) as category_id) selected;

  perform public.save_audience_choice_answers(p_profile_id, coalesce(p_choice_answers, '{}'::jsonb));
end;
$$;
revoke all on function public.update_qamar_audience_profile(uuid, text, text, text[], text, text, text, text[], uuid[], jsonb) from public, anon;
grant execute on function public.update_qamar_audience_profile(uuid, text, text, text[], text, text, text, text[], uuid[], jsonb) to authenticated;
