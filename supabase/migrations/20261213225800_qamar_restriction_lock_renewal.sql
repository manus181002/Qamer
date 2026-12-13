-- Keep a restriction operation's lease alive while its Edge Function is working.
-- The owner and operation UUID are both required, and expired leases cannot be revived.
create or replace function public.renew_qamar_account_restriction_lock(
  p_owner_id uuid,
  p_operation_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_renewed_owner uuid;
begin
  if p_owner_id is null or p_operation_id is null then
    raise exception using errcode = '22023', message = 'invalid_restriction_lock';
  end if;
  update public.qamar_account_restriction_locks
  set locked_until = clock_timestamp() + interval '5 minutes'
  where owner_id = p_owner_id
    and operation_id = p_operation_id
    and locked_until > clock_timestamp()
  returning owner_id into v_renewed_owner;
  return v_renewed_owner is not null;
end;
$$;
revoke all on function public.renew_qamar_account_restriction_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.renew_qamar_account_restriction_lock(uuid, uuid) to service_role;

do $$
begin
  if has_function_privilege('anon', 'public.renew_qamar_account_restriction_lock(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.renew_qamar_account_restriction_lock(uuid,uuid)', 'EXECUTE') then
    raise exception 'restriction lock renewal must be service_role only';
  end if;
  if not has_function_privilege('service_role', 'public.renew_qamar_account_restriction_lock(uuid,uuid)', 'EXECUTE') then
    raise exception 'service_role restriction lock renewal grant missing';
  end if;
end;
$$;
