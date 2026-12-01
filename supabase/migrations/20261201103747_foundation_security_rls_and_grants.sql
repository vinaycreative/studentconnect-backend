-- Migration 5: Foundation Database Security (RLS, Private Helpers, and Least-Privilege Grants)
-- Authority: docs/database/01-foundation.md §15, docs/database/STANDARDS.md §6, docs/DECISIONS.md (DEC-2026-002)

-- ---------------------------------------------------------------------------
-- 1. Non-exposed RLS Helper Functions (private schema)
-- ---------------------------------------------------------------------------

-- Returns the verified institute_auth ID when the caller carries an institute JWT
-- and the underlying authentication account is active; otherwise NULL.
create or replace function private.current_institute_auth_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from public.institute_auth a
  where a.id = (select auth.uid())
    and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
    and a.status = 'active';
$$;

-- Returns all non-deactivated institute IDs where the current active institute_auth
-- has an active membership, narrowed to app_metadata.institute_id when workspace-scoped.
create or replace function private.user_institute_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.institute_id
  from public.institute_members m
  inner join public.institute_auth a
    on a.id = m.auth_id
  inner join public.institutes i
    on i.id = m.institute_id
  where m.auth_id = (select auth.uid())
    and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
    and a.status = 'active'
    and m.status = 'active'
    and i.status <> 'deactivated'
    and (
      nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
      or m.institute_id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
    );
$$;

-- Returns true if the current authenticated institute user is the active primary owner
-- of the specified non-deactivated institute (and permitted by token workspace scope).
create or replace function private.is_institute_owner(p_institute_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.institutes i
    inner join public.institute_members m
      on m.institute_id = i.id
     and m.id = i.owner_member_id
    inner join public.institute_auth a
      on a.id = m.auth_id
    where i.id = p_institute_id
      and m.auth_id = (select auth.uid())
      and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
      and a.status = 'active'
      and m.status = 'active'
      and i.status <> 'deactivated'
      and (
        nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
        or i.id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
      )
  );
$$;

