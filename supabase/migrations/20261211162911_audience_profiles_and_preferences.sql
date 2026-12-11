-- Qamar phase 1b: onboarding for adult viewers and children under a guardian account.
-- Store age bands and direct sensory preferences only; do not store diagnoses.

alter table public.profiles
  add column account_kind text not null default 'parent'
  check (account_kind in ('parent', 'adult'));

grant update (display_name, account_kind) on public.profiles to authenticated;

create table public.content_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  label_ar text not null,
  group_slug text not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_categories_slug_format check (slug ~ '^[a-z0-9_]+$'),
  constraint content_categories_label_length check (char_length(label_ar) between 1 and 80)
);

comment on table public.content_categories is 'Admin-maintained discovery categories. Viewer selections are preferences, not safety exclusions.';

create trigger content_categories_set_updated_at
before update on public.content_categories
for each row execute function public.set_updated_at();

insert into public.content_categories (slug, label_ar, group_slug, sort_order) values
  ('learning', 'التعلم', 'تعليم', 10),
  ('letters_numbers', 'الحروف والأرقام', 'تعليم', 20),
  ('science', 'العلوم', 'تعليم', 30),
  ('languages', 'اللغات', 'تعليم', 40),
  ('math', 'الحساب', 'تعليم', 50),
  ('general_knowledge', 'معلومات عامة', 'تعليم', 60),
  ('stories', 'القصص', 'ترفيه', 70),
  ('animation', 'الرسوم المتحركة', 'ترفيه', 80),
  ('educational_games', 'ألعاب تعليمية', 'ترفيه', 90),
  ('puzzles', 'الألغاز', 'ترفيه', 100),
  ('drawing', 'الرسم', 'مهارات', 110),
  ('reading', 'القراءة', 'مهارات', 120),
  ('creativity', 'الإبداع', 'مهارات', 130),
  ('sports', 'الرياضة', 'مهارات', 140),
  ('life_skills', 'المهارات الحياتية', 'مهارات', 150),
  ('positive_values', 'القيم والسلوك الإيجابي', 'قيم', 160)
on conflict (slug) do nothing;

alter table public.content_categories enable row level security;
revoke all on public.content_categories from anon, authenticated;
grant select (id, slug, label_ar, group_slug, sort_order) on public.content_categories to authenticated;
create policy "signed-in viewers can read active categories"
on public.content_categories
for select
to authenticated
using (is_active);

create table public.audience_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  profile_type text not null check (profile_type in ('adult', 'child')),
  display_name text not null check (char_length(display_name) between 1 and 80),
  age_band text not null check (age_band in ('3_5', '6_8', '9_12', '13_15', '16_17', '18_plus')),
  guardian_consent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint audience_profile_age_type check (
    (profile_type = 'adult' and age_band = '18_plus' and guardian_consent_at is null)
    or
    (profile_type = 'child' and age_band <> '18_plus' and guardian_consent_at is not null)
  )
);

create unique index audience_profiles_one_adult_per_owner
  on public.audience_profiles (owner_id)
  where profile_type = 'adult';
create index audience_profiles_owner_id_idx on public.audience_profiles (owner_id);

create trigger audience_profiles_set_updated_at
before update on public.audience_profiles
for each row execute function public.set_updated_at();

alter table public.audience_profiles enable row level security;
grant select, insert, update, delete on public.audience_profiles to authenticated;

create policy "owners can read their audience profiles"
on public.audience_profiles for select to authenticated
using (owner_id = (select auth.uid()));

create policy "parents or adults can create a permitted viewer profile"
on public.audience_profiles for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and ((profile_type = 'child' and p.account_kind = 'parent')
        or (profile_type = 'adult' and p.account_kind = 'adult'))
  )
);

create policy "owners can update their audience profiles"
on public.audience_profiles for update to authenticated
using (owner_id = (select auth.uid()))
with check (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and ((profile_type = 'child' and p.account_kind = 'parent')
        or (profile_type = 'adult' and p.account_kind = 'adult'))
  )
);

create policy "owners can delete their audience profiles"
on public.audience_profiles for delete to authenticated
using (owner_id = (select auth.uid()));

create table public.audience_preferences (
  audience_profile_id uuid primary key references public.audience_profiles (id) on delete cascade,
  languages text[] not null check (
    cardinality(languages) between 1 and 4
    and languages <@ array['ar', 'en', 'zh', 'tr']::text[]
  ),
  music_preference text not null check (music_preference in ('any', 'with_music', 'no_music', 'sound_effects_only', 'quiet_sounds')),
  content_source text not null default 'both' check (content_source in ('human', 'ai', 'both')),
  viewing_goal text not null default 'both' check (viewing_goal in ('learning', 'entertainment', 'both')),
  sensory_preferences text[] not null default '{}'
    check (sensory_preferences <@ array['reduce_flicker', 'reduce_fast_transitions', 'avoid_high_contrast', 'reduce_loud_sounds', 'calm_interface']::text[]),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger audience_preferences_set_updated_at
before update on public.audience_preferences
for each row execute function public.set_updated_at();

alter table public.audience_preferences enable row level security;
grant select, insert, update, delete on public.audience_preferences to authenticated;
create policy "owners can manage preferences for their audience profiles"
on public.audience_preferences for all to authenticated
using (exists (
  select 1 from public.audience_profiles ap
  where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
))
with check (exists (
  select 1 from public.audience_profiles ap
  where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
));

create table public.audience_category_preferences (
  audience_profile_id uuid not null references public.audience_profiles (id) on delete cascade,
  category_id uuid not null references public.content_categories (id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (audience_profile_id, category_id)
);

alter table public.audience_category_preferences enable row level security;
grant select, insert, delete on public.audience_category_preferences to authenticated;
create policy "owners can read chosen categories"
on public.audience_category_preferences for select to authenticated
using (exists (
  select 1 from public.audience_profiles ap
  where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
));
create policy "owners can choose active categories for their profiles"
on public.audience_category_preferences for insert to authenticated
with check (
  exists (
    select 1 from public.audience_profiles ap
    where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
  )
  and exists (
    select 1 from public.content_categories c
    where c.id = category_id and c.is_active
  )
);
create policy "owners can remove chosen categories"
on public.audience_category_preferences for delete to authenticated
using (exists (
  select 1 from public.audience_profiles ap
  where ap.id = audience_profile_id and ap.owner_id = (select auth.uid())
));
