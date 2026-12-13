-- Reuse one active watch session per audience profile across tabs/devices.
-- start_qamar_watch_session already locks the profile row, so this makes the
-- existing serialization lock enforce a single active session instead of merely
-- serializing concurrent inserts.
create or replace function public.start_qamar_watch_session(p_profile_id uuid)
returns table (
  session_id uuid,
  allowed boolean,
  remaining_seconds integer,
  daily_limit_minutes integer,
  bonus_minutes integer,
  seconds_watched integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_status record;
  v_session uuid;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if public.qamar_current_account_is_suspended() then
    raise exception using errcode = '42501', message = 'account_suspended';
  end if;

  -- This profile row serializes starts and heartbeats across all tabs/devices.
  select ap.owner_id into v_owner
  from public.audience_profiles ap
  where ap.id = p_profile_id
  for update;
  if v_owner is null or v_owner <> (select auth.uid()) then
    raise exception using errcode = '42501', message = 'audience_profile_not_owned';
  end if;

  -- Close abandoned sessions before selecting the one reusable active session.
  update public.qamar_watch_sessions ws
  set ended_at = clock_timestamp()
  where ws.audience_profile_id = p_profile_id
    and ws.ended_at is null
    and ws.last_seen_at < clock_timestamp() - interval '2 hours';

  select * into v_status from private.qamar_watch_status(p_profile_id);
  if v_status.remaining_seconds is not null and v_status.remaining_seconds <= 0 then
    update public.qamar_watch_sessions ws
    set ended_at = clock_timestamp()
    where ws.audience_profile_id = p_profile_id and ws.ended_at is null;
    return query
      select null::uuid, false, 0, v_status.daily_limit_minutes,
             v_status.bonus_minutes, v_status.seconds_watched;
    return;
  end if;

  select ws.id into v_session
  from public.qamar_watch_sessions ws
  where ws.audience_profile_id = p_profile_id
    and ws.ended_at is null
  order by ws.last_seen_at desc, ws.started_at desc, ws.id
  limit 1
  for update;

  if v_session is null then
    insert into public.qamar_watch_sessions (audience_profile_id)
    values (p_profile_id)
    returning id into v_session;
  else
    -- Heal legacy duplicates left by earlier versions while preserving the
    -- freshest active session for tabs that already hold its identifier.
    update public.qamar_watch_sessions ws
    set ended_at = clock_timestamp()
    where ws.audience_profile_id = p_profile_id
      and ws.ended_at is null
      and ws.id <> v_session;
  end if;

  return query
    select v_session, true, v_status.remaining_seconds, v_status.daily_limit_minutes,
           v_status.bonus_minutes, v_status.seconds_watched;
end;
$$;

revoke all on function public.start_qamar_watch_session(uuid) from public, anon;
grant execute on function public.start_qamar_watch_session(uuid) to authenticated;

-- Guard the security boundary and the active-session reuse code after replacement.
do $$
begin
  if has_function_privilege('anon', 'public.start_qamar_watch_session(uuid)', 'EXECUTE') then
    raise exception 'anonymous execution of watch-session start must remain revoked';
  end if;
  if not has_function_privilege('authenticated', 'public.start_qamar_watch_session(uuid)', 'EXECUTE') then
    raise exception 'authenticated watch-session start grant is missing';
  end if;
  if position('ws.ended_at is null' in lower(pg_get_functiondef('public.start_qamar_watch_session(uuid)'::regprocedure))) = 0 then
    raise exception 'active watch-session reuse logic is missing';
  end if;
end;
$$;
