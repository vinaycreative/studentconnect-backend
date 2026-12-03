-- Migration 8: Platform Authentication & RBAC (07-platform.md Part A)
-- Authority: docs/database/07-platform.md, docs/DECISIONS.md (DEC-2026-002, DEC-2026-006, DEC-2026-009)
-- Sequence (07-platform.md §31):
--   1. platform_auth
--   2. platform_auth_sessions
--   3. platform_roles
--   4. platform_permissions
--   5. platform_role_permissions
--   6. platform_auth_roles

-- ---------------------------------------------------------------------------
-- 1. platform_auth: Independent authentication & profile for internal staff
-- ---------------------------------------------------------------------------
create table public.platform_auth (
  id uuid primary key default gen_random_uuid(),
  first_name text not null,
  last_name text null,
  email text not null,
  phone text null,
  password_hash text null,
  avatar_url text null,
  email_verified_at timestamptz null,
  mfa_secret_encrypted text null,
  mfa_enabled_at timestamptz null,
  activation_token_hash text null,
  activation_token_expires_at timestamptz null,
  activation_sent_at timestamptz null,
  status text not null default 'pending',
  last_login_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_platform_auth_email unique (email),
  constraint chk_platform_auth_first_name_nonempty check (btrim(first_name) <> ''),
  constraint chk_platform_auth_email_normalized check (
    btrim(email) <> '' and email = lower(btrim(email))
  ),
  constraint chk_platform_auth_phone_normalized check (
    phone is null or (btrim(phone) <> '' and phone = btrim(phone))
  ),
  constraint chk_platform_auth_password_hash_nonempty check (
    password_hash is null or btrim(password_hash) <> ''
  ),
  constraint chk_platform_auth_status check (status in ('pending', 'active', 'disabled')),
  constraint chk_platform_auth_mfa_pair check (
    (mfa_secret_encrypted is null and mfa_enabled_at is null)
    or (mfa_secret_encrypted is not null and btrim(mfa_secret_encrypted) <> '')
  ),
  constraint chk_platform_auth_activation_token_pair check (
    (activation_token_hash is null and activation_token_expires_at is null)
    or (
      activation_token_hash is not null
      and btrim(activation_token_hash) <> ''
      and activation_token_expires_at is not null
    )
  ),
  constraint chk_platform_auth_active_requirements check (
    status <> 'active'
    or (
      password_hash is not null
      and btrim(password_hash) <> ''
      and email_verified_at is not null
      and mfa_secret_encrypted is not null
      and mfa_enabled_at is not null
    )
  )
);

create index idx_platform_auth_status
  on public.platform_auth (status);

create unique index uq_platform_auth_activation_token_hash
  on public.platform_auth (activation_token_hash)
  where activation_token_hash is not null;

create trigger trg_platform_auth_set_updated_at
  before update on public.platform_auth
  for each row
  execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. platform_auth_sessions: Persistent, revocable internal auth sessions
-- ---------------------------------------------------------------------------
create table public.platform_auth_sessions (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null,
  refresh_token_hash text not null,
  ip_address inet null,
  user_agent text null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz null,

  constraint fk_platform_auth_sessions_auth
    foreign key (auth_id) references public.platform_auth (id) on delete cascade,
  constraint uq_platform_auth_sessions_refresh_token_hash unique (refresh_token_hash),
  constraint chk_platform_auth_sessions_refresh_token_nonempty check (btrim(refresh_token_hash) <> ''),
  constraint chk_platform_auth_sessions_expires_after_created check (expires_at > created_at)
);

create index idx_platform_auth_sessions_auth_expires
  on public.platform_auth_sessions (auth_id, expires_at);

create index idx_platform_auth_sessions_expires_at
  on public.platform_auth_sessions (expires_at);

