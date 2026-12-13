-- Qamar administration control center: aggregated metrics and privacy-safe account directory.
create or replace function public.get_qamar_admin_overview()
returns table (
  total_accounts bigint,
  total_children bigint,
  total_teachers bigint,
  pending_teachers bigint,
  total_videos bigint,
  pending_videos bigint,
  approved_videos bigint,
  pending_comments bigint,
  pending_courses bigint,
  open_sessions bigint,
  pending_topups bigint,
  wallet_balance_sar numeric,
  generated_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='admin_required'; end if;
  return query select
    (select count(*) from public.profiles),
    (select count(*) from public.audience_profiles where profile_type='child'),
    (select count(*) from public.qamar_teacher_profiles where is_verified),
    (select count(*) from public.qamar_teacher_profiles where not is_verified),
    (select count(*) from public.video_submissions),
    (select count(*) from public.video_submissions where status='pending_review'),
    (select count(*) from public.video_submissions where status='approved'),
    (select count(*) from public.video_comments where status='pending'),
    (select count(*) from public.qamar_teacher_courses where status='pending_review'),
    (select count(*) from public.qamar_live_sessions where status in ('requested','accepted','live')),
    (select count(*) from public.qamar_wallet_topup_requests where status='pending'),
    coalesce((select sum(balance_sar) from public.qamar_wallets),0), now();
end; $$;
revoke all on function public.get_qamar_admin_overview() from public, anon;
grant execute on function public.get_qamar_admin_overview() to authenticated;

create or replace function public.get_qamar_admin_accounts(p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns table (
  owner_id uuid, display_name text, account_kind text, created_at timestamptz,
  child_count bigint, has_teacher_profile boolean, teacher_verified boolean,
  video_count bigint, wallet_balance_sar numeric
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='admin_required'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then raise exception using errcode='22023', message='invalid_pagination'; end if;
  return query
  select p.id, p.display_name, p.account_kind, p.created_at,
    (select count(*) from public.audience_profiles ap where ap.owner_id=p.id and ap.profile_type='child'),
    exists(select 1 from public.qamar_teacher_profiles tp where tp.user_id=p.id),
    coalesce((select tp.is_verified from public.qamar_teacher_profiles tp where tp.user_id=p.id),false),
    (select count(*) from public.video_submissions vs where vs.submitted_by=p.id),
    coalesce((select w.balance_sar from public.qamar_wallets w where w.owner_id=p.id),0)
  from public.profiles p
  where nullif(btrim(coalesce(p_search,'')),'') is null or p.display_name ilike '%'||btrim(p_search)||'%'
  order by p.created_at desc
  limit p_limit offset p_offset;
end; $$;
revoke all on function public.get_qamar_admin_accounts(text, integer, integer) from public, anon;
grant execute on function public.get_qamar_admin_accounts(text, integer, integer) to authenticated;

create or replace function public.admin_update_qamar_account(p_owner_id uuid, p_display_name text, p_account_kind text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='admin_required'; end if;
  if p_owner_id is null or char_length(btrim(coalesce(p_display_name,''))) > 80 or p_account_kind not in ('parent','adult') then raise exception using errcode='22023', message='invalid_account_update'; end if;
  update public.profiles set display_name=btrim(p_display_name), account_kind=p_account_kind where id=p_owner_id;
  if not found then raise exception using errcode='P0002', message='account_not_found'; end if;
end; $$;
revoke all on function public.admin_update_qamar_account(uuid,text,text) from public, anon;
grant execute on function public.admin_update_qamar_account(uuid,text,text) to authenticated;
