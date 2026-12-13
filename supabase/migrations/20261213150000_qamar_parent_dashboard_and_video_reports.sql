-- Parent monitoring, verified lesson results and moderated video reports.
-- Apply after 20261213120000_qamar_admin_moderation_activity.sql.

-- Keep the unique child/video history row fresh when the child watches again.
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
  on conflict (video_submission_id, audience_profile_id)
  do update set viewed_at = excluded.viewed_at;
end;
$$;
revoke all on function public.record_qamar_video_view(uuid, uuid) from public, anon;
grant execute on function public.record_qamar_video_view(uuid, uuid) to authenticated;

-- Teachers can store an actual score after a live lesson has ended.
alter table public.qamar_live_sessions
  add column if not exists score_percent numeric(5,2),
  add column if not exists teacher_feedback text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.qamar_live_sessions'::regclass
      and conname = 'qamar_live_sessions_score_percent_check'
  ) then
    alter table public.qamar_live_sessions
      add constraint qamar_live_sessions_score_percent_check
      check (score_percent is null or score_percent between 0 and 100);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.qamar_live_sessions'::regclass
      and conname = 'qamar_live_sessions_teacher_feedback_check'
  ) then
    alter table public.qamar_live_sessions
      add constraint qamar_live_sessions_teacher_feedback_check
      check (teacher_feedback is null or char_length(teacher_feedback) <= 500);
  end if;
end;
$$;

