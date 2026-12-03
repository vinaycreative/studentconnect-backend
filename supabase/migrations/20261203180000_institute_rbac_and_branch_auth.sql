-- Migration 12: Institute RBAC, Branch Authorization, System-Role Protections, and Anti-Escalation RPCs
-- Authority: docs/database/01-foundation.md, docs/domains/foundation.md, docs/DECISIONS.md

-- ---------------------------------------------------------------------------
-- 1. Branch Access & Anti-Escalation Helper Predicates (private schema)
-- ---------------------------------------------------------------------------

-- Returns true if the current active institute user belongs to p_institute_id
-- and has authorization to access non-archived branch p_branch_id.
create or replace function private.has_branch_access(p_institute_id uuid, p_branch_id uuid)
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
     and m.auth_id = (select auth.uid())
    inner join public.institute_auth a
      on a.id = m.auth_id
    inner join public.institute_branches b
      on b.institute_id = i.id
     and b.id = p_branch_id
    where i.id = p_institute_id
      and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
      and a.status = 'active'
      and m.status = 'active'
      and i.status <> 'deactivated'
      and b.status <> 'archived'
      and (
        nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
        or i.id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
      )
      and (
        m.id = i.owner_member_id
        or m.branch_access_type = 'all'
        or exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = i.id
            and imb.member_id = m.id
            and imb.branch_id = b.id
        )
      )
  );
$$;

