-- Keep one currently usable activation token per approved phone request.
-- Clean up any duplicates that may have been left by concurrent reissues.
with ranked_active_tokens as (
  select
    id,
    row_number() over (partition by request_id order by created_at desc, id desc) as position
  from public.phone_activation_tokens
  where consumed_at is null and revoked_at is null
)
update public.phone_activation_tokens as token
set revoked_at = now()
from ranked_active_tokens as ranked
where token.id = ranked.id and ranked.position > 1;

create unique index if not exists phone_activation_tokens_one_active_per_request_uidx
  on public.phone_activation_tokens (request_id)
  where consumed_at is null and revoked_at is null;

-- Serialize token issuance on the request row, revoke every prior token, then
-- insert the new digest in one transaction. Only service_role may call this.
create or replace function public.issue_phone_activation_token(
  p_request_id uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_created_by uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_request_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[a-f0-9]{64}$'
     or p_expires_at is null
     or p_expires_at <= now()
     or p_expires_at > now() + interval '73 hours'
     or p_created_by is null then
    return false;
  end if;

  select r.status into v_status
  from public.phone_access_requests as r
  where r.id = p_request_id
  for update;

  if not found or v_status <> 'approved' then
    return false;
  end if;

  update public.phone_activation_tokens
  set revoked_at = now()
  where request_id = p_request_id
    and consumed_at is null
    and revoked_at is null;

  insert into public.phone_activation_tokens (
    request_id, token_hash, expires_at, created_by
  ) values (
    p_request_id, p_token_hash, p_expires_at, p_created_by
  );

  return true;
end;
$$;
revoke all on function public.issue_phone_activation_token(uuid, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.issue_phone_activation_token(uuid, text, timestamptz, uuid) to service_role;

-- A raw_app_meta_data marker is not an authorization proof. Admin provisioning
-- creates an Auth user without a phone; its later phone update does not run this
-- INSERT trigger. Phone users must have a live server-side claim bound to their
-- approved/activating request and exact phone number.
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

  if private.qamar_admin_phone_provisioning_allowed(new.phone) then
    return new;
  end if;

  if private.qamar_phone_activation_allowed(new.phone) then
    return new;
  end if;

  raise exception using errcode = '42501', message = 'phone_signup_requires_admin_approval';
end;
$$;
revoke all on function private.guard_qamar_auth_user_creation() from public, anon, authenticated;