-- Replace the teacher list RPC to include completed sessions and their results.
drop function if exists public.get_qamar_teacher_live_sessions();
create function public.get_qamar_teacher_live_sessions()
returns table (
  id uuid,
  teacher_id uuid,
  teacher_name text,
  teacher_avatar_path text,
  student_profile_id uuid,
  student_name text,
  student_age_band text,
  subject text,
  status text,
  room_code text,
  requested_at timestamptz,
  accepted_at timestamptz,
  parent_consent_at timestamptz,
  score_percent numeric,
  teacher_feedback text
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
    select 1 from public.qamar_teacher_profiles tp
    where tp.user_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'not_a_teacher';
  end if;

  return query
  select s.id, s.teacher_id,
    coalesce(nullif(btrim(tp.display_name), ''), 'مدرس قمر'),
    tp.avatar_path, s.student_profile_id,
    coalesce(nullif(btrim(ap.display_name), ''), 'طالب قمر'), ap.age_band,
    s.subject, s.status, s.room_code, s.requested_at, s.accepted_at,
    s.parent_consent_at, s.score_percent, s.teacher_feedback
  from public.qamar_live_sessions s
  join public.qamar_teacher_profiles tp on tp.user_id = s.teacher_id
  join public.audience_profiles ap on ap.id = s.student_profile_id
  where s.teacher_id = (select auth.uid())
  order by case s.status
    when 'requested' then 0 when 'accepted' then 1 when 'live' then 2 else 3 end,
    s.requested_at desc
  limit 100;
end;
$$;
revoke all on function public.get_qamar_teacher_live_sessions() from public, anon;
grant execute on function public.get_qamar_teacher_live_sessions() to authenticated;

create or replace function public.set_qamar_live_session_grade(
  p_session_id uuid,
  p_score_percent numeric,
  p_teacher_feedback text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_feedback text := nullif(btrim(coalesce(p_teacher_feedback, '')), '');
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_score_percent is null or p_score_percent < 0 or p_score_percent > 100 then
    raise exception using errcode = '22023', message = 'invalid_score_percent';
  end if;
  if char_length(coalesce(v_feedback, '')) > 500 then
    raise exception using errcode = '22023', message = 'teacher_feedback_too_long';
  end if;
  if not exists (
    select 1 from public.qamar_teacher_profiles tp
    where tp.user_id = (select auth.uid()) and tp.is_verified
  ) then
    raise exception using errcode = '42501', message = 'verified_teacher_required';
  end if;

  update public.qamar_live_sessions s
  set score_percent = round(p_score_percent, 2),
      teacher_feedback = v_feedback
  where s.id = p_session_id
    and s.teacher_id = (select auth.uid())
    and s.status = 'ended';
  if not found then
    raise exception using errcode = '42501', message = 'ended_teacher_session_not_found';
  end if;
end;
$$;
revoke all on function public.set_qamar_live_session_grade(uuid, numeric, text) from public, anon;
grant execute on function public.set_qamar_live_session_grade(uuid, numeric, text) to authenticated;

-- Parent-only summary for their own child profiles. Session minutes use the
-- server-side watch-time ledger; watched video rows are unique per child/video.
create or replace function public.get_qamar_parent_children()
returns table (
  child_profile_id uuid,
  display_name text,
  age_band text,
  created_at timestamptz,
  today_seconds bigint,
  week_seconds bigint,
  videos_watched bigint,
  lesson_count bigint,
  completed_lesson_count bigint,
  average_score_percent numeric,
  purchased_course_count bigint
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

  return query
  select ap.id, ap.display_name, ap.age_band, ap.created_at,
    coalesce((select sum(ws.seconds_watched)::bigint
      from public.qamar_watch_sessions ws
      where ws.audience_profile_id = ap.id
        and ws.started_at >= (date_trunc('day', now() at time zone 'Asia/Riyadh') at time zone 'Asia/Riyadh')), 0),
    coalesce((select sum(ws.seconds_watched)::bigint
      from public.qamar_watch_sessions ws
      where ws.audience_profile_id = ap.id
        and ws.started_at >= now() - interval '7 days'), 0),
    (select count(*) from public.qamar_video_views vv where vv.audience_profile_id = ap.id),
    (select count(*) from public.qamar_live_sessions ls
      where ls.student_profile_id = ap.id and ls.status not in ('cancelled', 'declined')),
    (select count(*) from public.qamar_live_sessions ls
      where ls.student_profile_id = ap.id and ls.status = 'ended'),
    (select round(avg(ls.score_percent), 1) from public.qamar_live_sessions ls
      where ls.student_profile_id = ap.id and ls.status = 'ended' and ls.score_percent is not null),
    (select count(*) from public.qamar_course_purchases cp
      where cp.student_profile_id = ap.id and cp.status = 'paid')
  from public.audience_profiles ap
  where ap.owner_id = (select auth.uid()) and ap.profile_type = 'child'
  order by ap.created_at, ap.display_name;
end;
$$;
revoke all on function public.get_qamar_parent_children() from public, anon;
grant execute on function public.get_qamar_parent_children() to authenticated;

create or replace function public.get_qamar_parent_watch_history(
  p_child_profile_id uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  video_id uuid,
  child_profile_id uuid,
  child_name text,
  video_title text,
  video_status text,
  viewed_at timestamptz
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
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'invalid_pagination';
  end if;
  if p_child_profile_id is not null and not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_child_profile_id and ap.owner_id = (select auth.uid()) and ap.profile_type = 'child'
  ) then
    raise exception using errcode = '42501', message = 'child_profile_not_owned';
  end if;

  return query
  select vv.video_submission_id, ap.id,
    coalesce(nullif(btrim(ap.display_name), ''), 'ملف طفل'),
    coalesce(nullif(btrim(vs.title), ''), 'فيديو لم يعد متاحاً'),
    vs.status, vv.viewed_at
  from public.qamar_video_views vv
  join public.audience_profiles ap on ap.id = vv.audience_profile_id
  left join public.video_submissions vs on vs.id = vv.video_submission_id
  where ap.owner_id = (select auth.uid())
    and ap.profile_type = 'child'
    and (p_child_profile_id is null or ap.id = p_child_profile_id)
  order by vv.viewed_at desc, vv.video_submission_id
  limit p_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_parent_watch_history(uuid, integer, integer) from public, anon;
grant execute on function public.get_qamar_parent_watch_history(uuid, integer, integer) to authenticated;

create or replace function public.get_qamar_parent_live_lessons(p_child_profile_id uuid)
returns table (
  session_id uuid,
  child_profile_id uuid,
  child_name text,
  teacher_name text,
  subject text,
  status text,
  requested_at timestamptz,
  scheduled_at timestamptz,
  duration_minutes integer,
  score_percent numeric,
  teacher_feedback text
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
    where ap.id = p_child_profile_id and ap.owner_id = (select auth.uid()) and ap.profile_type = 'child'
  ) then
    raise exception using errcode = '42501', message = 'child_profile_not_owned';
  end if;

  return query
  select ls.id, ap.id, ap.display_name,
    coalesce(nullif(btrim(tp.display_name), ''), 'مدرس قمر'), ls.subject,
    ls.status, ls.requested_at, ls.scheduled_at, ls.duration_minutes,
    ls.score_percent, ls.teacher_feedback
  from public.qamar_live_sessions ls
  join public.audience_profiles ap on ap.id = ls.student_profile_id
  left join public.qamar_teacher_profiles tp on tp.user_id = ls.teacher_id
  where ls.student_profile_id = p_child_profile_id
  order by coalesce(ls.scheduled_at, ls.requested_at) desc
  limit 100;
end;
$$;
revoke all on function public.get_qamar_parent_live_lessons(uuid) from public, anon;
grant execute on function public.get_qamar_parent_live_lessons(uuid) to authenticated;

create or replace function public.get_qamar_parent_course_purchases(p_child_profile_id uuid)
returns table (
  purchase_id uuid,
  course_id uuid,
  title text,
  subject text,
  school_grade text,
  teacher_name text,
  amount_sar numeric,
  purchase_status text,
  purchased_at timestamptz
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
    where ap.id = p_child_profile_id and ap.owner_id = (select auth.uid()) and ap.profile_type = 'child'
  ) then
    raise exception using errcode = '42501', message = 'child_profile_not_owned';
  end if;

  return query
  select cp.id, c.id, c.title, c.subject, c.school_grade,
    coalesce(nullif(btrim(tp.display_name), ''), 'مدرس قمر'),
    cp.amount_sar, cp.status, cp.created_at
  from public.qamar_course_purchases cp
  join public.qamar_teacher_courses c on c.id = cp.course_id
  left join public.qamar_teacher_profiles tp on tp.user_id = c.teacher_id
  where cp.student_profile_id = p_child_profile_id and cp.buyer_id = (select auth.uid())
  order by cp.created_at desc
  limit 100;
end;
$$;
revoke all on function public.get_qamar_parent_course_purchases(uuid) from public, anon;
grant execute on function public.get_qamar_parent_course_purchases(uuid) to authenticated;

-- Privacy-limited reports are inserted only through an ownership-checking RPC.
create table if not exists public.qamar_video_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  audience_profile_id uuid not null references public.audience_profiles(id) on delete cascade,
  video_submission_id uuid not null references public.video_submissions(id) on delete cascade,
  reason text not null check (reason in (
    'inappropriate_for_age', 'violence_or_harm', 'bullying_or_harassment',
    'personal_information', 'dangerous_behavior', 'copyright', 'other'
  )),
  details text,
  status text not null default 'pending_review' check (status in ('pending_review', 'under_review', 'resolved', 'dismissed')),
  reviewed_by uuid references auth.users(id) on delete set null,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qamar_video_reports_details_check check (details is null or char_length(details) <= 500),
  constraint qamar_video_reports_review_note_check check (review_note is null or char_length(review_note) <= 500)
);
create index if not exists qamar_video_reports_status_created_idx
  on public.qamar_video_reports(status, created_at desc);
create index if not exists qamar_video_reports_video_idx
  on public.qamar_video_reports(video_submission_id, created_at desc);
create unique index if not exists qamar_video_reports_one_open_per_reporter_video_idx
  on public.qamar_video_reports(reporter_id, video_submission_id)
  where status in ('pending_review', 'under_review');

alter table public.qamar_video_reports enable row level security;
revoke all on public.qamar_video_reports from public, anon, authenticated;
grant select, insert, update, delete on public.qamar_video_reports to service_role;

create or replace function public.submit_qamar_video_report(
  p_video_id uuid,
  p_profile_id uuid,
  p_reason text,
  p_details text default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_report_id uuid;
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if p_reason not in (
    'inappropriate_for_age', 'violence_or_harm', 'bullying_or_harassment',
    'personal_information', 'dangerous_behavior', 'copyright', 'other'
  ) then
    raise exception using errcode = '22023', message = 'invalid_report_reason';
  end if;
  if char_length(coalesce(v_details, '')) > 500 then
    raise exception using errcode = '22023', message = 'report_details_too_long';
  end if;
  if not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if not exists (
    select 1 from public.video_submissions vs
    where vs.id = p_video_id and vs.status = 'approved'
  ) then
    raise exception using errcode = 'P0002', message = 'video_not_reportable';
  end if;

  insert into public.qamar_video_reports(reporter_id, audience_profile_id, video_submission_id, reason, details)
  values ((select auth.uid()), p_profile_id, p_video_id, p_reason, v_details)
  on conflict (reporter_id, video_submission_id)
    where status in ('pending_review', 'under_review')
  do nothing
  returning id into v_report_id;

  if v_report_id is null then
    select r.id into v_report_id
    from public.qamar_video_reports r
    where r.reporter_id = (select auth.uid())
      and r.video_submission_id = p_video_id
      and r.status in ('pending_review', 'under_review')
    order by r.created_at desc
    limit 1;
  end if;
  return v_report_id;
end;
$$;
revoke all on function public.submit_qamar_video_report(uuid, uuid, text, text) from public, anon;
grant execute on function public.submit_qamar_video_report(uuid, uuid, text, text) to authenticated;

create or replace function public.get_qamar_admin_video_reports(
  p_status text default 'pending_review',
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  report_id uuid,
  video_id uuid,
  video_title text,
  uploader_name text,
  reporter_name text,
  reason text,
  details text,
  report_status text,
  report_created_at timestamptz,
  review_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then
    raise exception using errcode = '22023', message = 'invalid_pagination';
  end if;
  if coalesce(p_status, 'pending_review') not in ('all', 'pending_review', 'under_review', 'resolved', 'dismissed') then
    raise exception using errcode = '22023', message = 'invalid_report_status';
  end if;

  return query
  select r.id, r.video_submission_id,
    coalesce(nullif(btrim(vs.title), ''), 'فيديو محذوف'),
    coalesce(nullif(btrim(uploader.display_name), ''), 'حساب غير معروف'),
    coalesce(nullif(btrim(reporter.display_name), ''), 'حساب غير معروف'),
    r.reason, r.details, r.status, r.created_at, r.review_note
  from public.qamar_video_reports r
  left join public.video_submissions vs on vs.id = r.video_submission_id
  left join public.profiles uploader on uploader.id = vs.submitted_by
  left join public.profiles reporter on reporter.id = r.reporter_id
  where p_status = 'all' or r.status = p_status
  order by case r.status when 'pending_review' then 0 when 'under_review' then 1 else 2 end,
    r.created_at desc
  limit p_limit offset p_offset;
end;
$$;
revoke all on function public.get_qamar_admin_video_reports(text, integer, integer) from public, anon;
grant execute on function public.get_qamar_admin_video_reports(text, integer, integer) to authenticated;

create or replace function public.admin_review_qamar_video_report(
  p_report_id uuid,
  p_status text,
  p_note text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_status not in ('under_review', 'resolved', 'dismissed') then
    raise exception using errcode = '22023', message = 'invalid_report_status';
  end if;
  if char_length(coalesce(v_note, '')) > 500 then
    raise exception using errcode = '22023', message = 'review_note_too_long';
  end if;
  update public.qamar_video_reports
  set status = p_status, review_note = v_note, reviewed_by = (select auth.uid()), updated_at = now()
  where id = p_report_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'report_not_found';
  end if;
end;
$$;
revoke all on function public.admin_review_qamar_video_report(uuid, text, text) from public, anon;
grant execute on function public.admin_review_qamar_video_report(uuid, text, text) to authenticated;
