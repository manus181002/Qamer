-- Fix: the OUT parameter room_code conflicted with the inserted column in
-- request_qamar_live_session. Use prefixed OUT names to keep PL/pgSQL unambiguous.

drop function if exists public.request_qamar_live_session(uuid, uuid, text, text);

create function public.request_qamar_live_session(
  p_teacher_id uuid,
  p_student_profile_id uuid,
  p_subject text,
  p_parent_pin text
)
returns table (out_session_id uuid, out_room_code text, out_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_teacher_verified boolean;
  v_session_id uuid;
  v_room text;
  v_hash text;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_student_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  select tp.is_verified into v_teacher_verified
  from public.qamar_teacher_profiles tp
  where tp.user_id = p_teacher_id;
  if not coalesce(v_teacher_verified, false) then
    raise exception using errcode = '42501', message = 'teacher_not_verified';
  end if;
  select pc.parent_pin_hash into v_hash
  from public.qamar_parental_controls pc
  where pc.audience_profile_id = p_student_profile_id;
  if v_hash is null then
    raise exception using errcode = 'P0001', message = 'parent_pin_not_set';
  end if;
  if v_hash <> extensions.crypt(coalesce(p_parent_pin, ''), v_hash) then
    raise exception using errcode = '42501', message = 'parent_pin_invalid';
  end if;
  insert into public.qamar_live_sessions (teacher_id, student_profile_id, subject, parent_consent_at)
  values (p_teacher_id, p_student_profile_id, nullif(btrim(coalesce(p_subject, '')), ''), now())
  returning id, room_code into v_session_id, v_room;
  return query select v_session_id, v_room, 'requested'::text;
end;
$$;
revoke all on function public.request_qamar_live_session(uuid, uuid, text, text) from public, anon;
grant execute on function public.request_qamar_live_session(uuid, uuid, text, text) to authenticated;
