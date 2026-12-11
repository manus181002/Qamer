-- Qamar phase 3 foundation: private video uploads and mandatory admin review.
-- No public bucket and no client-controlled admin role assignment.

create table public.qamar_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_at timestamptz not null default now()
);

comment on table public.qamar_admins is 'Trusted allow-list of Qamar moderators; provisioned by a project owner, never by an app client.';

alter table public.qamar_admins enable row level security;
revoke all on public.qamar_admins from anon, authenticated;
grant select on public.qamar_admins to authenticated;
create policy "admins can read their own Qamar role"
on public.qamar_admins for select to authenticated
using (user_id = (select auth.uid()));

create or replace function public.is_qamar_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.qamar_admins qa
    where qa.user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_qamar_admin() from public, anon;
grant execute on function public.is_qamar_admin() to authenticated;

create table public.video_submissions (
  id uuid primary key default gen_random_uuid(),
  submitted_by uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 255),
  mime_type text not null check (mime_type in ('video/mp4', 'video/webm')),
  file_size_bytes bigint not null check (file_size_bytes between 1 and 52428800),
  status text not null default 'pending_review' check (status in ('pending_review', 'approved', 'rejected', 'suspended')),
  target_age_bands text[] not null default '{}'
    check (target_age_bands <@ array['3_5', '6_8', '9_12', '13_15', '16_17', '18_plus']::text[]),
  languages text[] not null default '{}'
    check (languages <@ array['ar', 'en', 'zh', 'tr']::text[]),
  audio_policy text check (audio_policy in ('any', 'with_music', 'no_music', 'sound_effects_only', 'quiet_sounds')),
  content_source text check (content_source in ('human', 'ai')),
  sensory_flags text[] not null default '{}'
    check (sensory_flags <@ array['reduce_flicker', 'reduce_fast_transitions', 'avoid_high_contrast', 'reduce_loud_sounds', 'calm_interface']::text[]),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  rejection_note text,
  constraint video_storage_path_is_owner_scoped check (
    storage_path = submitted_by::text || '/' || id::text || '.' ||
      case mime_type when 'video/mp4' then 'mp4' when 'video/webm' then 'webm' end
  )
);

create index video_submissions_owner_idx on public.video_submissions (submitted_by, submitted_at desc);
create index video_submissions_review_queue_idx on public.video_submissions (status, submitted_at asc);

alter table public.video_submissions enable row level security;
revoke all on public.video_submissions from anon, authenticated;
grant select, insert, delete on public.video_submissions to authenticated;
create policy "submitters and admins can read video submissions"
on public.video_submissions for select to authenticated
using (submitted_by = (select auth.uid()) or public.is_qamar_admin());
create policy "authenticated users can submit pending videos for themselves"
on public.video_submissions for insert to authenticated
with check (
  submitted_by = (select auth.uid())
  and status = 'pending_review'
  and reviewed_at is null
  and reviewed_by is null
  and approved_at is null
  and target_age_bands = '{}'
  and languages = '{}'
  and audio_policy is null
  and content_source is null
  and sensory_flags = '{}'
);
create policy "submitters can remove only their own pending submissions"
on public.video_submissions for delete to authenticated
using (submitted_by = (select auth.uid()) and status = 'pending_review');

create table public.video_submission_categories (
  video_submission_id uuid not null references public.video_submissions (id) on delete cascade,
  category_id uuid not null references public.content_categories (id) on delete restrict,
  assigned_by uuid not null references auth.users (id) on delete restrict,
  assigned_at timestamptz not null default now(),
  primary key (video_submission_id, category_id)
);
alter table public.video_submission_categories enable row level security;
revoke all on public.video_submission_categories from anon, authenticated;
grant select on public.video_submission_categories to authenticated;
create policy "only admins can read video classifications"
on public.video_submission_categories for select to authenticated
using (public.is_qamar_admin());

create table public.video_moderation_events (
  id uuid primary key default gen_random_uuid(),
  video_submission_id uuid not null references public.video_submissions (id) on delete cascade,
  moderator_id uuid not null references auth.users (id) on delete restrict,
  decision text not null check (decision in ('approved', 'rejected')),
  note text,
  created_at timestamptz not null default now()
);
alter table public.video_moderation_events enable row level security;
revoke all on public.video_moderation_events from anon, authenticated;
grant select on public.video_moderation_events to authenticated;
create policy "only admins can read moderation events"
on public.video_moderation_events for select to authenticated
using (public.is_qamar_admin());

