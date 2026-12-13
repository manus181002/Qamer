-- Qamar: secure in-app notifications for parents, children, teachers and admins.
create table if not exists public.qamar_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  profile_id uuid references public.audience_profiles(id) on delete cascade,
  notification_type text not null check (notification_type in ('system','moderation','lesson','wallet','safety','product')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 500),
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists qamar_notifications_recipient_idx on public.qamar_notifications(recipient_user_id, created_at desc);
create index if not exists qamar_notifications_unread_idx on public.qamar_notifications(recipient_user_id, created_at desc) where read_at is null;
alter table public.qamar_notifications enable row level security;
revoke all on public.qamar_notifications from anon, authenticated;
grant select, update on public.qamar_notifications to authenticated;
create policy "users read own notifications" on public.qamar_notifications for select to authenticated using (recipient_user_id = auth.uid());
create policy "users mark own notifications" on public.qamar_notifications for update to authenticated using (recipient_user_id = auth.uid()) with check (recipient_user_id = auth.uid());

create or replace function public.get_qamar_notifications(p_limit integer default 40)
returns table(id uuid, notification_type text, title text, body text, data jsonb, read_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select n.id,n.notification_type,n.title,n.body,n.data,n.read_at,n.created_at
  from public.qamar_notifications n where n.recipient_user_id = auth.uid()
  order by n.created_at desc limit least(greatest(coalesce(p_limit,40),1),80);
$$;
revoke all on function public.get_qamar_notifications(integer) from public, anon;
grant execute on function public.get_qamar_notifications(integer) to authenticated;

create or replace function public.mark_qamar_notification_read(p_notification_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.qamar_notifications set read_at=coalesce(read_at,now()) where id=p_notification_id and recipient_user_id=auth.uid();
$$;
revoke all on function public.mark_qamar_notification_read(uuid) from public, anon;
grant execute on function public.mark_qamar_notification_read(uuid) to authenticated;

create or replace function public.mark_all_qamar_notifications_read()
returns void language sql security definer set search_path = '' as $$
  update public.qamar_notifications set read_at=now() where recipient_user_id=auth.uid() and read_at is null;
$$;
revoke all on function public.mark_all_qamar_notifications_read() from public, anon;
grant execute on function public.mark_all_qamar_notifications_read() to authenticated;

create or replace function public.admin_broadcast_qamar_notification(p_audience text, p_title text, p_body text, p_type text default 'system')
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='not_admin'; end if;
  if p_audience not in ('all','teachers','parents') or p_type not in ('system','moderation','lesson','wallet','safety','product') then raise exception using errcode='22023', message='invalid_notification'; end if;
  if char_length(btrim(coalesce(p_title,''))) not between 1 and 120 or char_length(btrim(coalesce(p_body,''))) not between 1 and 500 then raise exception using errcode='22023', message='invalid_notification_text'; end if;
  insert into public.qamar_notifications(recipient_user_id,notification_type,title,body)
  select distinct u.id,p_type,btrim(p_title),btrim(p_body) from auth.users u
  where p_audience='all'
     or (p_audience='teachers' and exists(select 1 from public.qamar_teacher_profiles t where t.user_id=u.id))
     or (p_audience='parents' and exists(select 1 from public.audience_profiles ap where ap.owner_id=u.id and ap.profile_type='child'));
  get diagnostics v_count = row_count;
  return v_count;
end; $$;
revoke all on function public.admin_broadcast_qamar_notification(text,text,text,text) from public, anon;
grant execute on function public.admin_broadcast_qamar_notification(text,text,text,text) to authenticated;

create or replace function public.emit_qamar_notification(p_recipient uuid, p_type text, p_title text, p_body text, p_profile uuid default null, p_data jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_recipient is null or p_type not in ('system','moderation','lesson','wallet','safety','product') then return; end if;
  insert into public.qamar_notifications(recipient_user_id,profile_id,notification_type,title,body,data) values(p_recipient,p_profile,p_type,left(btrim(p_title),120),left(btrim(p_body),500),coalesce(p_data,'{}'::jsonb));
end; $$;
revoke all on function public.emit_qamar_notification(uuid,text,text,text,uuid,jsonb) from public, anon, authenticated;

create or replace function public.qamar_notify_teacher_pricing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.live_pricing_status is distinct from old.live_pricing_status then
    if new.live_pricing_status='pending_review' then
      insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) select user_id,'moderation','طلب سعر جديد','تم إرسال سعر الجلسة المباشرة للمراجعة الإدارية.' from public.qamar_admins;
    elsif new.live_pricing_status in ('approved','rejected','suspended') then
      insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) values(new.user_id,'moderation',case when new.live_pricing_status='approved' then 'تم اعتماد سعر الجلسة' when new.live_pricing_status='rejected' then 'يحتاج سعر الجلسة إلى تعديل' else 'تم إيقاف سعر الجلسة' end,case when new.live_pricing_status='approved' then 'أصبح السعر متاحاً للحجز.' else coalesce(new.live_pricing_rejection_reason,'راجع إعدادات التسعير وتواصل مع الإدارة.') end);
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.qamar_notify_teacher_pricing() from public, anon, authenticated;
drop trigger if exists qamar_notify_teacher_pricing_trigger on public.qamar_teacher_profiles;
create trigger qamar_notify_teacher_pricing_trigger after update of live_pricing_status on public.qamar_teacher_profiles for each row execute function public.qamar_notify_teacher_pricing();

create or replace function public.qamar_notify_course_review()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='pending_review' then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) select user_id,'moderation','حصة مسجلة جديدة','هناك حصة تعليمية جديدة بانتظار مراجعة الإدارة.' from public.qamar_admins;
  elsif new.status in ('approved','rejected','suspended') and (old.status is distinct from new.status) then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) values(new.teacher_id,'moderation',case when new.status='approved' then 'تم اعتماد الحصة' when new.status='rejected' then 'تم رفض الحصة' else 'تم إيقاف الحصة' end,coalesce(new.rejection_reason,'تم تحديث حالة الحصة من الإدارة.'));
  end if;
  return new;
end; $$;
revoke all on function public.qamar_notify_course_review() from public, anon, authenticated;
drop trigger if exists qamar_notify_course_review_trigger on public.qamar_teacher_courses;
create trigger qamar_notify_course_review_trigger after insert or update of status on public.qamar_teacher_courses for each row execute function public.qamar_notify_course_review();

do $$ begin alter publication supabase_realtime add table public.qamar_notifications; exception when duplicate_object then null; end $$;