-- Returns true if the current authenticated institute user is an active member of p_institute_id
-- and is either the primary owner or holds an active role granted p_permission_key.
create or replace function private.has_institute_permission(p_institute_id uuid, p_permission_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_institute_owner(p_institute_id)
    or exists (
      select 1
      from public.institute_members m
      inner join public.institute_auth a
        on a.id = m.auth_id
      inner join public.institutes i
        on i.id = m.institute_id
      inner join public.institute_member_roles mr
        on mr.institute_id = m.institute_id
       and mr.member_id = m.id
      inner join public.institute_roles r
        on r.institute_id = mr.institute_id
       and r.id = mr.role_id
      inner join public.institute_role_permissions rp
        on rp.institute_id = r.institute_id
       and rp.role_id = r.id
      inner join public.institute_permissions p
        on p.id = rp.permission_id
      where m.institute_id = p_institute_id
        and m.auth_id = (select auth.uid())
        and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
        and a.status = 'active'
        and m.status = 'active'
        and r.status = 'active'
        and i.status <> 'deactivated'
        and p.key = p_permission_key
        and (
          nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
          or m.institute_id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
        )
    );
$$;

-- Grant execution on RLS helper predicates only to authenticated and service_role.
grant usage on schema private to authenticated, service_role;

revoke all on function private.current_institute_auth_id() from public, anon;
revoke all on function private.user_institute_ids() from public, anon;
revoke all on function private.is_institute_owner(uuid) from public, anon;
revoke all on function private.has_institute_permission(uuid, text) from public, anon;

grant execute on function private.current_institute_auth_id() to authenticated, service_role;
grant execute on function private.user_institute_ids() to authenticated, service_role;
grant execute on function private.is_institute_owner(uuid) to authenticated, service_role;
grant execute on function private.has_institute_permission(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Enable RLS on All 12 Foundation Tables
-- ---------------------------------------------------------------------------

alter table public.institute_auth enable row level security;
alter table public.institute_auth_sessions enable row level security;
alter table public.institute_permissions enable row level security;
alter table public.institutes enable row level security;
alter table public.institute_branches enable row level security;
alter table public.institute_members enable row level security;
alter table public.institute_employees enable row level security;
alter table public.institute_professors enable row level security;
alter table public.institute_roles enable row level security;
alter table public.institute_role_permissions enable row level security;
alter table public.institute_member_roles enable row level security;
alter table public.institute_member_branches enable row level security;

-- ---------------------------------------------------------------------------
-- 3. Explicit Least-Privilege Grants (Zero Anon Access)
-- ---------------------------------------------------------------------------

revoke all on table
  public.institute_auth,
  public.institute_auth_sessions,
  public.institute_permissions,
  public.institutes,
  public.institute_branches,
  public.institute_members,
  public.institute_employees,
  public.institute_professors,
  public.institute_roles,
  public.institute_role_permissions,
  public.institute_member_roles,
  public.institute_member_branches
from public, anon, authenticated;

-- Sensitive credential/session hashes are never selectable by authenticated clients.
grant select (
  id, email, phone, email_verified_at, phone_verified_at, status, last_login_at, created_at, updated_at
) on table public.institute_auth to authenticated;

grant select (
  id, auth_id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at
) on table public.institute_auth_sessions to authenticated;

-- Global permission catalog is read-only for authenticated institute users.
grant select on table public.institute_permissions to authenticated;

-- Tenant entities exposed to authenticated clients (all writes further gated by RLS).
-- Restrict UPDATE columns on institutes and institute_members to prevent ownership/status hijacking.
grant select on table public.institutes to authenticated;
grant update (
  slug, name, legal_name, description, email, phone, gstin,
  address, city, state, postal_code, country_code, timezone, currency,
  branding, settings
) on table public.institutes to authenticated;
grant select, insert, update on table public.institute_branches to authenticated;
grant select, insert on table public.institute_members to authenticated;
grant update (
  first_name, last_name, email, phone, avatar_url, date_of_birth, gender, address,
  branch_access_type, notification_preferences, status
) on table public.institute_members to authenticated;
grant select, insert, update on table public.institute_employees to authenticated;
grant select, insert, update on table public.institute_professors to authenticated;
grant select, insert, update on table public.institute_roles to authenticated;
grant select, insert, delete on table public.institute_role_permissions to authenticated;
grant select, insert, delete on table public.institute_member_roles to authenticated;
grant select, insert, delete on table public.institute_member_branches to authenticated;

-- Backend service role retains full access for auth, onboarding RPCs, and platform operations.
grant all on table
  public.institute_auth,
  public.institute_auth_sessions,
  public.institute_permissions,
  public.institutes,
  public.institute_branches,
  public.institute_members,
  public.institute_employees,
  public.institute_professors,
  public.institute_roles,
  public.institute_role_permissions,
  public.institute_member_roles,
  public.institute_member_branches
to service_role;

-- ---------------------------------------------------------------------------
-- 4. Row Level Security Policies
-- ---------------------------------------------------------------------------

-- institute_auth (global identity-based access)
create policy institute_auth_select_own
  on public.institute_auth
  for select
  to authenticated
  using (
    id = (select auth.uid())
    and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
  );

-- institute_auth_sessions (global identity-based access)
create policy institute_auth_sessions_select_own
  on public.institute_auth_sessions
  for select
  to authenticated
  using (auth_id = (select private.current_institute_auth_id()));

-- institute_permissions (global catalog read for active institute accounts)
create policy institute_permissions_select_authenticated
  on public.institute_permissions
  for select
  to authenticated
  using ((select private.current_institute_auth_id()) is not null);

-- institutes
create policy institutes_select_member
  on public.institutes
  for select
  to authenticated
  using (id in (select private.user_institute_ids()));

create policy institutes_update_authorized
  on public.institutes
  for update
  to authenticated
  using ((select private.has_institute_permission(id, 'institute.update')))
  with check ((select private.has_institute_permission(id, 'institute.update')));

-- institute_branches
create policy institute_branches_select_member
  on public.institute_branches
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_branches_insert_authorized
  on public.institute_branches
  for insert
  to authenticated
  with check ((select private.has_institute_permission(institute_id, 'branches.manage')));

create policy institute_branches_update_authorized
  on public.institute_branches
  for update
  to authenticated
  using ((select private.has_institute_permission(institute_id, 'branches.manage')))
  with check ((select private.has_institute_permission(institute_id, 'branches.manage')));

-- institute_members
create policy institute_members_select_member
  on public.institute_members
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_members_insert_authorized
  on public.institute_members
  for insert
  to authenticated
  with check ((select private.has_institute_permission(institute_id, 'members.manage')));

create policy institute_members_update_authorized
  on public.institute_members
  for update
  to authenticated
  using ((select private.has_institute_permission(institute_id, 'members.manage')))
  with check ((select private.has_institute_permission(institute_id, 'members.manage')));

-- institute_employees
create policy institute_employees_select_member
  on public.institute_employees
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_employees_insert_authorized
  on public.institute_employees
  for insert
  to authenticated
  with check (
    (select private.has_institute_permission(institute_id, 'employees.manage'))
    or (select private.has_institute_permission(institute_id, 'members.manage'))
  );

create policy institute_employees_update_authorized
  on public.institute_employees
  for update
  to authenticated
  using (
    (select private.has_institute_permission(institute_id, 'employees.manage'))
    or (select private.has_institute_permission(institute_id, 'members.manage'))
  )
  with check (
    (select private.has_institute_permission(institute_id, 'employees.manage'))
    or (select private.has_institute_permission(institute_id, 'members.manage'))
  );

-- institute_professors
create policy institute_professors_select_member
  on public.institute_professors
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_professors_insert_authorized
  on public.institute_professors
  for insert
  to authenticated
  with check (
    (select private.has_institute_permission(institute_id, 'professors.manage'))
    or (select private.has_institute_permission(institute_id, 'members.manage'))
  );

create policy institute_professors_update_authorized
  on public.institute_professors
  for update
  to authenticated
  using (
    (select private.has_institute_permission(institute_id, 'professors.manage'))
    or (select private.has_institute_permission(institute_id, 'members.manage'))
  )
  with check (
    (select private.has_institute_permission(institute_id, 'professors.manage'))
    or (select private.has_institute_permission(institute_id, 'members.manage'))
  );

-- institute_roles
create policy institute_roles_select_member
  on public.institute_roles
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_roles_insert_authorized
  on public.institute_roles
  for insert
  to authenticated
  with check ((select private.has_institute_permission(institute_id, 'roles.manage')));

create policy institute_roles_update_authorized
  on public.institute_roles
  for update
  to authenticated
  using ((select private.has_institute_permission(institute_id, 'roles.manage')))
  with check ((select private.has_institute_permission(institute_id, 'roles.manage')));

-- institute_role_permissions
create policy institute_role_permissions_select_member
  on public.institute_role_permissions
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_role_permissions_insert_authorized
  on public.institute_role_permissions
  for insert
  to authenticated
  with check ((select private.has_institute_permission(institute_id, 'roles.manage')));

create policy institute_role_permissions_delete_authorized
  on public.institute_role_permissions
  for delete
  to authenticated
  using ((select private.has_institute_permission(institute_id, 'roles.manage')));

-- institute_member_roles
create policy institute_member_roles_select_member
  on public.institute_member_roles
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_member_roles_insert_authorized
  on public.institute_member_roles
  for insert
  to authenticated
  with check ((select private.has_institute_permission(institute_id, 'roles.manage')));

create policy institute_member_roles_delete_authorized
  on public.institute_member_roles
  for delete
  to authenticated
  using ((select private.has_institute_permission(institute_id, 'roles.manage')));

-- institute_member_branches
create policy institute_member_branches_select_member
  on public.institute_member_branches
  for select
  to authenticated
  using (institute_id in (select private.user_institute_ids()));

create policy institute_member_branches_insert_authorized
  on public.institute_member_branches
  for insert
  to authenticated
  with check (
    (select private.has_institute_permission(institute_id, 'members.manage'))
    or (select private.has_institute_permission(institute_id, 'branches.manage'))
  );

create policy institute_member_branches_delete_authorized
  on public.institute_member_branches
  for delete
  to authenticated
  using (
    (select private.has_institute_permission(institute_id, 'members.manage'))
    or (select private.has_institute_permission(institute_id, 'branches.manage'))
  );
