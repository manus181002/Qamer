-- Qamar: admin review for teacher applications

drop policy if exists "admins can read teacher applications" on public.qamar_teacher_profiles;
create policy "admins can read teacher applications"
on public.qamar_teacher_profiles for select to authenticated
using (public.is_qamar_admin());

create or replace function public.review_qamar_teacher(p_user_id uuid, p_approve boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_qamar_admin() then
    raise exception using errcode = '42501', message = 'not_admin';
  end if;
  update public.qamar_teacher_profiles
  set is_verified = p_approve,
      is_available = case when p_approve then is_available else false end,
      updated_at = now()
  where user_id = p_user_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'teacher_not_found';
  end if;
end;
$$;
revoke all on function public.review_qamar_teacher(uuid, boolean) from public, anon;
grant execute on function public.review_qamar_teacher(uuid, boolean) to authenticated;

create or replace function private.qamar_creator_avatar_read_allowed(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    public.is_qamar_admin()
    or exists (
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