-- Returns all non-archived branch IDs in p_institute_id accessible to the current user.
create or replace function private.authorized_branch_ids(p_institute_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select b.id
  from public.institutes i
  inner join public.institute_members m
    on m.institute_id = i.id
   and m.auth_id = (select auth.uid())
  inner join public.institute_auth a
    on a.id = m.auth_id
  inner join public.institute_branches b
    on b.institute_id = i.id
  where i.id = p_institute_id
    and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
    and a.status = 'active'
    and m.status = 'active'
    and i.status <> 'deactivated'
    and b.status <> 'archived'
    and (
      nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
      or i.id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
    )
    and (
      m.id = i.owner_member_id
      or m.branch_access_type = 'all'
      or exists (
        select 1
        from public.institute_member_branches imb
        where imb.institute_id = i.id
          and imb.member_id = m.id
          and imb.branch_id = b.id
      )
    );
$$;

-- Returns true if the actor is the institute owner OR holds roles.manage and every
-- permission currently assigned to p_role_id (prevents privilege escalation).
create or replace function private.actor_has_all_role_permissions(p_institute_id uuid, p_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_institute_owner(p_institute_id)
    or (
      private.has_institute_permission(p_institute_id, 'roles.manage')
      and not exists (
        select 1
        from public.institute_role_permissions rp
        inner join public.institute_permissions p
          on p.id = rp.permission_id
        where rp.institute_id = p_institute_id
          and rp.role_id = p_role_id
          and not private.has_institute_permission(p_institute_id, p.key)
      )
    );
$$;

-- Returns true if the current authenticated institute user is the owner
-- or an active member of p_institute_id with branch_access_type = 'all'.
create or replace function private.actor_has_all_branch_access(p_institute_id uuid)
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
      where m.institute_id = p_institute_id
        and m.auth_id = (select auth.uid())
        and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
        and a.status = 'active'
        and m.status = 'active'
        and i.status <> 'deactivated'
        and m.branch_access_type = 'all'
        and (
          nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
          or m.institute_id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
        )
    );
$$;

-- Evaluates whether the current actor can manage branch assignments for p_target_member_id.
create or replace function private.can_manage_member_branches(
  p_institute_id uuid,
  p_target_member_id uuid,
  p_target_branch_id uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (
      private.has_institute_permission(p_institute_id, 'members.manage')
      or private.has_institute_permission(p_institute_id, 'branches.manage')
    )
    and (
      private.is_institute_owner(p_institute_id)
      or (
        exists (
          select 1
          from public.institutes i
          inner join public.institute_members target_m
            on target_m.institute_id = i.id
           and target_m.id = p_target_member_id
          where i.id = p_institute_id
            and target_m.id <> i.owner_member_id
            and (
              target_m.branch_access_type = 'selected'
              or private.actor_has_all_branch_access(p_institute_id)
            )
        )
        and (
          p_target_branch_id is null
          or private.has_branch_access(p_institute_id, p_target_branch_id)
        )
      )
    );
$$;

revoke all on function private.has_branch_access(uuid, uuid) from public, anon;
revoke all on function private.authorized_branch_ids(uuid) from public, anon;
revoke all on function private.actor_has_all_role_permissions(uuid, uuid) from public, anon;
revoke all on function private.actor_has_all_branch_access(uuid) from public, anon;
revoke all on function private.can_manage_member_branches(uuid, uuid, uuid) from public, anon;

grant execute on function private.has_branch_access(uuid, uuid) to authenticated, service_role;
grant execute on function private.authorized_branch_ids(uuid) to authenticated, service_role;
grant execute on function private.actor_has_all_role_permissions(uuid, uuid) to authenticated, service_role;
grant execute on function private.actor_has_all_branch_access(uuid) to authenticated, service_role;
grant execute on function private.can_manage_member_branches(uuid, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. System-Role Protection & Integrity Triggers
-- ---------------------------------------------------------------------------

create or replace function private.protect_institute_system_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.system_key is not null then
      raise exception 'SYSTEM_ROLE_PROTECTED: Predefined system roles cannot be deleted'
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
      raise exception 'SYSTEM_ROLE_PROTECTED: Predefined system roles cannot be archived'
        using errcode = '42501';
    end if;
  elsif new.system_key is not null then
    raise exception 'SYSTEM_ROLE_PROTECTED: Custom roles cannot be assigned a system key'
      using errcode = '42501';
  end if;

  if old.status <> 'archived' and new.status = 'archived' then
    if exists (
      select 1
      from public.institute_member_roles mr
      inner join public.institute_members m
        on m.institute_id = mr.institute_id
       and m.id = mr.member_id
      where mr.institute_id = old.institute_id
        and mr.role_id = old.id
        and m.status = 'active'
    ) then
      raise exception 'ROLE_IN_USE: Cannot archive a role that is currently assigned to active members'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.protect_institute_system_role() from public, anon, authenticated;

drop trigger if exists trg_institute_roles_protect_system on public.institute_roles;
create trigger trg_institute_roles_protect_system
  before update or delete on public.institute_roles
  for each row
  execute function private.protect_institute_system_role();

create or replace function private.validate_institute_member_role_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role_status text;
  v_member_status text;
begin
  select r.status into v_role_status
  from public.institute_roles r
  where r.institute_id = new.institute_id
    and r.id = new.role_id;

  if not found or v_role_status <> 'active' then
    raise exception 'INACTIVE_ROLE: Only active roles in the same institute can be assigned'
      using errcode = '23514';
  end if;

  select m.status into v_member_status
  from public.institute_members m
  where m.institute_id = new.institute_id
    and m.id = new.member_id;

  if not found or v_member_status <> 'active' then
    raise exception 'INACTIVE_MEMBER: Only active members can be assigned roles'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.validate_institute_member_role_assignment() from public, anon, authenticated;

drop trigger if exists trg_institute_member_roles_validate_active on public.institute_member_roles;
create trigger trg_institute_member_roles_validate_active
  before insert or update on public.institute_member_roles
  for each row
  execute function private.validate_institute_member_role_assignment();

create or replace function private.validate_institute_member_branch_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch_status text;
begin
  select b.status into v_branch_status
  from public.institute_branches b
  where b.institute_id = new.institute_id
    and b.id = new.branch_id;

  if not found or v_branch_status = 'archived' then
    raise exception 'ARCHIVED_BRANCH: Archived branches cannot be assigned to members'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.validate_institute_member_branch_assignment() from public, anon, authenticated;

drop trigger if exists trg_institute_member_branches_validate_active on public.institute_member_branches;
create trigger trg_institute_member_branches_validate_active
  before insert or update on public.institute_member_branches
  for each row
  execute function private.validate_institute_member_branch_assignment();

create or replace function private.protect_owner_branch_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.branch_access_type = 'selected'
     and exists (
       select 1
       from public.institutes i
       where i.id = new.institute_id
         and i.owner_member_id = new.id
     ) then
    raise exception 'OWNER_BRANCH_ACCESS_PROTECTED: Institute owner must retain all-branch access'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.protect_owner_branch_access() from public, anon, authenticated;

drop trigger if exists trg_institute_members_protect_owner_branch_access on public.institute_members;
create trigger trg_institute_members_protect_owner_branch_access
  before update of branch_access_type on public.institute_members
  for each row
  execute function private.protect_owner_branch_access();

-- ---------------------------------------------------------------------------
-- 3. Tighten RLS Policies to Prevent Privilege Escalation & Unauthorized Delegation
-- ---------------------------------------------------------------------------

drop policy if exists institute_members_update_authorized on public.institute_members;
create policy institute_members_update_authorized
  on public.institute_members
  for update
  to authenticated
  using ((select private.has_institute_permission(institute_id, 'members.manage')))
  with check (
    (select private.has_institute_permission(institute_id, 'members.manage'))
    and (
      branch_access_type = 'selected'
      or (select private.actor_has_all_branch_access(institute_id))
    )
  );

drop policy if exists institute_roles_update_authorized on public.institute_roles;
create policy institute_roles_update_authorized
  on public.institute_roles
  for update
  to authenticated
  using ((select private.actor_has_all_role_permissions(institute_id, id)))
  with check ((select private.actor_has_all_role_permissions(institute_id, id)));

drop policy if exists institute_role_permissions_insert_authorized on public.institute_role_permissions;
create policy institute_role_permissions_insert_authorized
  on public.institute_role_permissions
  for insert
  to authenticated
  with check (
    (select private.actor_has_all_role_permissions(institute_id, role_id))
    and (
      (select private.is_institute_owner(institute_id))
      or exists (
        select 1
        from public.institute_permissions p
        where p.id = permission_id
          and private.has_institute_permission(institute_id, p.key)
      )
    )
  );

drop policy if exists institute_role_permissions_delete_authorized on public.institute_role_permissions;
create policy institute_role_permissions_delete_authorized
  on public.institute_role_permissions
  for delete
  to authenticated
  using (
    (select private.actor_has_all_role_permissions(institute_id, role_id))
    and (
      (select private.is_institute_owner(institute_id))
      or exists (
        select 1
        from public.institute_permissions p
        where p.id = permission_id
          and private.has_institute_permission(institute_id, p.key)
      )
    )
  );

drop policy if exists institute_member_roles_insert_authorized on public.institute_member_roles;
create policy institute_member_roles_insert_authorized
  on public.institute_member_roles
  for insert
  to authenticated
  with check (
    (select private.actor_has_all_role_permissions(institute_id, role_id))
    and (
      (select private.is_institute_owner(institute_id))
      or not exists (
        select 1
        from public.institutes i
        where i.id = institute_id
          and i.owner_member_id = member_id
      )
    )
  );

drop policy if exists institute_member_roles_delete_authorized on public.institute_member_roles;
create policy institute_member_roles_delete_authorized
  on public.institute_member_roles
  for delete
  to authenticated
  using (
    (select private.actor_has_all_role_permissions(institute_id, role_id))
    and (
      (select private.is_institute_owner(institute_id))
      or not exists (
        select 1
        from public.institutes i
        where i.id = institute_id
          and i.owner_member_id = member_id
      )
    )
  );

drop policy if exists institute_member_branches_insert_authorized on public.institute_member_branches;
create policy institute_member_branches_insert_authorized
  on public.institute_member_branches
  for insert
  to authenticated
  with check ((select private.can_manage_member_branches(institute_id, member_id, branch_id)));

drop policy if exists institute_member_branches_delete_authorized on public.institute_member_branches;
create policy institute_member_branches_delete_authorized
  on public.institute_member_branches
  for delete
  to authenticated
  using ((select private.can_manage_member_branches(institute_id, member_id, branch_id)));

-- ---------------------------------------------------------------------------
-- 4. Internal Formatting Helpers (private schema)
-- ---------------------------------------------------------------------------

create or replace function private.format_institute_role_json(p_institute_id uuid, p_role_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id,
    'institute_id', r.institute_id,
    'name', r.name,
    'description', r.description,
    'system_key', r.system_key,
    'status', r.status,
    'created_at', r.created_at,
    'updated_at', r.updated_at,
    'permissions', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'key', p.key,
          'module', p.module,
          'description', p.description
        ) order by p.module, p.key
      )
      from public.institute_role_permissions rp
      inner join public.institute_permissions p
        on p.id = rp.permission_id
      where rp.institute_id = r.institute_id
        and rp.role_id = r.id
    ), '[]'::jsonb)
  )
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id;
$$;

