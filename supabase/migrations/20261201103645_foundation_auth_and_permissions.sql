-- Migration 2: Global Institute Authentication & Permission Catalog
-- Sequence (01-foundation.md §16):
--   1. institute_auth
--   2. institute_auth_sessions
--   3. institute_permissions

-- 1. institute_auth: Global authentication identity for institute CRM users.
create table public.institute_auth (
  id uuid primary key default gen_random_uuid(),
  email text null,
  phone text null,
  password_hash text not null,
  email_verified_at timestamptz null,
  phone_verified_at timestamptz null,
  status text not null default 'pending',
  last_login_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_institute_auth_email unique (email),
  constraint uq_institute_auth_phone unique (phone),
  constraint chk_institute_auth_identifier_present check (email is not null or phone is not null),
  constraint chk_institute_auth_email_normalized check (
    email is null or (btrim(email) <> '' and email = lower(btrim(email)))
  ),
  constraint chk_institute_auth_phone_normalized check (
    phone is null or (btrim(phone) <> '' and phone = btrim(phone))
  ),
  constraint chk_institute_auth_password_hash_nonempty check (btrim(password_hash) <> ''),
  constraint chk_institute_auth_status check (status in ('pending', 'active', 'disabled'))
);

create trigger trg_institute_auth_set_updated_at
  before update on public.institute_auth
  for each row
  execute function private.set_updated_at();

-- 2. institute_auth_sessions: Persistent, revocable institute authentication sessions.
create table public.institute_auth_sessions (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null,
  refresh_token_hash text not null,
  ip_address inet null,
  user_agent text null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz null,

  constraint fk_institute_auth_sessions_auth
    foreign key (auth_id) references public.institute_auth (id) on delete cascade,
  constraint uq_institute_auth_sessions_refresh_token_hash unique (refresh_token_hash),
  constraint chk_institute_auth_sessions_refresh_token_nonempty check (btrim(refresh_token_hash) <> ''),
  constraint chk_institute_auth_sessions_expires_after_created check (expires_at > created_at)
);

create index idx_institute_auth_sessions_auth_expires
  on public.institute_auth_sessions (auth_id, expires_at);

create index idx_institute_auth_sessions_expires_at
  on public.institute_auth_sessions (expires_at);

-- 3. institute_permissions: Global catalog of available institute permissions.
create table public.institute_permissions (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  module text not null,
  description text null,

  constraint uq_institute_permissions_key unique (key),
  constraint chk_institute_permissions_key_format check (
    btrim(key) <> ''
    and key = lower(btrim(key))
    and key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$'
  ),
  constraint chk_institute_permissions_module_format check (
    btrim(module) <> '' and module = lower(btrim(module))
  )
);

create index idx_institute_permissions_module
  on public.institute_permissions (module);
