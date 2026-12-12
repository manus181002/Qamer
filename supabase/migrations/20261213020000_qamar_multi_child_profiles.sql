-- Qamar: a signed-in owner can manage one adult profile plus any number of
-- child profiles. The previous insert/update policies required the account to
-- already be marked as "parent" or "adult", which blocked an adult account from
-- adding a supervised child profile. Ownership is the only requirement now;
-- table constraints still enforce guardian consent and age/type consistency.

drop policy if exists "parents or adults can create a permitted viewer profile" on public.audience_profiles;
drop policy if exists "owners can create viewer profiles" on public.audience_profiles;

create policy "owners can create viewer profiles"
on public.audience_profiles for insert to authenticated
with check (owner_id = (select auth.uid()));

drop policy if exists "owners can update their audience profiles" on public.audience_profiles;

create policy "owners can update their audience profiles"
on public.audience_profiles for update to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));