create or replace function private.format_institute_member_authorization_json(
  p_institute_id uuid,
  p_member_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_is_owner boolean;
  v_roles jsonb;
  v_permissions jsonb;
  v_effective_keys jsonb;
begin
  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id;

  if not found then
    return null;
  end if;

  v_is_owner := (v_owner_member_id = v_member.id);

  select coalesce(jsonb_agg(private.format_institute_role_json(p_institute_id, r.id) order by r.name), '[]'::jsonb)
    into v_roles
  from public.institute_member_roles mr
  inner join public.institute_roles r
    on r.institute_id = mr.institute_id
   and r.id = mr.role_id
  where mr.institute_id = p_institute_id
    and mr.member_id = p_member_id;

  if v_member.status <> 'active' then
    v_permissions := '[]'::jsonb;
    v_effective_keys := '[]'::jsonb;
  elsif v_is_owner then
    select
      coalesce(jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'key', p.key,
          'module', p.module,
          'description', p.description
        ) order by p.module, p.key
      ), '[]'::jsonb),
      coalesce(jsonb_agg(p.key order by p.key), '[]'::jsonb)
    into v_permissions, v_effective_keys
    from public.institute_permissions p;
  else
    with distinct_perms as (
      select distinct p.id, p.key, p.module, p.description
      from public.institute_member_roles mr
      inner join public.institute_roles r
        on r.institute_id = mr.institute_id
       and r.id = mr.role_id
      inner join public.institute_role_permissions rp
        on rp.institute_id = r.institute_id
       and rp.role_id = r.id
      inner join public.institute_permissions p
        on p.id = rp.permission_id
      where mr.institute_id = p_institute_id
        and mr.member_id = p_member_id
        and r.status = 'active'
    )
    select
      coalesce(jsonb_agg(
        jsonb_build_object(
          'id', dp.id,
          'key', dp.key,
          'module', dp.module,
          'description', dp.description
        ) order by dp.module, dp.key
      ), '[]'::jsonb),
      coalesce(jsonb_agg(dp.key order by dp.key), '[]'::jsonb)
    into v_permissions, v_effective_keys
    from distinct_perms dp;
  end if;

  return jsonb_build_object(
    'institute_id', p_institute_id,
    'member_id', v_member.id,
    'member_status', v_member.status,
    'is_owner', v_is_owner,
    'branch_access_type', case when v_is_owner then 'all' else v_member.branch_access_type end,
    'roles', v_roles,
    'effective_permissions', v_effective_keys,
    'permissions', v_permissions
  );
