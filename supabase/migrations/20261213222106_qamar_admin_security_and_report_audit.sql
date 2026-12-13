-- Qamar hardening: course ownership, server-enforced watch time, and durable report review audit.
-- This is intentionally additive and does not alter wallet balances or user accounts.

-- ---------------------------------------------------------------------------
-- Course ownership: teachers may submit new drafts for review, but cannot approve,
-- suspend, edit, or delete courses through direct table access.
-- ---------------------------------------------------------------------------
drop policy if exists "teachers manage own courses" on public.qamar_teacher_courses;
drop policy if exists "teachers insert own courses for review" on public.qamar_teacher_courses;
create policy "teachers insert own courses for review"
  on public.qamar_teacher_courses
  for insert to authenticated
  with check (
    teacher_id = (select auth.uid())
    and status in ('draft', 'pending_review')
    and not public.qamar_current_account_is_suspended()
  );

revoke all on public.qamar_teacher_courses from anon, authenticated;
grant select on public.qamar_teacher_courses to authenticated;
grant insert (teacher_id, title, description, school_grade, subject, price_sar,
              storage_path, thumbnail_path, duration_minutes, status)
  on public.qamar_teacher_courses to authenticated;

-- The old RPC wrote live prices directly, bypassing the replacement review flow.
-- No frontend references this RPC; all client execution paths are revoked.
revoke all on function public.update_qamar_teacher_pricing(numeric, integer, text[])
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Watch-time enforcement: serialize by audience profile, cap each heartbeat by
-- elapsed server time and remaining daily allowance, and deny suspended accounts.
-- ---------------------------------------------------------------------------
create or replace function public.start_qamar_watch_session(p_profile_id uuid)
returns table (
  session_id uuid,
  allowed boolean,
  remaining_seconds integer,
  daily_limit_minutes integer,
  bonus_minutes integer,
  seconds_watched integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_status record;
  v_session uuid;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if public.qamar_current_account_is_suspended() then
    raise exception using errcode = '42501', message = 'account_suspended';
  end if;

  -- This profile row is the serialization lock shared by all its sessions.
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id
  for update;
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  update public.qamar_watch_sessions ws
  set ended_at = clock_timestamp()
  where ws.audience_profile_id = p_profile_id
    and ws.ended_at is null
    and ws.last_seen_at < clock_timestamp() - interval '2 hours';

  select * into v_status from private.qamar_watch_status(p_profile_id);
  if v_status.remaining_seconds is not null and v_status.remaining_seconds <= 0 then
    return query
      select null::uuid, false, 0, v_status.daily_limit_minutes,
             v_status.bonus_minutes, v_status.seconds_watched;
    return;
  end if;

  insert into public.qamar_watch_sessions (audience_profile_id)
  values (p_profile_id)
  returning id into v_session;

  return query
    select v_session, true, v_status.remaining_seconds, v_status.daily_limit_minutes,
           v_status.bonus_minutes, v_status.seconds_watched;
end;
$$;

create or replace function public.heartbeat_qamar_watch_session(
  p_session_id uuid,
  p_seconds integer
)
returns table (
  remaining_seconds integer,
  daily_limit_minutes integer,
  seconds_watched integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile uuid;
  v_owner uuid;
  v_last_seen timestamptz;
  v_ended_at timestamptz;
  v_delta integer := 0;
  v_status record;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if public.qamar_current_account_is_suspended() then
    raise exception using errcode = '42501', message = 'account_suspended';
  end if;

  select ws.audience_profile_id into v_profile
  from public.qamar_watch_sessions ws
  where ws.id = p_session_id;
  if v_profile is null then
    raise exception using errcode = '42501', message = 'watch_session_not_owned';
  end if;

  -- Lock order is profile then session, matching start_qamar_watch_session.
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = v_profile
  for update;
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'watch_session_not_owned';
  end if;

  select ws.last_seen_at, ws.ended_at
    into v_last_seen, v_ended_at
  from public.qamar_watch_sessions ws
  where ws.id = p_session_id and ws.audience_profile_id = v_profile
  for update;
  if not found or v_ended_at is not null then
    raise exception using errcode = '42501', message = 'watch_session_ended';
  end if;

  if v_last_seen < clock_timestamp() - interval '2 hours' then
    update public.qamar_watch_sessions
    set ended_at = clock_timestamp()
    where id = p_session_id and ended_at is null;
    select * into v_status from private.qamar_watch_status(v_profile);
    return query
      select v_status.remaining_seconds, v_status.daily_limit_minutes, v_status.seconds_watched;
    return;
  end if;

  select * into v_status from private.qamar_watch_status(v_profile);
  v_delta := least(
    30,
    greatest(coalesce(p_seconds, 0), 0),
    greatest(floor(extract(epoch from (clock_timestamp() - v_last_seen)))::integer, 0)
  );
  if v_status.remaining_seconds is not null then
    v_delta := least(v_delta, greatest(v_status.remaining_seconds, 0));
  end if;

  update public.qamar_watch_sessions ws
  set seconds_watched = least(ws.seconds_watched + v_delta, 86400),
      last_seen_at = clock_timestamp()
  where ws.id = p_session_id and ws.ended_at is null;

  select * into v_status from private.qamar_watch_status(v_profile);
  return query
    select v_status.remaining_seconds, v_status.daily_limit_minutes, v_status.seconds_watched;
end;
$$;

revoke all on function public.start_qamar_watch_session(uuid) from public, anon;
revoke all on function public.heartbeat_qamar_watch_session(uuid, integer) from public, anon;
grant execute on function public.start_qamar_watch_session(uuid) to authenticated;
grant execute on function public.heartbeat_qamar_watch_session(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Durable video reports: retain report snapshots when media/account rows are
-- deleted, and append an immutable transition record for every admin decision.
-- ---------------------------------------------------------------------------
alter table public.qamar_video_reports
  add column if not exists video_title_snapshot text,
  add column if not exists video_uploader_name_snapshot text;

update public.qamar_video_reports r
set video_title_snapshot = coalesce(nullif(btrim(vs.title), ''), 'فيديو لم يعد متاحاً'),
    video_uploader_name_snapshot = coalesce(nullif(btrim(p.display_name), ''), 'حساب غير معروف')
from public.video_submissions vs
left join public.profiles p on p.id = vs.submitted_by
where r.video_submission_id = vs.id
  and (r.video_title_snapshot is null or r.video_uploader_name_snapshot is null);

update public.qamar_video_reports
set video_title_snapshot = coalesce(video_title_snapshot, 'فيديو لم يعد متاحاً'),
    video_uploader_name_snapshot = coalesce(video_uploader_name_snapshot, 'حساب غير معروف')
where video_title_snapshot is null or video_uploader_name_snapshot is null;

alter table public.qamar_video_reports
  alter column video_submission_id drop not null,
  alter column video_title_snapshot set default 'فيديو لم يعد متاحاً',
  alter column video_title_snapshot set not null,
  alter column video_uploader_name_snapshot set default 'حساب غير معروف',
  alter column video_uploader_name_snapshot set not null;

alter table public.qamar_video_reports
  drop constraint if exists qamar_video_reports_video_submission_id_fkey;
alter table public.qamar_video_reports
  add constraint qamar_video_reports_video_submission_id_fkey
  foreign key (video_submission_id) references public.video_submissions(id) on delete set null;

create table if not exists public.qamar_video_report_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid,
  video_submission_id uuid,
  video_title_snapshot text not null,
  report_reason text not null,
  report_details text,
  report_created_at timestamptz not null,
  actor_id uuid references auth.users(id) on delete set null,
  from_status text not null,
  to_status text not null,
  review_note text,
  content_action text not null default 'none' check (content_action in ('none', 'suspend_video')),
  created_at timestamptz not null default now()
);
create index if not exists qamar_video_report_events_report_created_idx
  on public.qamar_video_report_events(report_id, created_at desc);
alter table public.qamar_video_report_events enable row level security;
revoke all on public.qamar_video_report_events from public, anon, authenticated, service_role;

create or replace function private.prevent_qamar_video_report_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '42501', message = 'report_audit_is_append_only';
end;
$$;
revoke all on function private.prevent_qamar_video_report_event_mutation() from public, anon, authenticated;
drop trigger if exists qamar_video_report_events_append_only on public.qamar_video_report_events;
create trigger qamar_video_report_events_append_only
  before update or delete on public.qamar_video_report_events
  for each row execute function private.prevent_qamar_video_report_event_mutation();

-- Snapshot report/video labels on submission. Report details are preserved even
-- when the original video or the reporting account is later removed.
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
  v_title text;
  v_uploader_name text;
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if public.qamar_current_account_is_suspended() then
    raise exception using errcode = '42501', message = 'account_suspended';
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

  select coalesce(nullif(btrim(vs.title), ''), 'فيديو لم يعد متاحاً'),
         coalesce(nullif(btrim(p.display_name), ''), 'حساب غير معروف')
    into v_title, v_uploader_name
  from public.video_submissions vs
  left join public.profiles p on p.id = vs.submitted_by
  where vs.id = p_video_id and vs.status = 'approved';
  if not found then
    raise exception using errcode = 'P0002', message = 'video_not_reportable';
  end if;

  insert into public.qamar_video_reports(
    reporter_id, audience_profile_id, video_submission_id, reason, details,
    video_title_snapshot, video_uploader_name_snapshot
  ) values (
    (select auth.uid()), p_profile_id, p_video_id, p_reason, v_details,
    v_title, v_uploader_name
  )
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

-- Admin queue now surfaces durable snapshots and a bounded history per report.
drop function if exists public.get_qamar_admin_video_reports(text, integer, integer);
create function public.get_qamar_admin_video_reports(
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
  review_note text,
  review_history jsonb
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
    coalesce(nullif(btrim(vs.title), ''), r.video_title_snapshot),
    coalesce(nullif(btrim(uploader.display_name), ''), r.video_uploader_name_snapshot),
    coalesce(nullif(btrim(reporter.display_name), ''), 'حساب غير معروف'),
    r.reason, r.details, r.status, r.created_at, r.review_note,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ev.id,
        'from_status', ev.from_status,
        'to_status', ev.to_status,
        'note', ev.review_note,
        'content_action', ev.content_action,
        'actor_name', coalesce(nullif(btrim(actor.display_name), ''), 'حساب إداري غير متاح'),
        'created_at', ev.created_at
      ) order by ev.created_at desc)
      from (
        select e.id, e.actor_id, e.from_status, e.to_status, e.review_note, e.content_action, e.created_at
        from public.qamar_video_report_events e
        where e.report_id = r.id
        order by e.created_at desc
        limit 20
      ) ev
      left join public.profiles actor on actor.id = ev.actor_id
    ), '[]'::jsonb)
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

