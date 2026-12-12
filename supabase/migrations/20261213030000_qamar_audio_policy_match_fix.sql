-- Qamar: treat an "any" (or unset) audio policy as compatible with viewers who
-- accept music, while still protecting strict preferences. A viewer who asks
-- for no music / sound effects only / quiet sounds must never receive a video
-- whose audio was not explicitly tagged to match.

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
        or coalesce(vs.audio_policy, 'any') = pref.music_preference
        or (coalesce(vs.audio_policy, 'any') = 'any' and pref.music_preference = 'with_music')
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
      and (
        v_music_preference = 'any'
        or coalesce(vs.audio_policy, 'any') = v_music_preference
        or (coalesce(vs.audio_policy, 'any') = 'any' and v_music_preference = 'with_music')
        or (v_music_preference = 'no_music' and vs.audio_policy = 'sound_effects_only')
      )
  ) then
    return 'no_audio_match';
  end if;
  if v_content_source <> 'both' and not exists (
    select 1 from public.video_submissions vs
    where vs.status = 'approved' and v_age_band = any(vs.target_age_bands)
      and vs.languages && v_languages
      and (
        v_music_preference = 'any'
        or coalesce(vs.audio_policy, 'any') = v_music_preference
        or (coalesce(vs.audio_policy, 'any') = 'any' and v_music_preference = 'with_music')
        or (v_music_preference = 'no_music' and vs.audio_policy = 'sound_effects_only')
      )
      and vs.content_source = v_content_source
  ) then
    return 'no_source_match';
  end if;
  return 'preferences_or_categories';
end;
$$;
revoke all on function public.get_qamar_feed_empty_reason(uuid) from public, anon;
grant execute on function public.get_qamar_feed_empty_reason(uuid) to authenticated;
