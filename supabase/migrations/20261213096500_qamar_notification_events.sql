create or replace function public.qamar_notify_course_review()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='pending_review' then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) select user_id,'moderation','حصة مسجلة جديدة','هناك حصة تعليمية جديدة بانتظار مراجعة الإدارة.' from public.qamar_admins;
  elsif tg_op='UPDATE' and new.status in ('approved','rejected','suspended') and old.status is distinct from new.status then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) values(new.teacher_id,'moderation',case when new.status='approved' then 'تم اعتماد الحصة' when new.status='rejected' then 'تم رفض الحصة' else 'تم إيقاف الحصة' end,coalesce(new.rejection_reason,'تم تحديث حالة الحصة من الإدارة.'));
  end if;
  return new;
end; $$;

create or replace function public.qamar_notify_live_session()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_parent uuid;
begin
  if tg_op='INSERT' then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body,data) values(new.teacher_id,'lesson','طلب جلسة مباشرة جديد','هناك طلب جلسة مباشر جديد بموعد محدد بانتظار ردك.','{"session_id": "'||new.id||'"}'::jsonb);
    select owner_id into v_parent from public.audience_profiles where id=new.student_profile_id;
    if v_parent is not null then insert into public.qamar_notifications(recipient_user_id,notification_type,title,body,data) values(v_parent,'lesson','تم إرسال طلب الجلسة','تم إرسال طلب الجلسة للمدرس وستصلك حالته داخل التطبيق.','{"session_id": "'||new.id||'"}'::jsonb); end if;
  elsif tg_op='UPDATE' and new.status is distinct from old.status then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body,data) values(new.teacher_id,'lesson','تحديث حالة الجلسة','تم تحديث حالة جلسة مباشرة داخل حسابك.','{"session_id": "'||new.id||'"}'::jsonb);
    select owner_id into v_parent from public.audience_profiles where id=new.student_profile_id;
    if v_parent is not null then insert into public.qamar_notifications(recipient_user_id,notification_type,title,body,data) values(v_parent,'lesson','تحديث حالة الجلسة','تم تحديث حالة الجلسة المباشرة داخل حسابك.','{"session_id": "'||new.id||'"}'::jsonb); end if;
  end if;
  return new;
end; $$;
revoke all on function public.qamar_notify_live_session() from public, anon, authenticated;
drop trigger if exists qamar_notify_live_session_trigger on public.qamar_live_sessions;
create trigger qamar_notify_live_session_trigger after insert or update of status on public.qamar_live_sessions for each row execute function public.qamar_notify_live_session();

create or replace function public.qamar_notify_topup()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' and new.status='pending' then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) select user_id,'wallet','طلب شحن جديد','هناك طلب شحن رصيد بالريال السعودي بانتظار المراجعة.' from public.qamar_admins;
  elsif tg_op='UPDATE' and new.status is distinct from old.status then
    insert into public.qamar_notifications(recipient_user_id,notification_type,title,body) values(new.owner_id,'wallet',case when new.status='approved' then 'تمت الموافقة على الشحن' when new.status='rejected' then 'تم رفض طلب الشحن' else 'تحديث طلب الشحن' end,case when new.status='approved' then 'تمت إضافة الرصيد إلى محفظتك.' when new.status='rejected' then 'راجع ملاحظة الإدارة داخل لوحة ولي الأمر.' else 'تم تحديث حالة طلب الشحن.' end);
  end if;
  return new;
end; $$;
revoke all on function public.qamar_notify_topup() from public, anon, authenticated;
drop trigger if exists qamar_notify_topup_trigger on public.qamar_wallet_topup_requests;
create trigger qamar_notify_topup_trigger after insert or update of status on public.qamar_wallet_topup_requests for each row execute function public.qamar_notify_topup();