-- Closed decisions require a useful note, transitions are one-way, and hiding a
-- video is an explicit action within the same transaction as the report decision.
drop function if exists public.admin_review_qamar_video_report(uuid, text, text);
create function public.admin_review_qamar_video_report(
  p_report_id uuid,
  p_status text,
  p_note text default null,
  p_content_action text default 'none'
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_old_status text;
  v_video_id uuid;
  v_title text;
  v_reason text;
  v_details text;
  v_created_at timestamptz;
begin
  if (select auth.uid()) is null or not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if p_status not in ('under_review', 'resolved', 'dismissed') then
    raise exception using errcode = '22023', message = 'invalid_report_status';
  end if;
  if coalesce(p_content_action, 'none') not in ('none', 'suspend_video') then
    raise exception using errcode = '22023', message = 'invalid_content_action';
  end if;
  if char_length(coalesce(v_note, '')) > 500 then
    raise exception using errcode = '22023', message = 'review_note_too_long';
  end if;
  if p_status in ('resolved', 'dismissed') and char_length(coalesce(v_note, '')) < 4 then
    raise exception using errcode = '22023', message = 'review_note_required';
  end if;
  if p_content_action = 'suspend_video' and (p_status <> 'resolved' or char_length(coalesce(v_note, '')) < 4) then
    raise exception using errcode = '22023', message = 'content_action_requires_resolved_note';
  end if;

  select r.status, r.video_submission_id, r.video_title_snapshot, r.reason, r.details, r.created_at
    into v_old_status, v_video_id, v_title, v_reason, v_details, v_created_at
  from public.qamar_video_reports r
  where r.id = p_report_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'report_not_found';
  end if;
  if (v_old_status = 'pending_review' and p_status not in ('under_review', 'resolved', 'dismissed'))
     or (v_old_status = 'under_review' and p_status not in ('resolved', 'dismissed'))
     or v_old_status not in ('pending_review', 'under_review') then
    raise exception using errcode = '22023', message = 'invalid_report_transition';
  end if;
  if p_content_action = 'suspend_video' and v_video_id is null then
    raise exception using errcode = '22023', message = 'reported_video_no_longer_available';
  end if;

  if p_content_action = 'suspend_video' then
    perform public.admin_suspend_qamar_video(v_video_id, v_note);
  end if;

  update public.qamar_video_reports
  set status = p_status,
      review_note = v_note,
      reviewed_by = (select auth.uid()),
      updated_at = clock_timestamp()
  where id = p_report_id;

  insert into public.qamar_video_report_events(
    report_id, video_submission_id, video_title_snapshot, report_reason,
    report_details, report_created_at, actor_id, from_status, to_status,
    review_note, content_action
  ) values (
    p_report_id, v_video_id, v_title, v_reason, v_details, v_created_at,
    (select auth.uid()), v_old_status, p_status, v_note, coalesce(p_content_action, 'none')
  );
end;
$$;
revoke all on function public.admin_review_qamar_video_report(uuid, text, text, text) from public, anon;
grant execute on function public.admin_review_qamar_video_report(uuid, text, text, text) to authenticated;

-- Migration-time assertions: fail closed if the course write policy or legacy
-- price RPC grants drift from the intended least-privilege configuration.
do $$
begin
  if has_function_privilege('authenticated',
       'public.update_qamar_teacher_pricing(numeric,integer,text[])', 'EXECUTE') then
    raise exception 'legacy teacher pricing RPC remains executable by authenticated';
  end if;
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'qamar_teacher_courses'
      and policyname = 'teachers manage own courses'
  ) then
    raise exception 'broad teacher course policy still exists';
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'qamar_teacher_courses'
      and policyname = 'teachers insert own courses for review' and cmd = 'INSERT'
  ) then
    raise exception 'restricted teacher course insert policy missing';
  end if;
end;
$$;