create or replace function public.moderate_video_submission(
  p_video_id uuid,
  p_decision text,
  p_note text default null,
  p_category_ids uuid[] default '{}',
  p_age_bands text[] default '{}',
  p_languages text[] default '{}',
  p_audio_policy text default null,
  p_sensory_flags text[] default '{}',
  p_content_source text default 'human'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_category_count integer;
begin
  if (select auth.uid()) is null or not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '22023', message = 'invalid_decision';
  end if;

  select status into v_status
  from public.video_submissions
  where id = p_video_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'submission_not_found';
  end if;
  if v_status <> 'pending_review' then
    raise exception using errcode = '22023', message = 'submission_already_reviewed';
  end if;

  if p_decision = 'approved' then
    if coalesce(cardinality(p_category_ids), 0) < 1
       or coalesce(cardinality(p_age_bands), 0) < 1
       or coalesce(cardinality(p_languages), 0) < 1
       or p_audio_policy is null
       or p_audio_policy not in ('any', 'with_music', 'no_music', 'sound_effects_only', 'quiet_sounds')
       or p_content_source is null
       or p_content_source not in ('human', 'ai')
       or not (p_age_bands <@ array['3_5', '6_8', '9_12', '13_15', '16_17', '18_plus']::text[])
       or not (p_languages <@ array['ar', 'en', 'zh', 'tr']::text[])
       or not (coalesce(p_sensory_flags, '{}') <@ array['reduce_flicker', 'reduce_fast_transitions', 'avoid_high_contrast', 'reduce_loud_sounds', 'calm_interface']::text[])
    then
      raise exception using errcode = '22023', message = 'classification_required_or_invalid';
    end if;

    select count(*) into v_category_count
    from public.content_categories c
    where c.id = any(p_category_ids) and c.is_active;
    if v_category_count <> cardinality(p_category_ids) then
      raise exception using errcode = '22023', message = 'category_inactive_or_invalid';
    end if;

    insert into public.video_submission_categories (video_submission_id, category_id, assigned_by)
    select p_video_id, selected.category_id, (select auth.uid())
    from (select distinct unnest(p_category_ids) as category_id) selected;

    update public.video_submissions
    set status = 'approved', target_age_bands = p_age_bands,
        languages = p_languages, audio_policy = p_audio_policy,
        content_source = p_content_source,
        sensory_flags = coalesce(p_sensory_flags, '{}'),
        reviewed_at = now(), reviewed_by = (select auth.uid()), approved_at = now(),
        rejection_note = null
    where id = p_video_id;
  else
    if char_length(btrim(coalesce(p_note, ''))) < 4 then
      raise exception using errcode = '22023', message = 'rejection_note_required';
    end if;
    update public.video_submissions
    set status = 'rejected', reviewed_at = now(), reviewed_by = (select auth.uid()),
        rejection_note = left(btrim(p_note), 1000)
    where id = p_video_id;
  end if;

  insert into public.video_moderation_events (video_submission_id, moderator_id, decision, note)
  values (p_video_id, (select auth.uid()), p_decision, nullif(left(btrim(coalesce(p_note, '')), 1000), ''));
end;
$$;
revoke all on function public.moderate_video_submission(uuid, text, text, uuid[], text[], text[], text, text[], text) from public, anon;
grant execute on function public.moderate_video_submission(uuid, text, text, uuid[], text[], text[], text, text[], text) to authenticated;

-- Private storage: viewer access is intentionally not granted by this phase.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('qamar-videos', 'qamar-videos', false, 52428800, array['video/mp4', 'video/webm'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "submitters can upload only their pending Qamar video object"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'qamar-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1 from public.video_submissions vs
    where vs.storage_path = name
      and vs.submitted_by = (select auth.uid())
      and vs.status = 'pending_review'
  )
);
create policy "only Qamar admins can read private video objects"
on storage.objects for select to authenticated
using (bucket_id = 'qamar-videos' and public.is_qamar_admin());
create policy "submitters can remove only their own pending upload"
on storage.objects for delete to authenticated
using (
  bucket_id = 'qamar-videos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1 from public.video_submissions vs
    where vs.storage_path = name
      and vs.submitted_by = (select auth.uid())
      and vs.status = 'pending_review'
  )
);
