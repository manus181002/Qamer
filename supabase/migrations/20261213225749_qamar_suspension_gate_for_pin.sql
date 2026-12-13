-- Deny parent PIN operations for suspended accounts even while an old JWT remains valid.
-- The shared private helper is called by verify_qamar_parent_pin and both live-session
-- request RPCs, so this check runs before PIN-attempt state or session rows are changed.

create or replace function private.qamar_check_parent_pin(
  p_owner_id uuid,
  p_profile_id uuid,
  p_pin text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_failed smallint;
  v_locked_until timestamptz;
  v_now timestamptz := clock_timestamp();
  v_matches boolean := false;
begin
  if p_owner_id is null or p_profile_id is null then
    return 'invalid';
  end if;

  if exists (
    select 1 from public.qamar_account_restrictions r
    where r.owner_id = p_owner_id
      and r.status = 'suspended'
      and (r.expires_at is null or r.expires_at > clock_timestamp())
  ) then
    raise exception using errcode = '42501', message = 'account_suspended';
  end if;

  select pc.parent_pin_hash into v_hash
  from public.qamar_parental_controls pc
  where pc.audience_profile_id = p_profile_id;
  if v_hash is null then
    return 'not_set';
  end if;

  insert into public.qamar_parent_pin_attempts(owner_id)
  values (p_owner_id)
  on conflict (owner_id) do nothing;

  select a.failed_attempts, a.locked_until
    into v_failed, v_locked_until
  from public.qamar_parent_pin_attempts a
  where a.owner_id = p_owner_id
  for update;

  v_now := clock_timestamp();
  if v_locked_until is not null and v_locked_until > v_now then
    return 'locked';
  end if;
  if v_locked_until is not null then
    v_failed := 0;
  end if;

  if p_pin is not null and p_pin ~ '^[0-9]{4,6}$' then
    v_matches := v_hash = extensions.crypt(p_pin, v_hash);
  end if;

  if v_matches then
    update public.qamar_parent_pin_attempts
    set failed_attempts = 0, locked_until = null, updated_at = v_now
    where owner_id = p_owner_id;
    return 'verified';
  end if;

  v_failed := least(coalesce(v_failed, 0) + 1, 5)::smallint;
  update public.qamar_parent_pin_attempts
  set failed_attempts = v_failed,
      locked_until = case when v_failed >= 5 then v_now + interval '15 minutes' else null end,
      updated_at = v_now
  where owner_id = p_owner_id;
  return case when v_failed >= 5 then 'locked' else 'invalid' end;
end;
$$;
revoke all on function private.qamar_check_parent_pin(uuid, uuid, text) from public, anon, authenticated, service_role;

-- A suspended parent must not be able to change the PIN while the old auth token exists.
create or replace function public.set_qamar_parent_pin(p_profile_id uuid, p_pin text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,6}$' then
    raise exception using errcode = '22023', message = 'invalid_parent_pin';
  end if;
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id and ap.profile_type = 'child';
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;
  if public.qamar_current_account_is_suspended() then
    raise exception using errcode = '42501', message = 'account_suspended';
  end if;
  insert into public.qamar_parental_controls (audience_profile_id, updated_by, parent_pin_hash)
  values (p_profile_id, (select auth.uid()), extensions.crypt(p_pin, extensions.gen_salt('bf')))
  on conflict (audience_profile_id) do update
    set parent_pin_hash = excluded.parent_pin_hash,
        updated_by = excluded.updated_by,
        updated_at = now();
end;
$$;

-- Guard the intended entry points and ensure the private helper remains inaccessible directly.
do $$
begin
  if has_function_privilege('authenticated', 'private.qamar_check_parent_pin(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'private.qamar_check_parent_pin(uuid,uuid,text)', 'EXECUTE') then
    raise exception 'private parent PIN helper must not be executable by client roles';
  end if;
  if position('account_suspended' in pg_get_functiondef('private.qamar_check_parent_pin(uuid,uuid,text)'::regprocedure)) = 0 then
    raise exception 'parent PIN helper suspension guard is missing';
  end if;
  if position('account_suspended' in pg_get_functiondef('public.set_qamar_parent_pin(uuid,text)'::regprocedure)) = 0 then
    raise exception 'set parent PIN suspension guard is missing';
  end if;
end;
$$;
