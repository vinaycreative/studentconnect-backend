-- Keep the one-way activation token hash after use so the public status endpoint
-- can explain that a link was already consumed without retaining the raw token.
alter table public.institute_auth
  add column if not exists activation_token_state text not null default 'pending';

alter table public.institute_auth
  drop constraint if exists chk_institute_auth_activation_token_state;

alter table public.institute_auth
  add constraint chk_institute_auth_activation_token_state
  check (activation_token_state in ('pending', 'consumed'));

create index if not exists idx_institute_auth_activation_token_state
  on public.institute_auth (activation_token_state);
