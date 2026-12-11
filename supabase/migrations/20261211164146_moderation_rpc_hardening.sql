-- Harden admin RPC exposure and add indexes for foreign-key access paths.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function public.is_qamar_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.qamar_admins qa
    where qa.user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_qamar_admin() from public, anon;
grant execute on function public.is_qamar_admin() to authenticated;

create or replace function private.moderate_video_submission(
  p_video_id uuid,
  p_decision text,
  p_note text,
  p_category_ids uuid[],
  p_age_bands text[],
  p_languages text[],
  p_audio_policy text,
  p_sensory_flags text[],
  p_content_source text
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
revoke all on function private.moderate_video_submission(uuid, text, text, uuid[], text[], text[], text, text[], text) from public, anon;
grant execute on function private.moderate_video_submission(uuid, text, text, uuid[], text[], text[], text, text[], text) to authenticated;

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
language sql
security invoker
set search_path = ''
as $$
  select private.moderate_video_submission(
    p_video_id, p_decision, p_note, p_category_ids, p_age_bands,
    p_languages, p_audio_policy, p_sensory_flags, p_content_source
  );
$$;
revoke all on function public.moderate_video_submission(uuid, text, text, uuid[], text[], text[], text, text[], text) from public, anon;
grant execute on function public.moderate_video_submission(uuid, text, text, uuid[], text[], text[], text, text[], text) to authenticated;

create index if not exists audience_category_preferences_category_id_idx
  on public.audience_category_preferences (category_id);
create index if not exists video_moderation_events_submission_id_idx
  on public.video_moderation_events (video_submission_id);
create index if not exists video_moderation_events_moderator_id_idx
  on public.video_moderation_events (moderator_id);
create index if not exists video_submission_categories_category_id_idx
  on public.video_submission_categories (category_id);
create index if not exists video_submission_categories_assigned_by_idx
  on public.video_submission_categories (assigned_by);
create index if not exists video_submissions_reviewed_by_idx
  on public.video_submissions (reviewed_by);
