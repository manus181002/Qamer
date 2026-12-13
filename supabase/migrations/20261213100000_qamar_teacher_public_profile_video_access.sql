-- Public, administrator-approved teacher profile details.
-- Teachers continue to use the normal video submission RPC; every video remains pending_review.
alter table public.qamar_teacher_profiles
  add column if not exists experience_years integer not null default 0,
  add column if not exists teaching_method text,
  add column if not exists certifications text;

alter table public.qamar_teacher_profiles
  drop constraint if exists qamar_teacher_experience_years_check;
alter table public.qamar_teacher_profiles
  add constraint qamar_teacher_experience_years_check
  check (experience_years between 0 and 60);

alter table public.qamar_teacher_profiles
  drop constraint if exists qamar_teacher_teaching_method_length;
alter table public.qamar_teacher_profiles
  add constraint qamar_teacher_teaching_method_length
  check (teaching_method is null or char_length(teaching_method) <= 500);

alter table public.qamar_teacher_profiles
  drop constraint if exists qamar_teacher_certifications_length;
alter table public.qamar_teacher_profiles
  add constraint qamar_teacher_certifications_length
  check (certifications is null or char_length(certifications) <= 500);

-- Keep teacher-authored public fields writable only by the owner; verification remains admin-controlled.
grant update (display_name, bio, avatar_path, subjects, languages, is_available, experience_years, teaching_method, certifications)
  on public.qamar_teacher_profiles to authenticated;

-- Approved course rows are already readable through the existing RLS policy. This index keeps profile pages fast.
create index if not exists qamar_teacher_courses_teacher_approved_idx
  on public.qamar_teacher_courses(teacher_id, status, created_at desc);
