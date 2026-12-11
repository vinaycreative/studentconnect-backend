-- Migration 13: Institute and Branch Management Permissions, Role Mappings, Branch RLS & Atomic RPCs
-- Authority: docs/database/01-foundation.md, docs/domains/foundation.md, docs/DECISIONS.md

-- ---------------------------------------------------------------------------
-- 1. Register Institute & Branch Read Permissions in Permission Catalog
-- ---------------------------------------------------------------------------
insert into public.institute_permissions (key, module, description)
values
  ('institute.read', 'institute', 'View institute profile and configuration'),
  ('branches.read', 'branches', 'View institute branches within authorized branch scope')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Update Predefined Role Initialization & Backfill Existing Institutes
--    - administrator: all catalog permissions
--    - receptionist, accountant, counselor, professor: institute.read + branches.read only
-- ---------------------------------------------------------------------------
create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_role_id uuid;
  v_roles jsonb;
begin
  with inserted_roles as (
    insert into public.institute_roles (institute_id, name, description, system_key, status)
    values
      (p_institute_id, 'Administrator', 'Full administrative access across the institute', 'administrator', 'active'),
      (p_institute_id, 'Receptionist', 'Front-desk enquiries, admissions, and visitor coordination', 'receptionist', 'active'),
      (p_institute_id, 'Accountant', 'Fee collection, receipts, and financial reporting', 'accountant', 'active'),
      (p_institute_id, 'Counselor', 'Lead management, student counseling, and follow-ups', 'counselor', 'active'),
      (p_institute_id, 'Professor', 'Academic instruction, attendance, and assessments', 'professor', 'active')
    returning *
  )
  select
    (select r.id from inserted_roles r where r.system_key = 'administrator'),
    coalesce(jsonb_agg(to_jsonb(r) order by r.name), '[]'::jsonb)
    into v_admin_role_id, v_roles
  from inserted_roles r;

  -- Administrator receives all catalog permissions.
  if v_admin_role_id is not null then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, v_admin_role_id, p.id
    from public.institute_permissions p
    on conflict (role_id, permission_id) do nothing;
  end if;

  -- Non-admin predefined roles receive read-only institute and branch access (never mutation permissions).
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
  from public.institute_roles r
  inner join public.institute_permissions p
    on p.key in ('institute.read', 'branches.read')
  where r.institute_id = p_institute_id
    and r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
  on conflict (role_id, permission_id) do nothing;

  return v_roles;
end;
$$;

revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;

-- Backfill newly registered permissions onto existing predefined roles.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in ('institute.read', 'branches.read')
where r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
on conflict (role_id, permission_id) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Tighten RLS Policies & Column Grants on public.institute_branches
-- ---------------------------------------------------------------------------
revoke insert, update on table public.institute_branches from authenticated;
grant insert (institute_id, code, name, email, phone, address, city, state, postal_code, is_default, status)
  on table public.institute_branches to authenticated;
grant update (name, email, phone, address, city, state, postal_code)
  on table public.institute_branches to authenticated;

drop policy if exists institute_branches_select_member on public.institute_branches;
create policy institute_branches_select_member
  on public.institute_branches
  for select
  to authenticated
  using (
    (
      status <> 'archived'
      and (select private.has_branch_access(institute_id, id))
    )
    or (
      status = 'archived'
      and (
        (select private.is_institute_owner(institute_id))
        or (
          (
            (select private.has_institute_permission(institute_id, 'branches.read'))
            or (select private.has_institute_permission(institute_id, 'branches.manage'))
          )
          and (
            (select private.actor_has_all_branch_access(institute_id))
            or exists (
              select 1
              from public.institute_member_branches imb
              inner join public.institute_members m
                on m.institute_id = imb.institute_id
               and m.id = imb.member_id
              inner join public.institute_auth a
                on a.id = m.auth_id
              inner join public.institutes i
                on i.id = m.institute_id
              where imb.institute_id = institute_branches.institute_id
                and imb.branch_id = institute_branches.id
                and m.auth_id = (select auth.uid())
                and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
                and a.status = 'active'
                and m.status = 'active'
                and i.status <> 'deactivated'
                and (
                  nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
                  or m.institute_id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
                )
            )
          )
        )
      )
    )
  );