-- ---------------------------------------------------------------------------
-- 3. platform_roles: Configurable internal platform authorization roles
-- ---------------------------------------------------------------------------
create table public.platform_roles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  system_key text null,
  description text null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_platform_roles_name unique (name),
  constraint uq_platform_roles_system_key unique (system_key),
  constraint chk_platform_roles_name_nonempty check (btrim(name) <> ''),
  constraint chk_platform_roles_system_key_format check (
    system_key is null or (btrim(system_key) <> '' and system_key = lower(btrim(system_key)))
  ),
  constraint chk_platform_roles_status check (status in ('active', 'inactive', 'archived')),
  constraint chk_platform_roles_super_admin_active check (
    system_key is distinct from 'super_admin' or status = 'active'
  )
);

create unique index uq_platform_roles_normalized_name
  on public.platform_roles (lower(btrim(name)));

create index idx_platform_roles_status
  on public.platform_roles (status);

create trigger trg_platform_roles_set_updated_at
  before update on public.platform_roles
  for each row
  execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. platform_permissions: Global catalog of internal platform capabilities
-- ---------------------------------------------------------------------------
create table public.platform_permissions (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  module text not null,
  description text null,

  constraint uq_platform_permissions_key unique (key),
  constraint chk_platform_permissions_key_format check (
    btrim(key) <> ''
    and key = lower(btrim(key))
    and key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$'
  ),
  constraint chk_platform_permissions_module_format check (
    btrim(module) <> '' and module = lower(btrim(module))
  )
);

create index idx_platform_permissions_module
  on public.platform_permissions (module);

-- ---------------------------------------------------------------------------
-- 5. platform_role_permissions: Role-to-permission assignments
-- ---------------------------------------------------------------------------
create table public.platform_role_permissions (
  role_id uuid not null,
  permission_id uuid not null,

  constraint pk_platform_role_permissions primary key (role_id, permission_id),
  constraint fk_platform_role_permissions_role
    foreign key (role_id) references public.platform_roles (id) on delete cascade,
  constraint fk_platform_role_permissions_permission
    foreign key (permission_id) references public.platform_permissions (id) on delete restrict
);

create index idx_platform_role_permissions_permission_id
  on public.platform_role_permissions (permission_id);

-- ---------------------------------------------------------------------------
-- 6. platform_auth_roles: Internal account-to-role assignments
-- ---------------------------------------------------------------------------
create table public.platform_auth_roles (
  auth_id uuid not null,
  role_id uuid not null,

  constraint pk_platform_auth_roles primary key (auth_id, role_id),
  constraint fk_platform_auth_roles_auth
    foreign key (auth_id) references public.platform_auth (id) on delete cascade,
  constraint fk_platform_auth_roles_role
    foreign key (role_id) references public.platform_roles (id) on delete restrict
);

create index idx_platform_auth_roles_role_id
  on public.platform_auth_roles (role_id);

-- ---------------------------------------------------------------------------
-- 7. Protected System-Role & Super-Admin Availability Safeguards
-- ---------------------------------------------------------------------------
create or replace function private.protect_platform_system_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.system_key is not null then
      raise exception 'SYSTEM_ROLE_PROTECTED: System platform roles cannot be deleted'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if old.system_key is not null then
    if new.system_key is distinct from old.system_key then
      raise exception 'SYSTEM_ROLE_PROTECTED: System role key cannot be modified'
        using errcode = '42501';
    end if;
    if new.status = 'archived' then
      raise exception 'SYSTEM_ROLE_PROTECTED: System platform roles cannot be archived'
        using errcode = '42501';
    end if;
  elsif new.system_key is not null then
    raise exception 'SYSTEM_ROLE_PROTECTED: Custom roles cannot be assigned a system key'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.protect_platform_system_role() from public, anon, authenticated;

create trigger trg_platform_roles_protect_system
  before update or delete on public.platform_roles
  for each row
  execute function private.protect_platform_system_role();

create or replace function private.protect_super_admin_core_permissions()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_super_admin boolean;
  v_perm_key text;
