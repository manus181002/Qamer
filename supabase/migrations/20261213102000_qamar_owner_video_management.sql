-- Owner-only video management. Editing an approved video sends it back to moderation.
create or replace function public.update_qamar_own_video_metadata(
  p_video_id uuid,
  p_title text,
  p_description text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 120
     or char_length(coalesce(p_description, '')) > 1000 then
    raise exception using errcode = '22023', message = 'invalid_video_metadata';
  end if;

  update public.video_submissions
  set title = btrim(p_title),
      description = coalesce(p_description, ''),
      status = 'pending_review',
      reviewed_at = null,
      reviewed_by = null,
      approved_at = null,
      rejection_note = null,
      submitted_at = now()
  where id = p_video_id and submitted_by = (select auth.uid());
  if not found then
    raise exception using errcode = 'P0002', message = 'video_not_found_or_not_owned';
  end if;
end;
$$;
revoke all on function public.update_qamar_own_video_metadata(uuid, text, text) from public, anon;
grant execute on function public.update_qamar_own_video_metadata(uuid, text, text) to authenticated;

create or replace function public.delete_qamar_own_video(p_video_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_path text;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  select storage_path into v_path
  from public.video_submissions
  where id = p_video_id and submitted_by = (select auth.uid())
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'video_not_found_or_not_owned';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'qamar-videos' and name = v_path) then
    raise exception using errcode = '22023', message = 'video_file_must_be_deleted_first';
  end if;
  delete from public.video_submissions where id = p_video_id and submitted_by = (select auth.uid());
end;
$$;
revoke all on function public.delete_qamar_own_video(uuid) from public, anon;
grant execute on function public.delete_qamar_own_video(uuid) to authenticated;

drop policy if exists "submitters can delete their own video objects" on storage.objects;
create policy "submitters can delete their own video objects"
on storage.objects for delete to authenticated
using (
  bucket_id = 'qamar-videos'
  and exists (
    select 1 from public.video_submissions vs
    where vs.storage_path = name and vs.submitted_by = (select auth.uid())
  )
);
