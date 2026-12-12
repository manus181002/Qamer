-- Use an unforgeable server-side claim for approved phone account creation.
-- Supabase Auth's BEFORE INSERT trigger may run before app_metadata is available;
-- never depend on app_metadata as proof of approval.
create table if not exists private.qamar_phone_activation_claims (
  request_id uuid primary key references public.phone_access_requests (id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  claim_token uuid not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

alter table private.qamar_phone_activation_claims enable row level security;
revoke all on private.qamar_phone_activation_claims from public, anon, authenticated;
grant usage on schema private to service_role;
grant all on private.qamar_phone_activation_claims to service_role;

create or replace function private.qamar_phone_activation_allowed(p_phone text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.qamar_phone_activation_claims c
    join public.phone_access_requests r on r.id = c.request_id
    where c.phone_e164 = p_phone
      and r.phone_e164 = c.phone_e164
      and r.status = 'activating'
      and c.expires_at > now()
  );
$$;
revoke all on function private.qamar_phone_activation_allowed(text) from public, anon, authenticated;

create or replace function public.claim_qamar_phone_activation(
  p_request_id uuid,
  p_phone text,
  p_claim_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_request_id is null
     or p_phone is null
     or p_phone !~ '^\+[1-9][0-9]{7,14}$'
     or p_claim_token is null
     or not exists (
       select 1 from public.phone_access_requests r
       where r.id = p_request_id
         and r.phone_e164 = p_phone
         and r.status = 'activating'
     ) then
    return false;
  end if;

  insert into private.qamar_phone_activation_claims (
    request_id, phone_e164, claim_token, expires_at
  ) values (
    p_request_id, p_phone, p_claim_token, now() + interval '10 minutes'
  )
  on conflict (request_id) do update
    set phone_e164 = excluded.phone_e164,
        claim_token = excluded.claim_token,
        created_at = now(),
        expires_at = excluded.expires_at
    where private.qamar_phone_activation_claims.expires_at <= now()
       or private.qamar_phone_activation_claims.claim_token = excluded.claim_token;

  return found;
end;
$$;
revoke all on function public.claim_qamar_phone_activation(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.claim_qamar_phone_activation(uuid, text, uuid) to service_role;

create or replace function public.release_qamar_phone_activation(
  p_request_id uuid,
  p_claim_token uuid
)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.qamar_phone_activation_claims
  where request_id = p_request_id
    and claim_token = p_claim_token;
$$;
revoke all on function public.release_qamar_phone_activation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_qamar_phone_activation(uuid, uuid) to service_role;

-- Preserve Google and the dedicated admin provisioning path. A phone account is
-- allowed only while its matching, short-lived server claim exists and the
-- approved request is actively being consumed by the Edge Function.
create or replace function private.guard_qamar_auth_user_creation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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

  if private.qamar_phone_activation_allowed(new.phone) then
    return new;
  end if;

  raise exception using errcode = '42501', message = 'phone_signup_requires_admin_approval';
end;
$$;
revoke all on function private.guard_qamar_auth_user_creation() from public, anon, authenticated;