begin
  select exists (
    select 1 from public.platform_roles r
    where r.id = old.role_id
      and r.system_key = 'super_admin'
  ) into v_is_super_admin;

  if v_is_super_admin then
    select p.key into v_perm_key
    from public.platform_permissions p
    where p.id = old.permission_id;

    if v_perm_key in ('platform.auth.manage', 'platform.roles.manage') then
      raise exception 'SUPER_ADMIN_PERMISSION_PROTECTED: Core super_admin permissions cannot be revoked'
        using errcode = '42501';
    end if;
  end if;

  return old;
end;
$$;

revoke all on function private.protect_super_admin_core_permissions() from public, anon, authenticated;

create trigger trg_platform_role_permissions_protect_super_admin
  before delete on public.platform_role_permissions
  for each row
  execute function private.protect_super_admin_core_permissions();

create or replace function private.protect_last_active_super_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_super_admin_role_id uuid;
  v_other_active_count integer;
  v_was_active_super_admin boolean;
begin
  select r.id into v_super_admin_role_id
  from public.platform_roles r
  where r.system_key = 'super_admin';

  if v_super_admin_role_id is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  if tg_table_name = 'platform_auth_roles' then
    if old.role_id = v_super_admin_role_id then
      select exists (
        select 1 from public.platform_auth a
        where a.id = old.auth_id
          and a.status = 'active'
      ) into v_was_active_super_admin;

      if v_was_active_super_admin then
        select count(*)::integer into v_other_active_count
        from public.platform_auth_roles ar
        inner join public.platform_auth a on a.id = ar.auth_id
        where ar.role_id = v_super_admin_role_id
          and a.status = 'active'
          and a.id <> old.auth_id;

        if v_other_active_count = 0 then
          raise exception 'LAST_ACTIVE_SUPER_ADMIN_REQUIRED: Cannot remove super_admin from the last active super administrator'
            using errcode = '42501';
        end if;
      end if;
    end if;
    return old;
  end if;

  if tg_table_name = 'platform_auth' and old.status = 'active' and new.status <> 'active' then
    select exists (
      select 1 from public.platform_auth_roles ar
      where ar.auth_id = old.id
        and ar.role_id = v_super_admin_role_id
    ) into v_was_active_super_admin;

    if v_was_active_super_admin then
      select count(*)::integer into v_other_active_count
      from public.platform_auth_roles ar
      inner join public.platform_auth a on a.id = ar.auth_id
      where ar.role_id = v_super_admin_role_id
        and a.status = 'active'
        and a.id <> old.id;

      if v_other_active_count = 0 then
        raise exception 'LAST_ACTIVE_SUPER_ADMIN_REQUIRED: Cannot disable the last active super administrator'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.protect_last_active_super_admin() from public, anon, authenticated;

create trigger trg_platform_auth_roles_protect_last_super_admin
  before delete on public.platform_auth_roles
  for each row
  execute function private.protect_last_active_super_admin();

create trigger trg_platform_auth_protect_last_super_admin
  before update on public.platform_auth
  for each row
  execute function private.protect_last_active_super_admin();

-- ---------------------------------------------------------------------------
-- 8. Non-exposed RLS Helper Functions (private schema)
-- ---------------------------------------------------------------------------
create or replace function private.current_platform_auth_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from public.platform_auth a
  where a.id = (select auth.uid())
    and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'platform'
    and a.status = 'active'
    and a.email_verified_at is not null
    and a.mfa_enabled_at is not null;
$$;

create or replace function private.has_platform_permission(p_permission_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_auth a
    inner join public.platform_auth_roles ar
      on ar.auth_id = a.id
    inner join public.platform_roles r
      on r.id = ar.role_id
    inner join public.platform_role_permissions rp
      on rp.role_id = r.id
    inner join public.platform_permissions p
      on p.id = rp.permission_id
    where a.id = (select auth.uid())
      and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'platform'
      and a.status = 'active'
      and a.email_verified_at is not null
      and a.mfa_enabled_at is not null
      and r.status = 'active'
      and p.key = p_permission_key
  );
