-- Qamar education marketplace, parent dashboard, teacher dashboard and SAR wallet.
-- All prices are Saudi Riyals. Monetary writes happen through security-definer RPCs.

alter table public.qamar_teacher_profiles
  add column if not exists live_price_sar numeric(10,2) not null default 0,
  add column if not exists live_duration_minutes integer not null default 30,
  add column if not exists school_grades text[] not null default '{}';

alter table public.qamar_live_sessions
  add column if not exists scheduled_at timestamptz,
  add column if not exists duration_minutes integer not null default 30,
  add column if not exists price_sar numeric(10,2) not null default 0,
  add column if not exists payment_status text not null default 'not_required',
  add column if not exists cancelled_by uuid,
  add column if not exists cancel_reason text;

alter table public.qamar_live_sessions
  drop constraint if exists qamar_live_sessions_payment_status_check;
alter table public.qamar_live_sessions
  add constraint qamar_live_sessions_payment_status_check
  check (payment_status in ('not_required','pending','paid','refunded','failed'));

create table if not exists public.qamar_wallets (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  balance_sar numeric(12,2) not null default 0 check (balance_sar >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.qamar_wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  amount_sar numeric(12,2) not null check (amount_sar <> 0),
  transaction_type text not null check (transaction_type in ('admin_credit','lesson_purchase','lesson_refund','adjustment')),
  status text not null default 'completed' check (status in ('pending','completed','rejected','reversed')),
  reference_id uuid,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.qamar_wallet_topup_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  amount_sar numeric(12,2) not null check (amount_sar > 0),
  note text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.qamar_teacher_courses (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 120),
  description text,
  school_grade text not null,
  subject text not null,
  price_sar numeric(10,2) not null default 0 check (price_sar >= 0),
  storage_path text,
  thumbnail_path text,
  duration_minutes integer not null default 30 check (duration_minutes between 1 and 240),
  status text not null default 'pending_review' check (status in ('draft','pending_review','approved','rejected','suspended','archived')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists qamar_teacher_courses_browse_idx on public.qamar_teacher_courses(status, school_grade, subject, created_at desc);

create table if not exists public.qamar_course_purchases (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.qamar_teacher_courses(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  student_profile_id uuid references public.audience_profiles(id) on delete set null,
  amount_sar numeric(10,2) not null check (amount_sar >= 0),
  status text not null default 'paid' check (status in ('paid','refunded','cancelled')),
  created_at timestamptz not null default now(),
  unique(course_id, buyer_id, student_profile_id)
);

create table if not exists public.qamar_parent_activity_log (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  child_profile_id uuid references public.audience_profiles(id) on delete cascade,
  activity_type text not null,
  video_id uuid references public.video_submissions(id) on delete set null,
  session_id uuid references public.qamar_live_sessions(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists qamar_parent_activity_owner_idx on public.qamar_parent_activity_log(owner_id, created_at desc);

alter table public.qamar_wallets enable row level security;
alter table public.qamar_wallet_transactions enable row level security;
alter table public.qamar_wallet_topup_requests enable row level security;
alter table public.qamar_teacher_courses enable row level security;
alter table public.qamar_course_purchases enable row level security;
alter table public.qamar_parent_activity_log enable row level security;

create policy "owners read own wallet" on public.qamar_wallets for select to authenticated using (owner_id = auth.uid());
create policy "owners read own wallet transactions" on public.qamar_wallet_transactions for select to authenticated using (owner_id = auth.uid());
create policy "owners read own topup requests" on public.qamar_wallet_topup_requests for select to authenticated using (owner_id = auth.uid());
create policy "owners create topup requests" on public.qamar_wallet_topup_requests for insert to authenticated with check (owner_id = auth.uid());
create policy "teachers manage own courses" on public.qamar_teacher_courses for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());
create policy "everyone reads approved courses" on public.qamar_teacher_courses for select to authenticated using (status = 'approved' or teacher_id = auth.uid() or public.is_qamar_admin());
create policy "buyers read own purchases" on public.qamar_course_purchases for select to authenticated using (buyer_id = auth.uid());
create policy "parents read own activity" on public.qamar_parent_activity_log for select to authenticated using (owner_id = auth.uid());

create or replace function public.get_qamar_parent_dashboard()
returns table (
  owner_id uuid, child_count bigint, wallet_balance_sar numeric, today_seconds bigint,
  week_seconds bigint, pending_topups bigint, pending_lessons bigint, recent_activity jsonb
)
language sql stable security definer set search_path = '' as $$
  select
    (select auth.uid()),
    (select count(*) from public.audience_profiles where owner_id = (select auth.uid()) and profile_type = 'child'),
    coalesce((select balance_sar from public.qamar_wallets where owner_id = (select auth.uid())), 0),
    coalesce((select sum(extract(epoch from (now() - viewed_at)))::bigint from public.qamar_video_views v join public.audience_profiles ap on ap.id = v.audience_profile_id where ap.owner_id = (select auth.uid()) and v.viewed_at >= date_trunc('day', now())), 0),
    coalesce((select sum(extract(epoch from (now() - viewed_at)))::bigint from public.qamar_video_views v join public.audience_profiles ap on ap.id = v.audience_profile_id where ap.owner_id = (select auth.uid()) and v.viewed_at >= now() - interval '7 days'), 0),
    (select count(*) from public.qamar_wallet_topup_requests where owner_id = (select auth.uid()) and status = 'pending'),
    (select count(*) from public.qamar_live_sessions s join public.audience_profiles ap on ap.id = s.student_profile_id where ap.owner_id = (select auth.uid()) and s.status in ('requested','accepted','live')),
    coalesce((select jsonb_agg(x order by x.created_at desc) from (select activity_type, child_profile_id, video_id, session_id, metadata, created_at from public.qamar_parent_activity_log where owner_id = (select auth.uid()) order by created_at desc limit 20) x), '[]'::jsonb);
$$;
revoke all on function public.get_qamar_parent_dashboard() from public, anon;
grant execute on function public.get_qamar_parent_dashboard() to authenticated;

create or replace function public.request_qamar_wallet_topup(p_amount_sar numeric, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if (auth.uid() is null or p_amount_sar is null or p_amount_sar < 10 or p_amount_sar > 10000) then raise exception using errcode='22023', message='invalid_topup_amount'; end if;
  insert into public.qamar_wallet_topup_requests(owner_id, amount_sar, note) values (auth.uid(), round(p_amount_sar,2), nullif(btrim(p_note),'')) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.request_qamar_wallet_topup(numeric,text) from public, anon;
grant execute on function public.request_qamar_wallet_topup(numeric,text) to authenticated;

create or replace function public.admin_review_qamar_topup(p_request_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_amount numeric;
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='not_admin'; end if;
  select owner_id, amount_sar into v_owner, v_amount from public.qamar_wallet_topup_requests where id=p_request_id and status='pending' for update;
  if v_owner is null then raise exception using errcode='P0002', message='topup_not_found'; end if;
  if p_approve then
    insert into public.qamar_wallets(owner_id,balance_sar) values(v_owner,v_amount) on conflict(owner_id) do update set balance_sar=public.qamar_wallets.balance_sar+excluded.balance_sar, updated_at=now();
    insert into public.qamar_wallet_transactions(owner_id,amount_sar,transaction_type,note) values(v_owner,v_amount,'admin_credit',p_note);
  end if;
  update public.qamar_wallet_topup_requests set status=case when p_approve then 'approved' else 'rejected' end, reviewed_by=auth.uid(), reviewed_at=now(), note=coalesce(p_note,note) where id=p_request_id;
end; $$;
revoke all on function public.admin_review_qamar_topup(uuid,boolean,text) from public, anon;
grant execute on function public.admin_review_qamar_topup(uuid,boolean,text) to authenticated;

create or replace function public.purchase_qamar_course(p_course_id uuid, p_student_profile_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_balance numeric; v_price numeric; v_purchase uuid;
begin
  if auth.uid() is null then raise exception using errcode='42501', message='not_authenticated'; end if;
  if not exists(select 1 from public.audience_profiles where id=p_student_profile_id and owner_id=auth.uid()) then raise exception using errcode='42501', message='profile_not_owned'; end if;
  select price_sar into v_price from public.qamar_teacher_courses where id=p_course_id and status='approved' for update;
  if v_price is null then raise exception using errcode='P0002', message='course_not_available'; end if;
  select balance_sar into v_balance from public.qamar_wallets where owner_id=auth.uid() for update;
  if coalesce(v_balance,0) < v_price then raise exception using errcode='P0001', message='insufficient_balance'; end if;
  update public.qamar_wallets set balance_sar=balance_sar-v_price, updated_at=now() where owner_id=auth.uid();
  insert into public.qamar_wallet_transactions(owner_id,amount_sar,transaction_type,reference_id) values(auth.uid(),-v_price,'lesson_purchase',p_course_id);
  insert into public.qamar_course_purchases(course_id,buyer_id,student_profile_id,amount_sar) values(p_course_id,auth.uid(),p_student_profile_id,v_price) returning id into v_purchase;
  return v_purchase;
end; $$;
revoke all on function public.purchase_qamar_course(uuid,uuid) from public, anon;
grant execute on function public.purchase_qamar_course(uuid,uuid) to authenticated;

create or replace function public.update_qamar_teacher_pricing(p_live_price_sar numeric, p_duration_minutes integer, p_school_grades text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using errcode='42501', message='not_authenticated'; end if;
  if p_live_price_sar is null or p_live_price_sar < 0 or p_live_price_sar > 2000 then raise exception using errcode='22023', message='invalid_price'; end if;
  if p_duration_minutes not in (15,30,45,60,90,120) then raise exception using errcode='22023', message='invalid_duration'; end if;
  update public.qamar_teacher_profiles set live_price_sar=round(p_live_price_sar,2), live_duration_minutes=p_duration_minutes, school_grades=coalesce(p_school_grades,'{}'), updated_at=now() where user_id=auth.uid();
  if not found then raise exception using errcode='P0002', message='teacher_not_found'; end if;
end; $$;
revoke all on function public.update_qamar_teacher_pricing(numeric,integer,text[]) from public, anon;
grant execute on function public.update_qamar_teacher_pricing(numeric,integer,text[]) to authenticated;

create or replace function public.get_qamar_parent_activity(p_child_profile_id uuid default null)
returns table(activity_type text, child_profile_id uuid, video_id uuid, session_id uuid, metadata jsonb, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.activity_type,l.child_profile_id,l.video_id,l.session_id,l.metadata,l.created_at from public.qamar_parent_activity_log l where l.owner_id=auth.uid() and (p_child_profile_id is null or l.child_profile_id=p_child_profile_id) order by l.created_at desc limit 100;
$$;
revoke all on function public.get_qamar_parent_activity(uuid) from public, anon;
grant execute on function public.get_qamar_parent_activity(uuid) to authenticated;

create or replace function public.review_qamar_course(p_course_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_qamar_admin() then raise exception using errcode='42501', message='not_admin'; end if;
  update public.qamar_teacher_courses set status=case when p_approve then 'approved' else 'rejected' end, reviewed_by=auth.uid(), reviewed_at=now(), rejection_reason=p_reason, updated_at=now() where id=p_course_id;
  if not found then raise exception using errcode='P0002', message='course_not_found'; end if;
end; $$;
revoke all on function public.review_qamar_course(uuid,boolean,text) from public, anon;
grant execute on function public.review_qamar_course(uuid,boolean,text) to authenticated;
