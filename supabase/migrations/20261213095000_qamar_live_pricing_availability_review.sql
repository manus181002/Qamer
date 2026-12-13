-- Qamar live lesson pricing review, teacher availability and protected scheduling.

alter table public.qamar_teacher_profiles
  add column if not exists live_pricing_status text not null default 'approved',
  add column if not exists live_pricing_reviewed_by uuid references auth.users(id),
  add column if not exists live_pricing_reviewed_at timestamptz,
  add column if not exists live_pricing_rejection_reason text;

alter table public.qamar_teacher_profiles
  drop constraint if exists qamar_teacher_live_pricing_status_check;
alter table public.qamar_teacher_profiles
  add constraint qamar_teacher_live_pricing_status_check
  check (live_pricing_status in ('pending_review','approved','rejected','suspended'));

create table if not exists public.qamar_teacher_availability (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time not null,
  timezone text not null default 'Asia/Riyadh',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (teacher_id, weekday, starts_at, ends_at)
);
create index if not exists qamar_teacher_availability_lookup_idx
  on public.qamar_teacher_availability(teacher_id, weekday, starts_at)
  where is_active;

alter table public.qamar_teacher_availability enable row level security;
revoke all on public.qamar_teacher_availability from public, anon, authenticated;
grant select on public.qamar_teacher_availability to authenticated;
create policy "read active teacher availability" on public.qamar_teacher_availability
  for select to authenticated using (is_active or teacher_id = auth.uid() or public.is_qamar_admin());
create policy "teachers manage own availability" on public.qamar_teacher_availability
  for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());

