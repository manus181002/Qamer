-- Qamar: teacher self-service helpers
-- 1) A teacher can read their own avatar before verification.
-- 2) Teachers can list live requests addressed to them (the student RPC requires
--    ownership of a child profile, so it cannot be reused by the teacher).

create or replace function private.qamar_creator_avatar_read_allowed(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    exists (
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
    )
    or exists (
      select 1
      from public.qamar_teacher_profiles tp
      where tp.avatar_path = p_path
        and (tp.is_verified or tp.user_id = (select auth.uid()))
    )
  );
$$;
revoke all on function private.qamar_creator_avatar_read_allowed(text) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.qamar_creator_avatar_read_allowed(text) to authenticated;

create or replace function public.get_qamar_teacher_live_sessions()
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
  parent_consent_at timestamptz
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
  select
    s.id,
    s.teacher_id,
    coalesce(nullif(btrim(tp.display_name), ''), 'مدرس قمر'),
    tp.avatar_path,
    s.student_profile_id,
    coalesce(nullif(btrim(ap.display_name), ''), 'طالب قمر'),
    ap.age_band,
    s.subject,
    s.status,
    s.room_code,
    s.requested_at,
    s.accepted_at,
    s.parent_consent_at
  from public.qamar_live_sessions s
  join public.qamar_teacher_profiles tp on tp.user_id = s.teacher_id
  join public.audience_profiles ap on ap.id = s.student_profile_id
  where s.teacher_id = (select auth.uid())
  order by
    case s.status
      when 'requested' then 0
      when 'accepted' then 1
      when 'live' then 2
      else 3
    end,
    s.requested_at desc
  limit 100;
end;
$$;
revoke all on function public.get_qamar_teacher_live_sessions() from public, anon;
grant execute on function public.get_qamar_teacher_live_sessions() to authenticated;