drop policy if exists institute_branches_insert_authorized on public.institute_branches;
create policy institute_branches_insert_authorized
  on public.institute_branches
  for insert
  to authenticated
  with check (
    (select private.has_institute_permission(institute_id, 'branches.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
    and is_default = false
    and status = 'active'
  );

drop policy if exists institute_branches_update_authorized on public.institute_branches;
create policy institute_branches_update_authorized
  on public.institute_branches
  for update
  to authenticated
  using (
    status <> 'archived'
    and (select private.has_institute_permission(institute_id, 'branches.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, id))
    )
  )
  with check (
    status <> 'archived'
    and (select private.has_institute_permission(institute_id, 'branches.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, id))
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Private Branch Code & Authorization Helpers
-- ---------------------------------------------------------------------------
create or replace function private.allocate_branch_code(p_institute_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt integer;
  v_candidate text;
begin
  for v_attempt in 1..20 loop
    v_candidate := 'BR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1
      from public.institute_branches b
      where b.institute_id = p_institute_id
        and b.code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'BRANCH_CODE_ALLOCATION_FAILED: Unable to allocate unique branch code'
    using errcode = '23505';
end;
$$;

-- Checks whether current authenticated user is assigned to p_branch_id (including archived historical branches)
-- or holds all-branch / owner access.
create or replace function private.assert_actor_branch_scope(
  p_institute_id uuid,
  p_branch_id uuid
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_assigned boolean := false;
begin
  if private.actor_has_all_branch_access(p_institute_id) then
    return;
  end if;

  select exists (
    select 1
    from public.institute_members m
    inner join public.institute_auth a
      on a.id = m.auth_id
    inner join public.institutes i
      on i.id = m.institute_id
    inner join public.institute_member_branches imb
      on imb.institute_id = m.institute_id
     and imb.member_id = m.id
    where m.institute_id = p_institute_id
      and imb.branch_id = p_branch_id
      and m.auth_id = (select auth.uid())
      and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
      and a.status = 'active'
      and m.status = 'active'
      and i.status <> 'deactivated'
      and (
        nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
        or m.institute_id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
      )
  ) into v_assigned;

  if not v_assigned then
    raise exception 'BRANCH_ACCESS_DENIED: You do not have access to this branch'
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.allocate_branch_code(uuid) from public, anon, authenticated;
revoke all on function private.assert_actor_branch_scope(uuid, uuid) from public, anon, authenticated;

create or replace function private.assert_institute_subscription_active(p_institute_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_auth_id uuid;
  v_sub public.platform_subscriptions%rowtype;
begin
  v_owner_auth_id := private.resolve_institute_owner_auth_id(p_institute_id);
  if v_owner_auth_id is null then
    raise exception 'SUBSCRIPTION_REQUIRED: An active owner subscription is required'
      using errcode = '42501';
  end if;

  perform private.sync_owner_subscription_lifecycle(v_owner_auth_id);

  select * into v_sub
  from private.resolve_owner_effective_subscription(v_owner_auth_id);

  if v_sub.id is null then
    raise exception 'SUBSCRIPTION_REQUIRED: An active owner subscription is required'
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.assert_institute_subscription_active(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Authenticated Atomic Branch Management RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_institute_branch(
  p_institute_id uuid,
  p_name text,
  p_email text default null,
  p_phone text default null,
  p_address text default null,
  p_city text default null,
  p_state text default null,
  p_postal_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text;
  v_code text;
  v_branch public.institute_branches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'branches.manage') then
    raise exception 'PERMISSION_DENIED: branches.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to create new branches'
      using errcode = '42501';
  end if;

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_BRANCH_NAME: Branch name is required'
      using errcode = '22023';
  end if;

  -- Lock parent institute FOR UPDATE, enforce active status, subscription, and branches.limit.
  perform private.lock_and_assert_institute_limit(p_institute_id, 'branches.limit', 1);

  v_code := private.allocate_branch_code(p_institute_id);

  insert into public.institute_branches (
    institute_id,
    code,
    name,
    email,
    phone,
    address,
    city,
    state,
    postal_code,
    is_default,
    status
  ) values (
    p_institute_id,
    v_code,
    v_clean_name,
    nullif(lower(btrim(p_email)), ''),
    nullif(btrim(p_phone), ''),
    nullif(btrim(p_address), ''),
    nullif(btrim(p_city), ''),
    nullif(btrim(p_state), ''),
    nullif(btrim(p_postal_code), ''),
    false,
    'active'
  )
  returning * into v_branch;

  return to_jsonb(v_branch);
end;
$$;

create or replace function public.update_institute_branch(
  p_institute_id uuid,
  p_branch_id uuid,
  p_name text default null,
  p_email text default null,
  p_set_email boolean default false,
  p_phone text default null,
  p_set_phone boolean default false,
  p_address text default null,
  p_set_address boolean default false,
  p_city text default null,
  p_set_city boolean default false,
  p_state text default null,
  p_set_state boolean default false,
  p_postal_code text default null,
  p_set_postal_code boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_branch public.institute_branches%rowtype;
  v_next_name text;
  v_updated public.institute_branches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'branches.manage') then
    raise exception 'PERMISSION_DENIED: branches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, p_branch_id);

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select b.* into v_branch
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and b.id = p_branch_id
  for update;

  if not found then
    raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_branch.status = 'archived' then
    raise exception 'BRANCH_ARCHIVED: Archived branches cannot be modified'
      using errcode = '23514';
  end if;

  if p_name is not null then
    v_next_name := nullif(btrim(p_name), '');
    if v_next_name is null then
      raise exception 'INVALID_BRANCH_NAME: Branch name cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_name := v_branch.name;
  end if;

  update public.institute_branches
  set name = v_next_name,
      email = case when p_set_email then nullif(lower(btrim(p_email)), '') else v_branch.email end,
      phone = case when p_set_phone then nullif(btrim(p_phone), '') else v_branch.phone end,
      address = case when p_set_address then nullif(btrim(p_address), '') else v_branch.address end,
      city = case when p_set_city then nullif(btrim(p_city), '') else v_branch.city end,
      state = case when p_set_state then nullif(btrim(p_state), '') else v_branch.state end,
      postal_code = case when p_set_postal_code then nullif(btrim(p_postal_code), '') else v_branch.postal_code end
  where institute_id = p_institute_id
    and id = p_branch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.deactivate_institute_branch(
  p_institute_id uuid,
  p_branch_id uuid,
  p_replacement_branch_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_branch public.institute_branches%rowtype;
  v_replacement public.institute_branches%rowtype;
  v_updated public.institute_branches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'branches.manage') then
    raise exception 'PERMISSION_DENIED: branches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, p_branch_id);

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for update;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select b.* into v_branch
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and b.id = p_branch_id
  for update;

  if not found then
    raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_branch.status = 'archived' then
    raise exception 'BRANCH_ARCHIVED: Archived branches cannot be deactivated'
      using errcode = '23514';
  end if;

  if v_branch.status = 'inactive' then
    raise exception 'BRANCH_ALREADY_INACTIVE: Branch is already inactive'
      using errcode = '23514';
  end if;

  if v_branch.is_default then
    if p_replacement_branch_id is null then
      raise exception 'DEFAULT_BRANCH_REPLACEMENT_REQUIRED: Assign an eligible active replacement branch before deactivating the default branch'
        using errcode = '23514';
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to reassign the default branch'
        using errcode = '42501';
    end if;

    if p_replacement_branch_id = p_branch_id then
      raise exception 'INVALID_REPLACEMENT_BRANCH: Replacement branch must differ from the branch being deactivated'
        using errcode = '22023';
    end if;

    select b.* into v_replacement
    from public.institute_branches b
    where b.institute_id = p_institute_id
      and b.id = p_replacement_branch_id
    for update;

    if not found or v_replacement.status <> 'active' then
      raise exception 'INVALID_REPLACEMENT_BRANCH: Replacement branch must be an active branch in the same institute'
        using errcode = '23514';
    end if;

    update public.institute_branches
    set is_default = false,
        status = 'inactive'
    where institute_id = p_institute_id
      and id = p_branch_id
    returning * into v_updated;

    update public.institute_branches
    set is_default = true
    where institute_id = p_institute_id
      and id = p_replacement_branch_id;
  else
    update public.institute_branches
    set status = 'inactive'
    where institute_id = p_institute_id
      and id = p_branch_id
    returning * into v_updated;
  end if;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.activate_institute_branch(
  p_institute_id uuid,
  p_branch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch public.institute_branches%rowtype;
  v_updated public.institute_branches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'branches.manage') then
    raise exception 'PERMISSION_DENIED: branches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, p_branch_id);

  -- Lock parent institute, enforce active status, active subscription, and branches.limit.
  perform private.lock_and_assert_institute_limit(p_institute_id, 'branches.limit', 1);

  select b.* into v_branch
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and b.id = p_branch_id
  for update;

  if not found then
    raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_branch.status = 'archived' then
    raise exception 'BRANCH_ARCHIVED: Archived branches cannot be reactivated'
      using errcode = '23514';
  end if;

  if v_branch.status = 'active' then
    raise exception 'BRANCH_ALREADY_ACTIVE: Branch is already active'
      using errcode = '23514';
  end if;

  update public.institute_branches
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_branch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.archive_institute_branch(
  p_institute_id uuid,
  p_branch_id uuid,
  p_replacement_branch_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_branch public.institute_branches%rowtype;
  v_replacement public.institute_branches%rowtype;
  v_updated public.institute_branches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'branches.manage') then
    raise exception 'PERMISSION_DENIED: branches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, p_branch_id);

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for update;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select b.* into v_branch
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and b.id = p_branch_id
  for update;

  if not found then
    raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_branch.status = 'archived' then
    raise exception 'BRANCH_ALREADY_ARCHIVED: Branch is already archived'
      using errcode = '23514';
  end if;

  if v_branch.is_default then
    if p_replacement_branch_id is null then
      raise exception 'DEFAULT_BRANCH_REPLACEMENT_REQUIRED: Assign an eligible active replacement branch before archiving the default branch'
        using errcode = '23514';
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to reassign the default branch'
        using errcode = '42501';
    end if;

    if p_replacement_branch_id = p_branch_id then
      raise exception 'INVALID_REPLACEMENT_BRANCH: Replacement branch must differ from the branch being archived'
        using errcode = '22023';
    end if;

    select b.* into v_replacement
    from public.institute_branches b
    where b.institute_id = p_institute_id
      and b.id = p_replacement_branch_id
    for update;

    if not found or v_replacement.status <> 'active' then
      raise exception 'INVALID_REPLACEMENT_BRANCH: Replacement branch must be an active branch in the same institute'
        using errcode = '23514';
    end if;

    update public.institute_branches
    set is_default = false,
        status = 'archived'
    where institute_id = p_institute_id
      and id = p_branch_id
    returning * into v_updated;

    update public.institute_branches
    set is_default = true
    where institute_id = p_institute_id
      and id = p_replacement_branch_id;
  else
    update public.institute_branches
    set status = 'archived'
    where institute_id = p_institute_id
      and id = p_branch_id
    returning * into v_updated;
  end if;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.set_default_institute_branch(
  p_institute_id uuid,
  p_branch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_target public.institute_branches%rowtype;
  v_updated public.institute_branches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'branches.manage') then
    raise exception 'PERMISSION_DENIED: branches.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to change the default branch'
      using errcode = '42501';
  end if;

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for update;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select b.* into v_target
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and b.id = p_branch_id
  for update;

  if not found then
    raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_target.status = 'archived' then
    raise exception 'BRANCH_ARCHIVED: Archived branches cannot be set as default'
      using errcode = '23514';
  end if;

  if v_target.status <> 'active' then
    raise exception 'INACTIVE_DEFAULT_BRANCH: Only active branches can be set as default'
      using errcode = '23514';
  end if;

  if v_target.is_default then
    return to_jsonb(v_target);
  end if;

  -- Clear current default before promoting target to satisfy partial unique index atomically.
  update public.institute_branches
  set is_default = false
  where institute_id = p_institute_id
    and is_default = true
    and id <> p_branch_id;

  update public.institute_branches
  set is_default = true
  where institute_id = p_institute_id
    and id = p_branch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

-- Restrict authenticated RPCs exclusively to authenticated role (never anon or service_role).
revoke all on function public.create_institute_branch(uuid, text, text, text, text, text, text, text) from public, anon, service_role;
revoke all on function public.update_institute_branch(uuid, uuid, text, text, boolean, text, boolean, text, boolean, text, boolean, text, boolean, text, boolean) from public, anon, service_role;
revoke all on function public.deactivate_institute_branch(uuid, uuid, uuid) from public, anon, service_role;
revoke all on function public.activate_institute_branch(uuid, uuid) from public, anon, service_role;
revoke all on function public.archive_institute_branch(uuid, uuid, uuid) from public, anon, service_role;
revoke all on function public.set_default_institute_branch(uuid, uuid) from public, anon, service_role;

grant execute on function public.create_institute_branch(uuid, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.update_institute_branch(uuid, uuid, text, text, boolean, text, boolean, text, boolean, text, boolean, text, boolean, text, boolean) to authenticated;
grant execute on function public.deactivate_institute_branch(uuid, uuid, uuid) to authenticated;
grant execute on function public.activate_institute_branch(uuid, uuid) to authenticated;
grant execute on function public.archive_institute_branch(uuid, uuid, uuid) to authenticated;
grant execute on function public.set_default_institute_branch(uuid, uuid) to authenticated;
