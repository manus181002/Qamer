-- Fix the missing column grants that made onboarding fail while evaluating its RLS policies.
grant select (account_kind) on public.profiles to authenticated;
grant select (is_active) on public.content_categories to authenticated;

-- Admin-managed onboarding choice groups. Core safeguards (age bands and guardian consent)
-- remain fixed in the onboarding flow and cannot be replaced by these configurable fields.
create table public.onboarding_choice_groups (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9_]{1,64}$'),
  label_ar text not null check (char_length(label_ar) between 1 and 80),
  input_type text not null default 'multiple' check (input_type in ('single', 'multiple')),
  is_required boolean not null default false,
  options jsonb not null check (
    jsonb_typeof(options) = 'array'
    and jsonb_array_length(options) between 1 and 40
  ),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.onboarding_choice_groups is
  'Admin-managed optional or required content-preference fields. Does not replace fixed age or guardian-consent safeguards.';

create trigger onboarding_choice_groups_set_updated_at
before update on public.onboarding_choice_groups
for each row execute function public.set_updated_at();

alter table public.onboarding_choice_groups enable row level security;
revoke all on public.onboarding_choice_groups from anon, authenticated;
grant select, insert, update on public.onboarding_choice_groups to authenticated;

create policy "viewers can read active onboarding choice groups"
on public.onboarding_choice_groups
for select to authenticated
using (is_active or public.is_qamar_admin());

create policy "admins can create onboarding choice groups"
on public.onboarding_choice_groups
for insert to authenticated
with check (public.is_qamar_admin());

create policy "admins can update onboarding choice groups"
on public.onboarding_choice_groups
for update to authenticated
using (public.is_qamar_admin())
with check (public.is_qamar_admin());

create table public.audience_choice_answers (
  audience_profile_id uuid not null references public.audience_profiles (id) on delete cascade,
  group_id uuid not null references public.onboarding_choice_groups (id) on delete cascade,
  option_ids uuid[] not null check (cardinality(option_ids) between 1 and 40),
  updated_at timestamptz not null default now(),
  primary key (audience_profile_id, group_id)
);

comment on table public.audience_choice_answers is
  'Private selections for admin-managed onboarding choice groups; writes go through a validating RPC.';

alter table public.audience_choice_answers enable row level security;
revoke all on public.audience_choice_answers from anon, authenticated;
grant select on public.audience_choice_answers to authenticated;

create policy "owners can read their custom choice answers"
on public.audience_choice_answers
for select to authenticated
using (exists (
  select 1 from public.audience_profiles ap
  where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
));

create or replace function public.save_audience_choice_answers(
  p_audience_profile_id uuid,
  p_answers jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group record;
  v_answer record;
  v_group_id uuid;
  v_value jsonb;
  v_answer_count integer;
  v_distinct_count integer;
  v_matching_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if jsonb_typeof(p_answers) is distinct from 'object' then
    raise exception 'invalid_choice_answers' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.audience_profiles ap
    where ap.id = p_audience_profile_id and ap.owner_id = (select auth.uid())
  ) then
    raise exception 'audience_profile_not_owned' using errcode = '42501';
  end if;

  -- Every currently required active group must have at least one answer.
  for v_group in
    select g.id from public.onboarding_choice_groups g
    where g.is_active and g.is_required
  loop
    v_value := p_answers -> v_group.id::text;
    if jsonb_typeof(v_value) is distinct from 'array' then
      raise exception 'required_choice_missing' using errcode = '22023';
    end if;
    if jsonb_array_length(v_value) = 0 then
      raise exception 'required_choice_missing' using errcode = '22023';
    end if;
  end loop;

  -- Reject inactive/unknown groups, malformed arrays, duplicates, and stale options.
  for v_answer in select key, value from jsonb_each(p_answers)
  loop
    begin
      v_group_id := v_answer.key::uuid;
    exception when invalid_text_representation then
      raise exception 'invalid_choice_group' using errcode = '22023';
    end;

    select g.id, g.input_type, g.options
    into v_group
    from public.onboarding_choice_groups g
    where g.id = v_group_id and g.is_active;
    if not found then
      raise exception 'invalid_choice_group' using errcode = '22023';
    end if;

    if jsonb_typeof(v_answer.value) is distinct from 'array' then
      raise exception 'invalid_choice_options' using errcode = '22023';
    end if;

    v_answer_count := jsonb_array_length(v_answer.value);
    if v_answer_count = 0 then
      continue;
    end if;
    if v_answer_count > 40 or (v_group.input_type = 'single' and v_answer_count <> 1) then
      raise exception 'invalid_choice_count' using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_array_elements_text(v_answer.value) as selected(value)
      where selected.value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
      raise exception 'invalid_choice_option_id' using errcode = '22023';
    end if;

    select count(distinct selected.value)::integer
    into v_distinct_count
    from jsonb_array_elements_text(v_answer.value) as selected(value);
    if v_distinct_count <> v_answer_count then
      raise exception 'duplicate_choice_option' using errcode = '22023';
    end if;

    select count(*)::integer
    into v_matching_count
    from jsonb_array_elements(v_group.options) as option_row(value)
    where option_row.value ->> 'id' in (
      select jsonb_array_elements_text(v_answer.value)
    );
    if v_matching_count <> v_answer_count then
      raise exception 'invalid_choice_option' using errcode = '22023';
    end if;
  end loop;

  delete from public.audience_choice_answers
  where audience_profile_id = p_audience_profile_id;

  insert into public.audience_choice_answers (audience_profile_id, group_id, option_ids)
  select
    p_audience_profile_id,
    answer.key::uuid,
    array(
      select selected.value::uuid
      from jsonb_array_elements_text(answer.value) as selected(value)
    )
  from jsonb_each(p_answers) as answer(key, value)
  where jsonb_array_length(answer.value) > 0;
end;
$$;

revoke all on function public.save_audience_choice_answers(uuid, jsonb) from public, anon;
grant execute on function public.save_audience_choice_answers(uuid, jsonb) to authenticated;
