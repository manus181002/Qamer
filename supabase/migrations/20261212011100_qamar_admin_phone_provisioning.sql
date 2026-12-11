-- Auth Admin API creation runs through auth.users triggers. Use a short-lived,
-- service-role-only claim instead of trusting client metadata to bypass phone approval.
create table if not exists private.qamar_admin_phone_provisioning_claims (
  phone_e164 text primary key check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  claim_token uuid not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table private.qamar_admin_phone_provisioning_claims enable row level security;
revoke all on private.qamar_admin_phone_provisioning_claims from public, anon, authenticated;
grant usage on schema private to service_role;

create or replace function private.qamar_admin_phone_provisioning_allowed(p_phone text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.qamar_admin_phone_provisioning_claims c
    where c.phone_e164 = p_phone and c.expires_at > now()
  );
$$;
revoke all on function private.qamar_admin_phone_provisioning_allowed(text) from public, anon, authenticated;

create or replace function public.claim_qamar_admin_phone_provisioning(
  p_phone text,
  p_claim_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' or p_claim_token is null then
    return false;
  end if;
  insert into private.qamar_admin_phone_provisioning_claims (phone_e164, claim_token, expires_at)
  values (p_phone, p_claim_token, now() + interval '10 minutes')
  on conflict (phone_e164) do update
    set claim_token = excluded.claim_token,
        created_at = now(),
        expires_at = excluded.expires_at
    where private.qamar_admin_phone_provisioning_claims.expires_at <= now()
       or private.qamar_admin_phone_provisioning_claims.claim_token = excluded.claim_token;
  return found;
end;
$$;
revoke all on function public.claim_qamar_admin_phone_provisioning(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_qamar_admin_phone_provisioning(text, uuid) to service_role;

create or replace function public.release_qamar_admin_phone_provisioning(
  p_phone text,
  p_claim_token uuid
)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.qamar_admin_phone_provisioning_claims
  where phone_e164 = p_phone and claim_token = p_claim_token;
$$;
revoke all on function public.release_qamar_admin_phone_provisioning(text, uuid) from public, anon, authenticated;
grant execute on function public.release_qamar_admin_phone_provisioning(text, uuid) to service_role;

-- Preserve Google and approved phone activation. A bootstrap/admin phone may pass
-- only while a short-lived claim, created by an Edge Function using service_role, exists.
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

  if new.raw_app_meta_data ->> 'qamar_admin_provisioning' = 'true'
     or private.qamar_admin_phone_provisioning_allowed(new.phone) then
    return new;
  end if;

  begin
    v_request_id := nullif(new.raw_app_meta_data ->> 'qamar_activation_request_id', '')::uuid;
  exception when invalid_text_representation then
    v_request_id := null;
  end;

  if v_request_id is null or not exists (
    select 1 from public.phone_access_requests r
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