end;
$$;

revoke all on function private.format_institute_role_json(uuid, uuid) from public, anon, authenticated;
revoke all on function private.format_institute_member_authorization_json(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Authenticated Atomic RBAC & Branch Authorization RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_institute_role(
  p_institute_id uuid,
  p_name text,
  p_description text default null,
  p_permission_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text;
  v_distinct_perm_ids uuid[];
  v_perm_count integer;
  v_role public.institute_roles%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_ROLE_NAME: Role name is required'
      using errcode = '22023';
  end if;

  perform 1 from public.institutes i where i.id = p_institute_id for share;

  select coalesce(array_agg(distinct p_id), '{}'::uuid[])
    into v_distinct_perm_ids
  from unnest(coalesce(p_permission_ids, '{}'::uuid[])) as p_id
  where p_id is not null;

  if coalesce(array_length(v_distinct_perm_ids, 1), 0) > 0 then
    select count(*)::integer into v_perm_count
    from public.institute_permissions p
    where p.id = any(v_distinct_perm_ids);

    if v_perm_count <> array_length(v_distinct_perm_ids, 1) then
      raise exception 'INVALID_PERMISSION_ID: One or more permission IDs do not exist'
        using errcode = '23503';
    end if;

    if not private.is_institute_owner(p_institute_id) then
      if exists (
        select 1
        from public.institute_permissions p
        where p.id = any(v_distinct_perm_ids)
          and not private.has_institute_permission(p_institute_id, p.key)
      ) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot assign permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end if;
  end if;

  insert into public.institute_roles (institute_id, name, description, system_key, status)
  values (p_institute_id, v_clean_name, nullif(btrim(p_description), ''), null, 'active')
  returning * into v_role;

  if coalesce(array_length(v_distinct_perm_ids, 1), 0) > 0 then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, v_role.id, p_id
    from unnest(v_distinct_perm_ids) as p_id
    on conflict (role_id, permission_id) do nothing;
  end if;

  return private.format_institute_role_json(p_institute_id, v_role.id);
end;
$$;

create or replace function public.update_institute_role(
  p_institute_id uuid,
  p_role_id uuid,
  p_name text default null,
  p_description text default null,
  p_set_description boolean default false,
  p_status text default null,
  p_permission_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.institute_roles%rowtype;
  v_next_name text;
  v_next_desc text;
  v_next_status text;
  v_distinct_perm_ids uuid[];
  v_perm_count integer;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id
  for update;

  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role.status = 'archived' then
    raise exception 'ROLE_ARCHIVED: Archived roles cannot be modified'
      using errcode = '23514';
  end if;

  if not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot modify a role holding permissions beyond your own authority'
      using errcode = '42501';
  end if;

  if p_permission_ids is not null then
    select coalesce(array_agg(distinct p_id), '{}'::uuid[])
      into v_distinct_perm_ids
    from unnest(p_permission_ids) as p_id
    where p_id is not null;

    if coalesce(array_length(v_distinct_perm_ids, 1), 0) > 0 then
      select count(*)::integer into v_perm_count
      from public.institute_permissions p
      where p.id = any(v_distinct_perm_ids);

      if v_perm_count <> array_length(v_distinct_perm_ids, 1) then
        raise exception 'INVALID_PERMISSION_ID: One or more permission IDs do not exist'
          using errcode = '23503';
      end if;

      if not private.is_institute_owner(p_institute_id) then
        if exists (
          select 1
          from public.institute_permissions p
          where p.id = any(v_distinct_perm_ids)
            and not private.has_institute_permission(p_institute_id, p.key)
        ) then
          raise exception 'PRIVILEGE_ESCALATION: Cannot assign permissions beyond your own authority'
            using errcode = '42501';
        end if;
      end if;
    end if;
  end if;

  v_next_name := case
    when p_name is not null then nullif(btrim(p_name), '')
    else v_role.name
  end;
  if v_next_name is null then
    raise exception 'INVALID_ROLE_NAME: Role name cannot be empty' using errcode = '22023';
  end if;

  v_next_desc := case
    when p_set_description then nullif(btrim(p_description), '')
    else v_role.description
  end;

  v_next_status := coalesce(p_status, v_role.status);

  update public.institute_roles
  set name = v_next_name,
      description = v_next_desc,
      status = v_next_status
  where institute_id = p_institute_id
    and id = p_role_id;

  if p_permission_ids is not null then
    delete from public.institute_role_permissions rp
    where rp.institute_id = p_institute_id
      and rp.role_id = p_role_id
      and not (rp.permission_id = any(v_distinct_perm_ids));

    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, p_role_id, p_id
    from unnest(v_distinct_perm_ids) as p_id
    on conflict (role_id, permission_id) do nothing;
  end if;

  return private.format_institute_role_json(p_institute_id, p_role_id);
end;
$$;

create or replace function public.archive_institute_role(
  p_institute_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.institute_roles%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id
  for update;

  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role.system_key is not null then
    raise exception 'SYSTEM_ROLE_PROTECTED: Predefined system roles cannot be archived'
      using errcode = '42501';
  end if;

  if v_role.status = 'archived' then
    raise exception 'ROLE_ALREADY_ARCHIVED: Role is already archived'
      using errcode = '23514';
  end if;

  if not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot archive a role holding permissions beyond your own authority'
      using errcode = '42501';
  end if;

  update public.institute_roles
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_role_id;

  return private.format_institute_role_json(p_institute_id, p_role_id);
end;
$$;

create or replace function public.set_institute_member_roles(
  p_institute_id uuid,
  p_member_id uuid,
  p_role_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_distinct_role_ids uuid[];
  v_active_role_count integer;
  v_removed_role_id uuid;
  v_role_id uuid;
  v_had_admin boolean := false;
  v_will_have_admin boolean := false;
  v_has_explicit_branches boolean := false;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner role assignments'
      using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct r_id), '{}'::uuid[])
    into v_distinct_role_ids
  from unnest(coalesce(p_role_ids, '{}'::uuid[])) as r_id
  where r_id is not null;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) > 0 then
    if v_member.status <> 'active' then
      raise exception 'INACTIVE_MEMBER: Only active members can be assigned roles'
        using errcode = '23514';
    end if;

    select count(*)::integer into v_active_role_count
    from public.institute_roles r
    where r.institute_id = p_institute_id
      and r.id = any(v_distinct_role_ids)
      and r.status = 'active';

    if v_active_role_count <> array_length(v_distinct_role_ids, 1) then
      raise exception 'INVALID_ROLE: One or more roles do not exist in this institute or are not active'
        using errcode = '23503';
    end if;
  end if;

  if not private.is_institute_owner(p_institute_id) then
    for v_role_id in select unnest(v_distinct_role_ids)
    loop
      if not private.actor_has_all_role_permissions(p_institute_id, v_role_id) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot assign a role with permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end loop;

    for v_removed_role_id in
      select mr.role_id
      from public.institute_member_roles mr
      where mr.institute_id = p_institute_id
        and mr.member_id = p_member_id
        and not (mr.role_id = any(v_distinct_role_ids))
    loop
      if not private.actor_has_all_role_permissions(p_institute_id, v_removed_role_id) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot revoke a role with permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end loop;
  end if;

  select exists (
    select 1
    from public.institute_member_roles mr
    inner join public.institute_roles r
      on r.institute_id = mr.institute_id
     and r.id = mr.role_id
    where mr.institute_id = p_institute_id
      and mr.member_id = p_member_id
      and r.system_key = 'administrator'
  ) into v_had_admin;

  select exists (
    select 1
    from public.institute_roles r
    where r.institute_id = p_institute_id
      and r.id = any(v_distinct_role_ids)
      and r.system_key = 'administrator'
  ) into v_will_have_admin;

  if not v_had_admin and v_will_have_admin and v_member.branch_access_type = 'selected' then
    select exists (
      select 1
      from public.institute_member_branches imb
      where imb.institute_id = p_institute_id
        and imb.member_id = p_member_id
    ) into v_has_explicit_branches;

    if not v_has_explicit_branches then
      if not private.actor_has_all_branch_access(p_institute_id) then
        raise exception 'BRANCH_ACCESS_ESCALATION: Cannot assign Administrator role without all-branch delegation authority'
          using errcode = '42501';
      end if;

      update public.institute_members
      set branch_access_type = 'all'
      where institute_id = p_institute_id
        and id = p_member_id;
    end if;
  end if;

  delete from public.institute_member_roles mr
  where mr.institute_id = p_institute_id
    and mr.member_id = p_member_id
    and not (mr.role_id = any(v_distinct_role_ids));

  insert into public.institute_member_roles (institute_id, member_id, role_id)
  select p_institute_id, p_member_id, r_id
  from unnest(v_distinct_role_ids) as r_id
  on conflict (member_id, role_id) do nothing;

  return private.format_institute_member_authorization_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.assign_institute_member_role(
  p_institute_id uuid,
  p_member_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_role public.institute_roles%rowtype;
  v_already_assigned boolean := false;
  v_has_explicit_branches boolean := false;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner role assignments'
      using errcode = '42501';
  end if;

  if v_member.status <> 'active' then
    raise exception 'INACTIVE_MEMBER: Only active members can be assigned roles'
      using errcode = '23514';
  end if;

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id;

  if not found or v_role.status <> 'active' then
    raise exception 'INVALID_ROLE: Role does not exist in this institute or is not active'
      using errcode = '23503';
  end if;

  if not private.is_institute_owner(p_institute_id)
     and not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot assign a role with permissions beyond your own authority'
      using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.institute_member_roles mr
    where mr.institute_id = p_institute_id
      and mr.member_id = p_member_id
      and mr.role_id = p_role_id
  ) into v_already_assigned;

  if not v_already_assigned and v_role.system_key = 'administrator' and v_member.branch_access_type = 'selected' then
    select exists (
      select 1
      from public.institute_member_branches imb
      where imb.institute_id = p_institute_id
        and imb.member_id = p_member_id
    ) into v_has_explicit_branches;

    if not v_has_explicit_branches then
      if not private.actor_has_all_branch_access(p_institute_id) then
        raise exception 'BRANCH_ACCESS_ESCALATION: Cannot assign Administrator role without all-branch delegation authority'
          using errcode = '42501';
      end if;

      update public.institute_members
      set branch_access_type = 'all'
      where institute_id = p_institute_id
        and id = p_member_id;
    end if;
  end if;

  insert into public.institute_member_roles (institute_id, member_id, role_id)
  values (p_institute_id, p_member_id, p_role_id)
  on conflict (member_id, role_id) do nothing;

  return private.format_institute_member_authorization_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.revoke_institute_member_role(
  p_institute_id uuid,
  p_member_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_role public.institute_roles%rowtype;
  v_deleted integer := 0;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner role assignments'
      using errcode = '42501';
  end if;

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id;

  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not private.is_institute_owner(p_institute_id)
     and not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot revoke a role with permissions beyond your own authority'
      using errcode = '42501';
  end if;

  delete from public.institute_member_roles mr
  where mr.institute_id = p_institute_id
    and mr.member_id = p_member_id
    and mr.role_id = p_role_id;

  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    raise exception 'ROLE_ASSIGNMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  return private.format_institute_member_authorization_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.set_institute_member_branch_access(
  p_institute_id uuid,
  p_member_id uuid,
  p_branch_access_type text,
  p_branch_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_distinct_branch_ids uuid[];
  v_valid_branch_count integer;
  v_branch_id uuid;
  v_removed_branch_id uuid;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or (
       not private.has_institute_permission(p_institute_id, 'members.manage')
       and not private.has_institute_permission(p_institute_id, 'branches.manage')
     ) then
    raise exception 'PERMISSION_DENIED: members.manage or branches.manage permission is required'
      using errcode = '42501';
  end if;

  if p_branch_access_type not in ('all', 'selected') then
    raise exception 'INVALID_BRANCH_ACCESS_TYPE: branch_access_type must be all or selected'
      using errcode = '22023';
  end if;

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id then
    if p_branch_access_type = 'selected' then
      raise exception 'OWNER_BRANCH_ACCESS_PROTECTED: Institute owner must retain all-branch access'
        using errcode = '42501';
    end if;
    if not private.is_institute_owner(p_institute_id) then
      raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner branch access'
        using errcode = '42501';
    end if;
  end if;

  select coalesce(array_agg(distinct b_id), '{}'::uuid[])
    into v_distinct_branch_ids
  from unnest(coalesce(p_branch_ids, '{}'::uuid[])) as b_id
  where b_id is not null;

  if p_branch_access_type = 'all' then
    if coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
      raise exception 'INVALID_BRANCH_ASSIGNMENT: branch_ids must be empty when branch_access_type is all'
        using errcode = '22023';
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: Cannot grant all-branch access beyond your own branch scope'
        using errcode = '42501';
    end if;

    update public.institute_members
    set branch_access_type = 'all'
    where institute_id = p_institute_id
      and id = p_member_id;

    delete from public.institute_member_branches imb
    where imb.institute_id = p_institute_id
      and imb.member_id = p_member_id;
  else
    if v_member.branch_access_type = 'all' and not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: Cannot modify branch access for an all-branch member'
        using errcode = '42501';
    end if;

    if coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
      select count(*)::integer into v_valid_branch_count
      from public.institute_branches b
      where b.institute_id = p_institute_id
        and b.id = any(v_distinct_branch_ids)
        and b.status <> 'archived';

      if v_valid_branch_count <> array_length(v_distinct_branch_ids, 1) then
        raise exception 'INVALID_BRANCH: One or more branch IDs do not belong to this institute or are archived'
          using errcode = '23503';
      end if;
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      for v_branch_id in select unnest(v_distinct_branch_ids)
      loop
        if not private.has_branch_access(p_institute_id, v_branch_id) then
          raise exception 'BRANCH_ACCESS_DENIED: Cannot assign branches outside your own authorized scope'
            using errcode = '42501';
        end if;
      end loop;

      for v_removed_branch_id in
        select imb.branch_id
        from public.institute_member_branches imb
        where imb.institute_id = p_institute_id
          and imb.member_id = p_member_id
          and not (imb.branch_id = any(v_distinct_branch_ids))
      loop
        if not private.has_branch_access(p_institute_id, v_removed_branch_id) then
          raise exception 'BRANCH_ACCESS_DENIED: Cannot revoke branches outside your own authorized scope'
            using errcode = '42501';
        end if;
      end loop;
    end if;

    update public.institute_members
    set branch_access_type = 'selected'
    where institute_id = p_institute_id
      and id = p_member_id;

    delete from public.institute_member_branches imb
    where imb.institute_id = p_institute_id
      and imb.member_id = p_member_id
      and not (imb.branch_id = any(v_distinct_branch_ids));

    insert into public.institute_member_branches (institute_id, member_id, branch_id)
    select p_institute_id, p_member_id, b_id
    from unnest(v_distinct_branch_ids) as b_id
    on conflict (member_id, branch_id) do nothing;
  end if;

  return jsonb_build_object(
    'institute_id', p_institute_id,
    'member_id', p_member_id,
    'is_owner', (p_member_id = v_owner_member_id),
    'branch_access_type', p_branch_access_type,
    'assigned_branch_ids', coalesce((
      select jsonb_agg(imb.branch_id order by imb.branch_id)
      from public.institute_member_branches imb
      where imb.institute_id = p_institute_id
        and imb.member_id = p_member_id
    ), '[]'::jsonb)
  );
end;
$$;

-- Restrict authenticated RPCs exclusively to authenticated role (never anon or service_role).
revoke all on function public.create_institute_role(uuid, text, text, uuid[]) from public, anon, service_role;
revoke all on function public.update_institute_role(uuid, uuid, text, text, boolean, text, uuid[]) from public, anon, service_role;
revoke all on function public.archive_institute_role(uuid, uuid) from public, anon, service_role;
revoke all on function public.set_institute_member_roles(uuid, uuid, uuid[]) from public, anon, service_role;
revoke all on function public.assign_institute_member_role(uuid, uuid, uuid) from public, anon, service_role;
revoke all on function public.revoke_institute_member_role(uuid, uuid, uuid) from public, anon, service_role;
revoke all on function public.set_institute_member_branch_access(uuid, uuid, text, uuid[]) from public, anon, service_role;

grant execute on function public.create_institute_role(uuid, text, text, uuid[]) to authenticated;
grant execute on function public.update_institute_role(uuid, uuid, text, text, boolean, text, uuid[]) to authenticated;
grant execute on function public.archive_institute_role(uuid, uuid) to authenticated;
grant execute on function public.set_institute_member_roles(uuid, uuid, uuid[]) to authenticated;
grant execute on function public.assign_institute_member_role(uuid, uuid, uuid) to authenticated;
grant execute on function public.revoke_institute_member_role(uuid, uuid, uuid) to authenticated;
grant execute on function public.set_institute_member_branch_access(uuid, uuid, text, uuid[]) to authenticated;
