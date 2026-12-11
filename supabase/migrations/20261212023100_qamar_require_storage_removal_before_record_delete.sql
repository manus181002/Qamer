-- Require the private object to be removed through the authenticated Storage API
-- before the admin RPC permanently deletes its database record.
create or replace function public.admin_delete_suspended_qamar_video(
  p_video_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_storage_path text;
begin
  if (select auth.uid()) is null or not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'admin_required';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 4 then
    raise exception using errcode = '22023', message = 'deletion_reason_required';
  end if;

  select status, storage_path into v_status, v_storage_path
  from public.video_submissions
  where id = p_video_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'video_not_found';
  end if;
  if v_status <> 'suspended' then
    raise exception using errcode = '22023', message = 'video_must_be_suspended_first';
  end if;
  if exists (
    select 1 from storage.objects
    where bucket_id = 'qamar-videos' and name = v_storage_path
  ) then
    raise exception using errcode = '22023', message = 'video_file_must_be_deleted_first';
  end if;

  insert into public.qamar_video_admin_events (video_submission_id, admin_id, action, reason)
  values (p_video_id, (select auth.uid()), 'deleted', left(btrim(p_reason), 1000));
  delete from public.video_submissions where id = p_video_id;
end;
$$;
revoke all on function public.admin_delete_suspended_qamar_video(uuid, text) from public, anon;
grant execute on function public.admin_delete_suspended_qamar_video(uuid, text) to authenticated;
