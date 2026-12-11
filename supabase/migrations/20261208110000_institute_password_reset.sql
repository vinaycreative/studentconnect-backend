alter table public.institute_auth
  add column if not exists password_reset_token_hash text null,
  add column if not exists password_reset_token_expires_at timestamptz null,
  add column if not exists password_reset_requested_at timestamptz null,
  add column if not exists password_reset_token_state text not null default 'pending';

alter table public.institute_auth
  add constraint chk_institute_auth_password_reset_token_state
  check (password_reset_token_state in ('pending', 'consumed'));

create unique index if not exists uq_institute_auth_password_reset_token_hash
  on public.institute_auth (password_reset_token_hash)
  where password_reset_token_hash is not null;

alter table public.institute_auth
  drop constraint if exists chk_institute_auth_password_reset_token_pair;

alter table public.institute_auth
  add constraint chk_institute_auth_password_reset_token_pair
  check (
    (password_reset_token_hash is null and password_reset_token_expires_at is null)
    or (
      password_reset_token_hash is not null
      and btrim(password_reset_token_hash) <> ''
      and password_reset_token_expires_at is not null
    )
  );
