-- Scoped Qamar staff, wallet operations, top-up review and full comment moderation.
-- Full admins remain in qamar_admins. Staff permissions are deliberately narrow.

create table if not exists public.qamar_admin_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 2 and 80),
  permissions text[] not null default '{}',
  is_active boolean not null default true,
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qamar_admin_staff_permissions_check check (permissions <@ array['wallet','comments']::text[]),
  constraint qamar_admin_staff_active_permissions_check check (not is_active or cardinality(permissions) > 0)
);
create index if not exists qamar_admin_staff_active_idx on public.qamar_admin_staff(is_active) where is_active;
alter table public.qamar_admin_staff enable row level security;
revoke all on public.qamar_admin_staff from public, anon, authenticated;
grant select, insert, update, delete on public.qamar_admin_staff to service_role;

create table if not exists public.qamar_admin_team_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  staff_user_id uuid,
  action text not null check (action in ('created','updated','deactivated')),
  permissions_before text[] not null default '{}',
  permissions_after text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists qamar_admin_team_events_created_idx on public.qamar_admin_team_events(created_at desc);
alter table public.qamar_admin_team_events enable row level security;
revoke all on public.qamar_admin_team_events from public, anon, authenticated;
grant select, insert on public.qamar_admin_team_events to service_role;

