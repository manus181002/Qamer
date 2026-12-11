-- Use a character class for the literal plus sign to avoid SQL/regex escaping ambiguity.
alter table public.phone_access_requests
  drop constraint if exists phone_access_requests_phone_e164_check;

alter table public.phone_access_requests
  add constraint phone_access_requests_phone_e164_check
  check (phone_e164 ~ '^[+][1-9][0-9]{7,14}$');
