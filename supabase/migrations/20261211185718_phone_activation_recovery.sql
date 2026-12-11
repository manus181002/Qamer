-- Give admins a safe recovery path for requests interrupted during account creation.
alter table public.phone_access_requests
  add column if not exists activation_started_at timestamptz;

create or replace function public.reconcile_phone_activation(p_request_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.phone_access_requests%rowtype;
  v_request_user_exists boolean;
  v_phone_user_exists boolean;
begin
  select * into v_request
  from public.phone_access_requests
  where id = p_request_id
  for update;

  if not found then
    return 'not_found';
  end if;
  if v_request.status <> 'activating' then
    return 'not_activating';
  end if;
  if v_request.activation_started_at is not null
     and v_request.activation_started_at > now() - interval '15 minutes' then
    return 'in_progress';
  end if;

  select exists (
    select 1 from auth.users u
    where u.phone = v_request.phone_e164
      and u.raw_app_meta_data ->> 'qamar_activation_request_id' = v_request.id::text
  ) into v_request_user_exists;

  if v_request_user_exists then
    update public.phone_access_requests
    set status = 'activated',
        activated_at = coalesce(activated_at, now()),
        activation_started_at = null
    where id = v_request.id;
    return 'activated';
  end if;

  select exists (
    select 1 from auth.users u
    where u.phone = v_request.phone_e164
  ) into v_phone_user_exists;

  if v_phone_user_exists then
    return 'conflict';
  end if;

  update public.phone_access_requests
  set status = 'approved', activation_started_at = null
  where id = v_request.id;

  update public.phone_activation_tokens
  set revoked_at = now()
  where request_id = v_request.id
    and consumed_at is null
    and revoked_at is null;

  return 'approved';
end;
$$;

revoke all on function public.reconcile_phone_activation(uuid) from public, anon, authenticated;
grant execute on function public.reconcile_phone_activation(uuid) to service_role;