create or replace function public.has_qamar_admin_permission(p_permission text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_qamar_admin()
    or exists (
      select 1 from public.qamar_admin_staff s
      where s.user_id = (select auth.uid())
        and s.is_active
        and p_permission = any(s.permissions)
    );
$$;
revoke all on function public.has_qamar_admin_permission(text) from public, anon;
grant execute on function public.has_qamar_admin_permission(text) to authenticated;

create or replace function public.get_qamar_admin_access()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_user_id uuid := (select auth.uid()); v_staff public.qamar_admin_staff%rowtype;
begin
  if v_user_id is null then return jsonb_build_object('authorized',false,'is_superadmin',false,'permissions','[]'::jsonb,'display_name',null); end if;
  if public.is_qamar_admin() then
    return jsonb_build_object('authorized',true,'is_superadmin',true,'permissions',jsonb_build_array('wallet','comments'),'display_name','مدير النظام');
  end if;
  select * into v_staff from public.qamar_admin_staff where user_id=v_user_id and is_active;
  if not found then return jsonb_build_object('authorized',false,'is_superadmin',false,'permissions','[]'::jsonb,'display_name',null); end if;
  return jsonb_build_object('authorized',true,'is_superadmin',false,'permissions',to_jsonb(v_staff.permissions),'display_name',v_staff.display_name);
end; $$;
revoke all on function public.get_qamar_admin_access() from public, anon;
grant execute on function public.get_qamar_admin_access() to authenticated;

create or replace function public.admin_search_qamar_wallet_accounts(p_search text, p_limit integer default 20)
returns table(owner_id uuid, display_name text, phone text, created_at timestamptz, wallet_balance_sar numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_term text := btrim(coalesce(p_search,'')); v_phone_term text;
begin
  if not public.has_qamar_admin_permission('wallet') then raise exception using errcode='42501', message='wallet_permission_required'; end if;
  if char_length(v_term) < 2 or char_length(v_term) > 120 or v_term ~ '[%_]' or p_limit is null or p_limit < 1 or p_limit > 50 then raise exception using errcode='22023', message='invalid_search'; end if;
  v_phone_term := regexp_replace(v_term, '[^0-9+]', '', 'g');
  return query
  select u.id, coalesce(nullif(btrim(p.display_name),''), nullif(btrim(u.raw_user_meta_data->>'full_name'),''), 'حساب بلا اسم'), u.phone, u.created_at, coalesce(w.balance_sar,0)
  from auth.users u
  left join public.profiles p on p.id=u.id
  left join public.qamar_wallets w on w.owner_id=u.id
  where coalesce(p.display_name,'') ilike '%'||v_term||'%'
     or (v_phone_term <> '' and coalesce(u.phone,'') like '%'||v_phone_term||'%')
  order by case when coalesce(u.phone,'') = v_phone_term then 0 else 1 end, u.created_at desc, u.id
  limit p_limit;
end; $$;
revoke all on function public.admin_search_qamar_wallet_accounts(text,integer) from public, anon;
grant execute on function public.admin_search_qamar_wallet_accounts(text,integer) to authenticated;

create table if not exists public.qamar_admin_wallet_events (
  id uuid primary key default gen_random_uuid(),
  account_id uuid,
  admin_id uuid references auth.users(id) on delete set null,
  topup_request_id uuid,
  action text not null check (action in ('manual_credit','topup_approved','topup_rejected')),
  amount_sar numeric(12,2) not null check (amount_sar > 0),
  previous_balance_sar numeric(12,2) not null check (previous_balance_sar >= 0),
  new_balance_sar numeric(12,2) not null check (new_balance_sar >= 0),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists qamar_admin_wallet_events_created_idx on public.qamar_admin_wallet_events(created_at desc);
create index if not exists qamar_admin_wallet_events_account_idx on public.qamar_admin_wallet_events(account_id,created_at desc);
alter table public.qamar_admin_wallet_events enable row level security;
revoke all on public.qamar_admin_wallet_events from public, anon, authenticated;
grant select, insert on public.qamar_admin_wallet_events to service_role;

alter table public.qamar_wallet_transactions add column if not exists admin_id uuid references auth.users(id) on delete set null;
-- The request id is recorded in reference_id; keep the existing table contract stable.

create or replace function public.admin_credit_qamar_wallet(p_owner_id uuid, p_amount_sar numeric, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_amount numeric(12,2); v_before numeric(12,2); v_tx_id uuid; v_note text := btrim(coalesce(p_note,''));
begin
  if not public.has_qamar_admin_permission('wallet') then raise exception using errcode='42501', message='wallet_permission_required'; end if;
  if p_owner_id is null or p_amount_sar is null or p_amount_sar <= 0 or p_amount_sar > 100000 or char_length(v_note) not between 4 and 500 then raise exception using errcode='22023', message='invalid_wallet_credit'; end if;
  if not exists(select 1 from auth.users where id=p_owner_id) then raise exception using errcode='P0002', message='account_not_found'; end if;
  v_amount := round(p_amount_sar,2);
  if v_amount <= 0 then raise exception using errcode='22023', message='invalid_wallet_credit'; end if;
  insert into public.qamar_wallets(owner_id,balance_sar) values(p_owner_id,0) on conflict(owner_id) do nothing;
  select balance_sar into v_before from public.qamar_wallets where owner_id=p_owner_id for update;
  update public.qamar_wallets set balance_sar=balance_sar+v_amount, updated_at=now() where owner_id=p_owner_id;
  insert into public.qamar_wallet_transactions(owner_id,amount_sar,transaction_type,status,note,admin_id)
    values(p_owner_id,v_amount,'admin_credit','completed',v_note,(select auth.uid())) returning id into v_tx_id;
  insert into public.qamar_admin_wallet_events(account_id,admin_id,action,amount_sar,previous_balance_sar,new_balance_sar,note)
    values(p_owner_id,(select auth.uid()),'manual_credit',v_amount,v_before,v_before+v_amount,v_note);
  return v_tx_id;
end; $$;
revoke all on function public.admin_credit_qamar_wallet(uuid,numeric,text) from public, anon;
grant execute on function public.admin_credit_qamar_wallet(uuid,numeric,text) to authenticated;

create or replace function public.get_qamar_admin_topup_requests(p_status text default 'pending', p_limit integer default 30, p_offset integer default 0)
returns table(request_id uuid, owner_id uuid, display_name text, phone text, amount_sar numeric, request_note text, status text, created_at timestamptz, reviewed_at timestamptz, reviewed_by uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_qamar_admin_permission('wallet') then raise exception using errcode='42501', message='wallet_permission_required'; end if;
  if p_status is null or p_status not in ('pending','approved','rejected','cancelled','all') or p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then raise exception using errcode='22023', message='invalid_topup_query'; end if;
  return query
  select r.id,r.owner_id,coalesce(nullif(btrim(p.display_name),''),'حساب بلا اسم'),u.phone,r.amount_sar,r.note,r.status,r.created_at,r.reviewed_at,r.reviewed_by
  from public.qamar_wallet_topup_requests r
  join auth.users u on u.id=r.owner_id
  left join public.profiles p on p.id=r.owner_id
  where p_status='all' or r.status=p_status
  order by case when r.status='pending' then 0 else 1 end,r.created_at desc,r.id
  limit p_limit offset p_offset;
end; $$;
revoke all on function public.get_qamar_admin_topup_requests(text,integer,integer) from public, anon;
grant execute on function public.get_qamar_admin_topup_requests(text,integer,integer) to authenticated;

create or replace function public.admin_review_qamar_topup(p_request_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_amount numeric(12,2); v_before numeric(12,2); v_note text := nullif(btrim(coalesce(p_note,'')),'');
begin
  if not public.has_qamar_admin_permission('wallet') then raise exception using errcode='42501', message='wallet_permission_required'; end if;
  if p_request_id is null or (v_note is not null and char_length(v_note)>500) then raise exception using errcode='22023', message='invalid_topup_review'; end if;
  select owner_id,round(amount_sar,2) into v_owner,v_amount from public.qamar_wallet_topup_requests where id=p_request_id and status='pending' for update;
  if v_owner is null then raise exception using errcode='P0002', message='topup_not_found'; end if;
  insert into public.qamar_wallets(owner_id,balance_sar) values(v_owner,0) on conflict(owner_id) do nothing;
  select balance_sar into v_before from public.qamar_wallets where owner_id=v_owner for update;
  if p_approve then
    update public.qamar_wallets set balance_sar=balance_sar+v_amount,updated_at=now() where owner_id=v_owner;
    insert into public.qamar_wallet_transactions(owner_id,amount_sar,transaction_type,status,reference_id,note,admin_id)
      values(v_owner,v_amount,'admin_credit','completed',p_request_id,v_note,(select auth.uid()));
  end if;
  update public.qamar_wallet_topup_requests set status=case when p_approve then 'approved' else 'rejected' end, reviewed_by=(select auth.uid()), reviewed_at=now(), note=coalesce(v_note,note) where id=p_request_id;
  insert into public.qamar_admin_wallet_events(account_id,admin_id,topup_request_id,action,amount_sar,previous_balance_sar,new_balance_sar,note)
    values(v_owner,(select auth.uid()),p_request_id,case when p_approve then 'topup_approved' else 'topup_rejected' end,v_amount,v_before,case when p_approve then v_before+v_amount else v_before end,v_note);
end; $$;
revoke all on function public.admin_review_qamar_topup(uuid,boolean,text) from public, anon;
grant execute on function public.admin_review_qamar_topup(uuid,boolean,text) to authenticated;

create or replace function public.get_qamar_admin_wallet_events(p_limit integer default 30, p_offset integer default 0)
returns table(event_id uuid, account_id uuid, account_name text, phone text, action text, amount_sar numeric, previous_balance_sar numeric, new_balance_sar numeric, note text, admin_id uuid, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_qamar_admin_permission('wallet') then raise exception using errcode='42501', message='wallet_permission_required'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then raise exception using errcode='22023', message='invalid_pagination'; end if;
  return query
  select e.id,e.account_id,coalesce(nullif(btrim(p.display_name),''),'حساب محذوف'),u.phone,e.action,e.amount_sar,e.previous_balance_sar,e.new_balance_sar,e.note,e.admin_id,e.created_at
  from public.qamar_admin_wallet_events e left join public.profiles p on p.id=e.account_id left join auth.users u on u.id=e.account_id
  order by e.created_at desc,e.id limit p_limit offset p_offset;
end; $$;
revoke all on function public.get_qamar_admin_wallet_events(integer,integer) from public, anon;
grant execute on function public.get_qamar_admin_wallet_events(integer,integer) to authenticated;

create or replace function public.get_qamar_admin_staff()
returns table(user_id uuid,display_name text,phone text,permissions text[],is_active boolean,granted_at timestamptz,updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='admin_required'; end if;
  return query select s.user_id,s.display_name,u.phone,s.permissions,s.is_active,s.granted_at,s.updated_at
    from public.qamar_admin_staff s join auth.users u on u.id=s.user_id order by s.is_active desc,s.granted_at desc limit 200;
end; $$;
revoke all on function public.get_qamar_admin_staff() from public, anon;
grant execute on function public.get_qamar_admin_staff() to authenticated;

create or replace function public.admin_update_qamar_staff(p_user_id uuid,p_display_name text,p_permissions text[],p_is_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_before text[]; v_permissions text[];
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='admin_required'; end if;
  if p_user_id is null or p_is_active is null or char_length(btrim(coalesce(p_display_name,''))) not between 2 and 80 or p_permissions is null or exists(select 1 from unnest(p_permissions) x where x not in ('wallet','comments')) then raise exception using errcode='22023', message='invalid_staff_update'; end if;
  select coalesce(array_agg(distinct x order by x),array[]::text[]) into v_permissions from unnest(p_permissions) x;
  if p_is_active and cardinality(v_permissions)=0 then raise exception using errcode='22023', message='active_staff_requires_permission'; end if;
  select permissions into v_before from public.qamar_admin_staff where user_id=p_user_id for update;
  if not found then raise exception using errcode='P0002', message='staff_not_found'; end if;
  update public.qamar_admin_staff set display_name=btrim(p_display_name),permissions=v_permissions,is_active=p_is_active,updated_at=now() where user_id=p_user_id;
  insert into public.qamar_admin_team_events(actor_id,staff_user_id,action,permissions_before,permissions_after)
    values((select auth.uid()),p_user_id,case when p_is_active then 'updated' else 'deactivated' end,v_before,v_permissions);
end; $$;
revoke all on function public.admin_update_qamar_staff(uuid,text,text[],boolean) from public, anon;
grant execute on function public.admin_update_qamar_staff(uuid,text,text[],boolean) to authenticated;

create table if not exists public.qamar_admin_comment_events (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null,
  video_id uuid,
  admin_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('approved','rejected','deleted')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists qamar_admin_comment_events_created_idx on public.qamar_admin_comment_events(created_at desc);
alter table public.qamar_admin_comment_events enable row level security;
revoke all on public.qamar_admin_comment_events from public, anon, authenticated;
grant select, insert on public.qamar_admin_comment_events to service_role;

create or replace function public.get_qamar_admin_comments(p_status text default 'pending',p_limit integer default 30,p_offset integer default 0)
returns table(comment_id uuid,video_id uuid,video_title text,body text,status text,created_at timestamptz,account_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_qamar_admin_permission('comments') then raise exception using errcode='42501', message='comments_permission_required'; end if;
  if p_status is null or p_status not in ('pending','approved','rejected','all') or p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then raise exception using errcode='22023', message='invalid_comment_query'; end if;
  return query
  select c.id,c.video_submission_id,coalesce(v.title,'فيديو محذوف'),c.body,c.status,c.created_at,coalesce(nullif(btrim(p.display_name),''),'حساب بلا اسم')
  from public.video_comments c left join public.video_submissions v on v.id=c.video_submission_id
  left join public.audience_profiles ap on ap.id=c.audience_profile_id left join public.profiles p on p.id=ap.owner_id
  where p_status='all' or c.status=p_status order by c.created_at desc,c.id desc limit p_limit offset p_offset;
end; $$;
revoke all on function public.get_qamar_admin_comments(text,integer,integer) from public, anon;
grant execute on function public.get_qamar_admin_comments(text,integer,integer) to authenticated;

create or replace function public.moderate_video_comment(p_comment_id uuid,p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_status text; v_video_id uuid;
begin
  if (select auth.uid()) is null or not public.has_qamar_admin_permission('comments') then raise exception using errcode='42501', message='comments_permission_required'; end if;
  if p_decision not in ('approved','rejected') then raise exception using errcode='22023', message='invalid_comment_decision'; end if;
  select status,video_submission_id into v_status,v_video_id from public.video_comments where id=p_comment_id for update;
  if not found then raise exception using errcode='P0002', message='comment_not_found'; end if;
  if v_status <> 'pending' then raise exception using errcode='22023', message='comment_already_reviewed'; end if;
  update public.video_comments set status=p_decision,moderated_at=now(),moderated_by=(select auth.uid()) where id=p_comment_id;
  insert into public.qamar_admin_comment_events(comment_id,video_id,admin_id,action) values(p_comment_id,v_video_id,(select auth.uid()),p_decision);
end; $$;
revoke all on function public.moderate_video_comment(uuid,text) from public, anon;
grant execute on function public.moderate_video_comment(uuid,text) to authenticated;

create or replace function public.admin_delete_qamar_comment(p_comment_id uuid,p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_video_id uuid; v_note text := nullif(btrim(coalesce(p_reason,'')),'');
begin
  if (select auth.uid()) is null or not public.has_qamar_admin_permission('comments') then raise exception using errcode='42501', message='comments_permission_required'; end if;
  if p_comment_id is null or (v_note is not null and char_length(v_note)>500) then raise exception using errcode='22023', message='invalid_comment_delete'; end if;
  select video_submission_id into v_video_id from public.video_comments where id=p_comment_id for update;
  if not found then raise exception using errcode='P0002', message='comment_not_found'; end if;
  insert into public.qamar_admin_comment_events(comment_id,video_id,admin_id,action,note) values(p_comment_id,v_video_id,(select auth.uid()),'deleted',coalesce(v_note,'حذف من لوحة الإدارة'));
  delete from public.video_comments where id=p_comment_id;
end; $$;
revoke all on function public.admin_delete_qamar_comment(uuid,text) from public, anon;
grant execute on function public.admin_delete_qamar_comment(uuid,text) to authenticated;

-- Top-up requests may only be created through the amount-validating RPC.
revoke insert on public.qamar_wallet_topup_requests from authenticated;
