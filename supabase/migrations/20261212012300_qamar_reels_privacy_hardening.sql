-- Follow state is returned only through account-scoped SECURITY DEFINER RPCs.
-- Clients do not need direct access to creator UUID relationships.
revoke select on public.qamar_creator_follows from authenticated;
drop policy if exists "accounts can read only their own creator follows" on public.qamar_creator_follows;

-- A trusted Auth Admin app_metadata marker is not sufficient to bypass phone
-- approval. Only a short-lived server-side claim may provision an admin phone.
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

  if private.qamar_admin_phone_provisioning_allowed(new.phone) then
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