$$;

revoke all on function private.current_platform_auth_id() from public, anon;
revoke all on function private.has_platform_permission(text) from public, anon;

grant execute on function private.current_platform_auth_id() to authenticated, service_role;
grant execute on function private.has_platform_permission(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Enable RLS & Apply Least-Privilege Grants (Zero Anon Access)
-- ---------------------------------------------------------------------------
alter table public.platform_auth enable row level security;
alter table public.platform_auth_sessions enable row level security;
alter table public.platform_roles enable row level security;
alter table public.platform_permissions enable row level security;
alter table public.platform_role_permissions enable row level security;
alter table public.platform_auth_roles enable row level security;

revoke all on table
  public.platform_auth,
  public.platform_auth_sessions,
  public.platform_roles,
  public.platform_permissions,
  public.platform_role_permissions,
  public.platform_auth_roles
from public, anon, authenticated;

-- Sensitive credential, activation token, MFA secret, and refresh hashes are never selectable by authenticated clients.
grant select (
  id, first_name, last_name, email, phone, avatar_url,
  email_verified_at, mfa_enabled_at, status, last_login_at, created_at, updated_at
) on table public.platform_auth to authenticated;

grant select (
  id, auth_id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at
) on table public.platform_auth_sessions to authenticated;

grant select on table public.platform_permissions to authenticated;
grant select, insert, update on table public.platform_roles to authenticated;
grant select, insert, delete on table public.platform_role_permissions to authenticated;
grant select, insert, delete on table public.platform_auth_roles to authenticated;

grant all on table
  public.platform_auth,
  public.platform_auth_sessions,
  public.platform_roles,
  public.platform_permissions,
  public.platform_role_permissions,
  public.platform_auth_roles
to service_role;

-- ---------------------------------------------------------------------------
-- 10. Row Level Security Policies
-- ---------------------------------------------------------------------------
create policy platform_auth_select_own_or_authorized
  on public.platform_auth
  for select
  to authenticated
  using (
    id = (select private.current_platform_auth_id())
    or (select private.has_platform_permission('platform.auth.manage'))
  );

create policy platform_auth_sessions_select_own
  on public.platform_auth_sessions
  for select
  to authenticated
  using (auth_id = (select private.current_platform_auth_id()));

create policy platform_permissions_select_platform
  on public.platform_permissions
  for select
  to authenticated
  using ((select private.current_platform_auth_id()) is not null);

create policy platform_roles_select_platform
  on public.platform_roles
  for select
  to authenticated
  using ((select private.current_platform_auth_id()) is not null);

create policy platform_roles_insert_authorized
  on public.platform_roles
  for insert
  to authenticated
  with check ((select private.has_platform_permission('platform.roles.manage')));

create policy platform_roles_update_authorized
  on public.platform_roles
  for update
  to authenticated
  using ((select private.has_platform_permission('platform.roles.manage')))
  with check ((select private.has_platform_permission('platform.roles.manage')));

create policy platform_role_permissions_select_platform
  on public.platform_role_permissions
  for select
  to authenticated
  using ((select private.current_platform_auth_id()) is not null);

create policy platform_role_permissions_insert_authorized
  on public.platform_role_permissions
  for insert
  to authenticated
  with check ((select private.has_platform_permission('platform.roles.manage')));

create policy platform_role_permissions_delete_authorized
  on public.platform_role_permissions
  for delete
  to authenticated
  using ((select private.has_platform_permission('platform.roles.manage')));

create policy platform_auth_roles_select_own_or_authorized
  on public.platform_auth_roles
  for select
  to authenticated
  using (
    auth_id = (select private.current_platform_auth_id())
    or (select private.has_platform_permission('platform.auth.manage'))
    or (select private.has_platform_permission('platform.roles.manage'))
  );

create policy platform_auth_roles_insert_authorized
  on public.platform_auth_roles
  for insert
  to authenticated
  with check (
    (select private.has_platform_permission('platform.auth.manage'))
    or (select private.has_platform_permission('platform.roles.manage'))
  );

create policy platform_auth_roles_delete_authorized
  on public.platform_auth_roles
  for delete
  to authenticated
  using (
    (select private.has_platform_permission('platform.auth.manage'))
    or (select private.has_platform_permission('platform.roles.manage'))
  );

-- ---------------------------------------------------------------------------
-- 11. Atomic RBAC & Controlled Provisioning RPCs (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.create_platform_account(
  p_first_name text,
  p_last_name text,
  p_email text,
  p_phone text,
  p_role_ids uuid[],
  p_activation_token_hash text,
  p_activation_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth public.platform_auth%rowtype;
  v_distinct_role_ids uuid[];
  v_active_role_count integer;
begin
  select coalesce(array_agg(distinct r_id), '{}'::uuid[])
    into v_distinct_role_ids
  from unnest(coalesce(p_role_ids, '{}'::uuid[])) as r_id;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) = 0 then
    raise exception 'ROLE_REQUIRED: At least one active platform role is required'
      using errcode = '22023';
  end if;

  select count(*)::integer into v_active_role_count
  from public.platform_roles r
  where r.id = any(v_distinct_role_ids)
    and r.status = 'active';

  if v_active_role_count <> array_length(v_distinct_role_ids, 1) then
    raise exception 'INVALID_PLATFORM_ROLE: One or more roles do not exist or are not active'
      using errcode = '23503';
  end if;

  insert into public.platform_auth (
    first_name,
    last_name,
    email,
    phone,
    password_hash,
    status,
    activation_token_hash,
    activation_token_expires_at,
    activation_sent_at
  ) values (
    btrim(p_first_name),
    nullif(btrim(p_last_name), ''),
    lower(btrim(p_email)),
    nullif(btrim(p_phone), ''),
    null,
    'pending',
    p_activation_token_hash,
    p_activation_expires_at,
    now()
  )
  returning * into v_auth;

  insert into public.platform_auth_roles (auth_id, role_id)
  select v_auth.id, r_id
  from unnest(v_distinct_role_ids) as r_id;

  return jsonb_build_object(
    'id', v_auth.id,
    'first_name', v_auth.first_name,
    'last_name', v_auth.last_name,
    'email', v_auth.email,
    'phone', v_auth.phone,
    'avatar_url', v_auth.avatar_url,
    'email_verified_at', v_auth.email_verified_at,
    'mfa_enabled_at', v_auth.mfa_enabled_at,
    'status', v_auth.status,
    'last_login_at', v_auth.last_login_at,
    'created_at', v_auth.created_at,
    'updated_at', v_auth.updated_at
  );
end;
$$;

revoke all on function public.create_platform_account(
  text, text, text, text, uuid[], text, timestamptz
) from public, anon, authenticated;

grant execute on function public.create_platform_account(
  text, text, text, text, uuid[], text, timestamptz
) to service_role;

create or replace function public.set_platform_role_permissions(
  p_role_id uuid,
  p_permission_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_distinct_ids uuid[];
  v_found_count integer;
begin
  perform 1 from public.platform_roles r where r.id = p_role_id for update;
  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(distinct p_id), '{}'::uuid[])
    into v_distinct_ids
  from unnest(coalesce(p_permission_ids, '{}'::uuid[])) as p_id;

  if coalesce(array_length(v_distinct_ids, 1), 0) > 0 then
    select count(*)::integer into v_found_count
    from public.platform_permissions p
    where p.id = any(v_distinct_ids);

    if v_found_count <> array_length(v_distinct_ids, 1) then
      raise exception 'INVALID_PERMISSION_ID' using errcode = '23503';
    end if;
  end if;

  delete from public.platform_role_permissions rp
  where rp.role_id = p_role_id
    and not (rp.permission_id = any(v_distinct_ids));

  insert into public.platform_role_permissions (role_id, permission_id)
  select p_role_id, p_id
  from unnest(v_distinct_ids) as p_id
  on conflict (role_id, permission_id) do nothing;
end;
$$;

revoke all on function public.set_platform_role_permissions(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.set_platform_role_permissions(uuid, uuid[]) to service_role;

create or replace function public.set_platform_auth_roles(
  p_auth_id uuid,
  p_role_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_distinct_ids uuid[];
  v_active_count integer;
begin
  perform 1 from public.platform_auth a where a.id = p_auth_id for update;
  if not found then
    raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(distinct r_id), '{}'::uuid[])
    into v_distinct_ids
  from unnest(coalesce(p_role_ids, '{}'::uuid[])) as r_id;

  if coalesce(array_length(v_distinct_ids, 1), 0) > 0 then
    select count(*)::integer into v_active_count
    from public.platform_roles r
    where r.id = any(v_distinct_ids)
      and r.status = 'active';

    if v_active_count <> array_length(v_distinct_ids, 1) then
      raise exception 'INVALID_PLATFORM_ROLE' using errcode = '23503';
    end if;
  end if;

  delete from public.platform_auth_roles ar
  where ar.auth_id = p_auth_id
    and not (ar.role_id = any(v_distinct_ids));

  insert into public.platform_auth_roles (auth_id, role_id)
  select p_auth_id, r_id
  from unnest(v_distinct_ids) as r_id
  on conflict (auth_id, role_id) do nothing;
end;
$$;

revoke all on function public.set_platform_auth_roles(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.set_platform_auth_roles(uuid, uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 12. Initial Seed: Permissions, Predefined Roles, & Pre-configured Pending Superadmin
-- ---------------------------------------------------------------------------
insert into public.platform_permissions (key, module, description)
values
  ('platform.auth.manage', 'platform', 'Provision, view, and manage internal platform accounts and role assignments'),
  ('platform.roles.manage', 'platform', 'Create, update, and configure internal platform roles and permissions')
on conflict (key) do nothing;

insert into public.platform_roles (name, system_key, description, status)
values
  ('Super Administrator', 'super_admin', 'Full internal platform administration access', 'active'),
  ('Sales & Onboarding', 'sales', 'Customer onboarding and commercial sales operations', 'active'),
  ('Customer Support', 'support', 'Customer support tickets and assisted troubleshooting', 'active'),
  ('Finance', 'finance', 'SaaS subscription billing, collections, and refunds', 'active'),
  ('Operations', 'operations', 'Internal platform operational administration', 'active')
on conflict (system_key) do nothing;

insert into public.platform_role_permissions (role_id, permission_id)
select r.id, p.id
from public.platform_roles r
cross join public.platform_permissions p
where r.system_key = 'super_admin'
on conflict (role_id, permission_id) do nothing;

-- Idempotently seed a pre-configured pending superadmin account if none exists yet.
-- No plaintext password or secret is stored in SQL; operator completes initial setup via controlled bootstrap.
do $$
declare
  v_super_admin_role_id uuid;
  v_super_admin_auth_id uuid;
begin
  select r.id into v_super_admin_role_id
  from public.platform_roles r
  where r.system_key = 'super_admin';

  if v_super_admin_role_id is not null
     and not exists (
       select 1 from public.platform_auth_roles ar
       where ar.role_id = v_super_admin_role_id
     ) then
    insert into public.platform_auth (
      first_name,
      last_name,
      email,
      password_hash,
      status
    ) values (
      'Platform',
      'Superadmin',
      'superadmin@studentconnect.local',
      null,
      'pending'
    )
    on conflict (email) do update
      set updated_at = now()
    returning id into v_super_admin_auth_id;

    insert into public.platform_auth_roles (auth_id, role_id)
    values (v_super_admin_auth_id, v_super_admin_role_id)
    on conflict (auth_id, role_id) do nothing;
  end if;
end $$;
