-- Phone account requests with admin approval and a single-use activation token.
-- All token operations are server-side; raw tokens are never stored in the database.

create table if not exists public.phone_access_requests (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'activating', 'activated')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  activated_at timestamptz
);

comment on table public.phone_access_requests is 'Phone sign-up requests. Personally identifying fields are visible only to Qamar admins.';
create unique index if not exists phone_access_requests_active_phone_uidx
  on public.phone_access_requests (phone_e164)
  where status in ('pending', 'approved', 'activating', 'activated');
create index if not exists phone_access_requests_status_created_idx
  on public.phone_access_requests (status, created_at desc);

alter table public.phone_access_requests enable row level security;
revoke all on table public.phone_access_requests from public, anon, authenticated;
grant select on table public.phone_access_requests to authenticated;
grant all on table public.phone_access_requests to service_role;

create policy "Qamar admins can read phone access requests"
  on public.phone_access_requests
  for select to authenticated
  using ((select public.is_qamar_admin()));

-- Kept in the API schema for server-side Edge Function access only. No client role has table privileges.
create table if not exists public.phone_activation_tokens (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.phone_access_requests (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists phone_activation_tokens_request_id_idx
  on public.phone_activation_tokens (request_id, created_at desc);
alter table public.phone_activation_tokens enable row level security;
revoke all on table public.phone_activation_tokens from public, anon, authenticated;
grant all on table public.phone_activation_tokens to service_role;

-- Fixed-window server-side rate limits; keys are HMAC digests, not raw phone numbers or IPs.
create table if not exists public.phone_signup_rate_limits (
  scope text not null check (scope in ('ip', 'phone')),
  key_hash text not null check (key_hash ~ '^[a-f0-9]{64}$'),
  window_start timestamptz not null,
  hit_count integer not null default 1 check (hit_count > 0),
  primary key (scope, key_hash, window_start)
);
alter table public.phone_signup_rate_limits enable row level security;
revoke all on table public.phone_signup_rate_limits from public, anon, authenticated;
grant all on table public.phone_signup_rate_limits to service_role;

create or replace function public.consume_phone_signup_limit(
  p_scope text,
  p_key_hash text,
  p_max_hits integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bucket timestamptz;
  v_hits integer;
begin
  if p_scope not in ('ip', 'phone')
     or p_key_hash !~ '^[a-f0-9]{64}$'
     or p_max_hits < 1 or p_max_hits > 100
     or p_window_seconds < 60 or p_window_seconds > 86400 then
    raise exception using errcode = '22023', message = 'invalid_rate_limit_arguments';
  end if;

  v_bucket := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into public.phone_signup_rate_limits (scope, key_hash, window_start, hit_count)
  values (p_scope, p_key_hash, v_bucket, 1)
  on conflict (scope, key_hash, window_start)
  do update set hit_count = public.phone_signup_rate_limits.hit_count + 1
    where public.phone_signup_rate_limits.hit_count < p_max_hits
  returning hit_count into v_hits;

  -- Opportunistic bounded cleanup of old counters.
  delete from public.phone_signup_rate_limits
  where window_start < now() - interval '2 days';

  return v_hits is not null;
end;
$$;
revoke all on function public.consume_phone_signup_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_phone_signup_limit(text, text, integer, integer) to service_role;

-- Any new non-Google account must be created by the approved activation Edge Function.
-- Public auth.signUp({ phone, password }) therefore cannot bypass the admin queue.
create or replace function private.guard_qamar_auth_user_creation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_id uuid;
begin
  if new.phone is null then
    return new;
  end if;

  if new.raw_app_meta_data ->> 'provider' = 'google' then
    return new;
  end if;

  begin
    v_request_id := nullif(new.raw_app_meta_data ->> 'qamar_activation_request_id', '')::uuid;
  exception when invalid_text_representation then
    v_request_id := null;
  end;

  if v_request_id is null or not exists (
    select 1
    from public.phone_access_requests r
    where r.id = v_request_id
      and r.phone_e164 = new.phone
      and r.status = 'activating'
  ) then
    raise exception using errcode = '42501', message = 'phone_signup_requires_admin_approval';
  end if;

  return new;
end;
$$;
revoke all on function private.guard_qamar_auth_user_creation() from public, anon, authenticated;

drop trigger if exists guard_qamar_auth_user_creation on auth.users;
create trigger guard_qamar_auth_user_creation
  before insert on auth.users
  for each row execute function private.guard_qamar_auth_user_creation();