create or replace function public.submit_qamar_live_pricing(
  p_price_sar numeric, p_duration_minutes integer
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using errcode='42501', message='not_authenticated'; end if;
  if p_price_sar is null or p_price_sar < 0 or p_price_sar > 2000 then raise exception using errcode='22023', message='invalid_price'; end if;
  if p_duration_minutes not in (15,30,45,60,90,120) then raise exception using errcode='22023', message='invalid_duration'; end if;
  update public.qamar_teacher_profiles set live_price_sar=round(p_price_sar,2), live_duration_minutes=p_duration_minutes, live_pricing_status='pending_review', live_pricing_reviewed_by=null, live_pricing_reviewed_at=null, live_pricing_rejection_reason=null, updated_at=now() where user_id=auth.uid();
  if not found then raise exception using errcode='P0002', message='teacher_not_found'; end if;
end; $$;
revoke all on function public.submit_qamar_live_pricing(numeric,integer) from public, anon;
grant execute on function public.submit_qamar_live_pricing(numeric,integer) to authenticated;

create or replace function public.review_qamar_live_pricing(
  p_teacher_id uuid, p_approve boolean, p_reason text default null
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='not_admin'; end if;
  update public.qamar_teacher_profiles set live_pricing_status=case when p_approve then 'approved' else 'rejected' end, live_pricing_reviewed_by=auth.uid(), live_pricing_reviewed_at=now(), live_pricing_rejection_reason=case when p_approve then null else nullif(btrim(p_reason),'') end, updated_at=now() where user_id=p_teacher_id and live_pricing_status='pending_review';
  if not found then raise exception using errcode='P0002', message='pricing_review_not_found'; end if;
end; $$;
revoke all on function public.review_qamar_live_pricing(uuid,boolean,text) from public, anon;
grant execute on function public.review_qamar_live_pricing(uuid,boolean,text) to authenticated;

create or replace function public.add_qamar_teacher_availability(
  p_weekday smallint, p_starts_at time, p_ends_at time, p_timezone text default 'Asia/Riyadh'
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_teacher uuid;
begin
  v_teacher := auth.uid();
  if v_teacher is null then raise exception using errcode='42501', message='not_authenticated'; end if;
  if p_weekday not between 0 and 6 or p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then raise exception using errcode='22023', message='invalid_availability'; end if;
  if not exists(select 1 from public.qamar_teacher_profiles where user_id=v_teacher) then raise exception using errcode='42501', message='not_a_teacher'; end if;
  if exists(select 1 from public.qamar_teacher_availability a where a.teacher_id=v_teacher and a.weekday=p_weekday and a.is_active and p_starts_at < a.ends_at and p_ends_at > a.starts_at) then raise exception using errcode='23P01', message='availability_overlaps'; end if;
  insert into public.qamar_teacher_availability(teacher_id,weekday,starts_at,ends_at,timezone) values(v_teacher,p_weekday,p_starts_at,p_ends_at,coalesce(nullif(p_timezone,''),'Asia/Riyadh')) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.add_qamar_teacher_availability(smallint,time,time,text) from public, anon;
grant execute on function public.add_qamar_teacher_availability(smallint,time,time,text) to authenticated;

create or replace function public.remove_qamar_teacher_availability(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.qamar_teacher_availability where id=p_id and teacher_id=auth.uid();
  if not found then raise exception using errcode='P0002', message='availability_not_found'; end if;
end; $$;
revoke all on function public.remove_qamar_teacher_availability(uuid) from public, anon;
grant execute on function public.remove_qamar_teacher_availability(uuid) to authenticated;

create or replace function public.get_qamar_teacher_availability(p_teacher_id uuid)
returns table(id uuid, weekday smallint, starts_at time, ends_at time, timezone text, is_active boolean)
language sql stable security definer set search_path = '' as $$
  select id,weekday,starts_at,ends_at,timezone,is_active from public.qamar_teacher_availability where teacher_id=p_teacher_id and (is_active or teacher_id=auth.uid() or public.is_qamar_admin()) order by weekday,starts_at;
$$;
revoke all on function public.get_qamar_teacher_availability(uuid) from public, anon;
grant execute on function public.get_qamar_teacher_availability(uuid) to authenticated;

-- New booking path: DB verifies parent consent, approved pricing, availability and overlap.
create or replace function public.request_qamar_scheduled_live_session(
  p_teacher_id uuid, p_student_profile_id uuid, p_subject text, p_parent_pin text,
  p_scheduled_at timestamptz, p_duration_minutes integer
)
returns table(session_id uuid, room_code text, status text, price_sar numeric)
language plpgsql volatile security definer set search_path = '' as $$
declare v_owner uuid; v_hash text; v_price numeric; v_status text; v_session_id uuid; v_room text; v_end timestamptz; v_local time; v_weekday integer;
begin
  if auth.uid() is null then raise exception using errcode='42501', message='not_authenticated'; end if;
  if p_scheduled_at is null or p_scheduled_at <= now() then raise exception using errcode='22023', message='invalid_schedule'; end if;
  select ap.owner_id into v_owner from public.audience_profiles ap where ap.id=p_student_profile_id and ap.profile_type='child';
  if v_owner is null or v_owner <> auth.uid() then raise exception using errcode='42501', message='audience_profile_not_owned'; end if;
  select tp.live_price_sar,tp.live_pricing_status into v_price,v_status from public.qamar_teacher_profiles tp where tp.user_id=p_teacher_id and tp.is_verified=true and tp.is_available=true;
  if v_status is null then raise exception using errcode='42501', message='teacher_not_available'; end if;
  if v_status <> 'approved' then raise exception using errcode='P0001', message='teacher_pricing_not_approved'; end if;
  if p_duration_minutes <> (select live_duration_minutes from public.qamar_teacher_profiles where user_id=p_teacher_id) then raise exception using errcode='22023', message='duration_not_allowed'; end if;
  v_end := p_scheduled_at + make_interval(mins => p_duration_minutes);
  v_local := (p_scheduled_at at time zone 'Asia/Riyadh')::time;
  v_weekday := extract(isodow from (p_scheduled_at at time zone 'Asia/Riyadh'))::integer % 7;
  if not exists(select 1 from public.qamar_teacher_availability a where a.teacher_id=p_teacher_id and a.is_active and a.weekday=v_weekday and v_local >= a.starts_at and (v_end at time zone 'Asia/Riyadh')::time <= a.ends_at) then raise exception using errcode='P0001', message='outside_teacher_availability'; end if;
  if exists(select 1 from public.qamar_live_sessions s where s.teacher_id=p_teacher_id and s.status in ('requested','accepted','live') and s.scheduled_at < v_end and (s.scheduled_at + make_interval(mins => s.duration_minutes)) > p_scheduled_at) then raise exception using errcode='23P01', message='lesson_slot_taken'; end if;
  select parent_pin_hash into v_hash from public.qamar_parental_controls where audience_profile_id=p_student_profile_id;
  if v_hash is null then raise exception using errcode='P0001', message='parent_pin_not_set'; end if;
  if v_hash <> extensions.crypt(coalesce(p_parent_pin,''),v_hash) then raise exception using errcode='42501', message='parent_pin_invalid'; end if;
  insert into public.qamar_live_sessions(teacher_id,student_profile_id,subject,status,parent_consent_at,scheduled_at,duration_minutes,price_sar,payment_status) values(p_teacher_id,p_student_profile_id,nullif(btrim(coalesce(p_subject,'')),''),'requested',now(),p_scheduled_at,p_duration_minutes,v_price,case when v_price > 0 then 'pending' else 'not_required' end) returning id,room_code into v_session_id,v_room;
  return query select v_session_id,v_room,'requested'::text,v_price;
end; $$;
revoke all on function public.request_qamar_scheduled_live_session(uuid,uuid,text,text,timestamptz,integer) from public, anon;
grant execute on function public.request_qamar_scheduled_live_session(uuid,uuid,text,text,timestamptz,integer) to authenticated;
