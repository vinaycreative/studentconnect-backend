-- SUB-BE-06: Employee, Staff Account, Professor & Custom Role Quotas
--
-- Scope:
-- 1. Register institute-scoped numeric entitlements:
--      - staff_accounts.limit  (configured in catalog; counting/enforcement deferred pending product policy)
--      - professors.limit      (counts active rows in public.institute_professors)
--      - custom_roles.limit    (counts active rows in public.institute_roles where system_key is null)
--    Reuses existing employees.limit without duplicating it.
-- 2. Publish successor plan versions across Trial (30-day), Starter, Growth, and Professional
--    preserving approved prices, annual billing intervals, trial duration, Boolean features,
--    existing institute/branch/student/employee limits, and historical version immutability.
-- 3. Extend private.get_institute_resource_count and private.build_institute_entitlement_snapshot
--    to include professors.limit and custom_roles.limit (staff_accounts.limit remains untracked).
-- 4. Enforce professors.limit and custom_roles.limit via concurrency-safe table triggers and
--    consistent FOR UPDATE lock ordering in create/reactivate RPCs (preventing FOR SHARE -> FOR UPDATE
--    lock-upgrade deadlocks under concurrent requests).

-- ---------------------------------------------------------------------------
-- 1. Register New Institute-Scoped Numeric Entitlements
-- ---------------------------------------------------------------------------
insert into public.platform_features (
  key, name, description, feature_type, entitlement_scope, unit, status
)
values
  (
    'staff_accounts.limit',
    'Staff Account Limit',
    'Maximum number of staff accounts per institute (counting policy pending product approval)',
    'limit',
    'institute',
    'accounts',
    'active'
  ),
  (
    'professors.limit',
    'Professor Limit',
    'Maximum number of active professors per institute',
    'limit',
    'institute',
    'professors',
    'active'
  ),
  (
    'custom_roles.limit',
    'Custom Role Limit',
    'Maximum number of active custom roles per institute',
    'limit',
    'institute',
    'roles',
    'active'
  )
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Extend Resource Counting & Entitlement Snapshot Helpers
-- ---------------------------------------------------------------------------
create or replace function private.get_institute_resource_count(
  p_institute_id uuid,
  p_feature_key text
)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count bigint := 0;
begin
  if p_feature_key = 'branches.limit' then
    select count(*)::bigint into v_count
    from public.institute_branches b
    where b.institute_id = p_institute_id
      and b.status = 'active';
    return v_count;
  elsif p_feature_key = 'employees.limit' then
    select count(*)::bigint into v_count
    from public.institute_employees e
    where e.institute_id = p_institute_id
      and e.status = 'active';
    return v_count;
  elsif p_feature_key = 'professors.limit' then
    select count(*)::bigint into v_count
    from public.institute_professors p
    where p.institute_id = p_institute_id
      and p.status = 'active';
    return v_count;
  elsif p_feature_key = 'custom_roles.limit' then
    select count(*)::bigint into v_count
    from public.institute_roles r
    where r.institute_id = p_institute_id
      and r.system_key is null
      and r.status = 'active';
    return v_count;
  elsif p_feature_key = 'students.limit' then
    if to_regclass('public.students') is not null then
      execute 'select count(*)::bigint from public.students where institute_id = $1 and status = ''active'''
        into v_count
        using p_institute_id;
    end if;
    return coalesce(v_count, 0);
  end if;

  -- staff_accounts.limit intentionally returns null until counting policy is approved.
  return null;
end;
$$;

revoke all on function private.get_institute_resource_count(uuid, text) from public, anon, authenticated;

create or replace function private.build_institute_entitlement_snapshot(p_institute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_auth_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_latest public.platform_subscriptions%rowtype;
  v_plan_code text;
  v_plan_name text;
  v_derived_status text := 'unsubscribed';
  v_is_effective boolean := false;
  v_entitlements jsonb := '[]'::jsonb;
  v_branches_used bigint := 0;
  v_employees_used bigint := 0;
  v_professors_used bigint := 0;
  v_custom_roles_used bigint := 0;
  v_students_used bigint := 0;
begin
  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id;

  if not found or v_inst_status = 'deactivated' then
    raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_owner_auth_id := private.resolve_institute_owner_auth_id(p_institute_id);

  if v_owner_auth_id is not null then
    select * into v_sub
    from private.resolve_owner_effective_subscription(v_owner_auth_id);

    if v_sub.id is not null then
      v_is_effective := true;
      v_derived_status := 'active';

      select p.code, p.name into v_plan_code, v_plan_name
      from public.platform_plan_versions pv
      inner join public.platform_plans p on p.id = pv.plan_id
      where pv.id = v_sub.plan_version_id;

      select coalesce(jsonb_agg(
        jsonb_build_object(
          'feature_id', f.id,
          'feature_key', f.key,
          'feature_name', f.name,
          'feature_type', f.feature_type,
          'entitlement_scope', f.entitlement_scope,
          'unit', f.unit,
          'is_enabled', coalesce(o.is_enabled, pe.is_enabled, false),
          'limit_value', case
            when not coalesce(o.is_enabled, pe.is_enabled, false) then null
            when o.feature_id is not null then o.limit_value
            else pe.limit_value
          end,
          'unlimited', (
            f.feature_type = 'limit'
            and coalesce(o.is_enabled, pe.is_enabled, false)
            and (
              case
                when o.feature_id is not null then o.limit_value
                else pe.limit_value
              end
            ) is null
          ),
          'source', case
            when o.feature_id is not null then 'override'
            when pe.feature_id is not null then 'plan'
            else 'default_disabled'
          end
        ) order by f.key
      ), '[]'::jsonb)
      into v_entitlements
      from public.platform_features f
      left join public.platform_subscription_overrides o
        on o.subscription_id = v_sub.id
       and o.feature_id = f.id
      left join public.platform_plan_entitlements pe
        on pe.plan_version_id = v_sub.plan_version_id
       and pe.feature_id = f.id
      where f.status = 'active';
    else
      select s.* into v_latest
      from public.platform_subscriptions s
      where s.owner_auth_id = v_owner_auth_id
        and s.starts_at <= now()
      order by s.ends_at desc, s.created_at desc
      limit 1;

      if v_latest.id is not null then
        if v_latest.status = 'cancelled' then
          v_derived_status := 'cancelled';
        elsif v_latest.ends_at <= now() or v_latest.status = 'expired' then
          v_derived_status := 'expired';
        end if;
      end if;

      select coalesce(jsonb_agg(
        jsonb_build_object(
          'feature_id', f.id,
          'feature_key', f.key,
          'feature_name', f.name,
          'feature_type', f.feature_type,
          'entitlement_scope', f.entitlement_scope,
          'unit', f.unit,
          'is_enabled', false,
          'limit_value', null,
          'unlimited', false,
          'source', 'default_disabled'
        ) order by f.key
      ), '[]'::jsonb)
      into v_entitlements
      from public.platform_features f
      where f.status = 'active';
    end if;
  end if;

  v_branches_used := coalesce(private.get_institute_resource_count(p_institute_id, 'branches.limit'), 0);
  v_employees_used := coalesce(private.get_institute_resource_count(p_institute_id, 'employees.limit'), 0);
  v_professors_used := coalesce(private.get_institute_resource_count(p_institute_id, 'professors.limit'), 0);
  v_custom_roles_used := coalesce(private.get_institute_resource_count(p_institute_id, 'custom_roles.limit'), 0);
  v_students_used := coalesce(private.get_institute_resource_count(p_institute_id, 'students.limit'), 0);

  return jsonb_build_object(
    'institute_id', p_institute_id,
    'institute_status', v_inst_status,
    'owner_auth_id', v_owner_auth_id,
    'subscription_status', v_derived_status,
    'is_effective', v_is_effective,
    'business_operations_enabled', (v_is_effective and v_inst_status = 'active'),
    'subscription', case
      when v_sub.id is null then null
      else jsonb_build_object(
        'id', v_sub.id,
        'billing_interval', v_sub.billing_interval,
        'starts_at', v_sub.starts_at,
        'ends_at', v_sub.ends_at,
        'status', v_derived_status,
        'plan', jsonb_build_object(
          'code', v_plan_code,
          'name', v_plan_name
        )
      )
    end,
    'entitlements', v_entitlements,
    'usage', jsonb_build_object(
      'branches.limit', v_branches_used,
      'employees.limit', v_employees_used,
      'professors.limit', v_professors_used,
      'custom_roles.limit', v_custom_roles_used,
      'students.limit', v_students_used
    )
  );
end;
$$;

revoke all on function private.build_institute_entitlement_snapshot(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Concurrency-Safe Quota Triggers for Professors & Custom Roles
-- ---------------------------------------------------------------------------
create or replace function private.enforce_professor_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'active' then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status = 'active'
     and old.institute_id = new.institute_id then
    return new;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, 'professors.limit', 1);
  return new;
end;
$$;

revoke all on function private.enforce_professor_entitlement_limit() from public, anon, authenticated;

drop trigger if exists trg_institute_professors_enforce_limit on public.institute_professors;
create trigger trg_institute_professors_enforce_limit
  before insert or update of status, institute_id on public.institute_professors
  for each row
  execute function private.enforce_professor_entitlement_limit();

create or replace function private.enforce_custom_role_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Predefined system roles never consume custom_roles.limit.
  if new.system_key is not null then
    return new;
  end if;

  if new.status <> 'active' then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status = 'active'
     and old.system_key is null
     and old.institute_id = new.institute_id then
    return new;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, 'custom_roles.limit', 1);
  return new;
end;
$$;

revoke all on function private.enforce_custom_role_entitlement_limit() from public, anon, authenticated;

drop trigger if exists trg_institute_roles_enforce_limit on public.institute_roles;
create trigger trg_institute_roles_enforce_limit
  before insert or update of status, institute_id, system_key on public.institute_roles
  for each row
  execute function private.enforce_custom_role_entitlement_limit();

-- ---------------------------------------------------------------------------
-- 4. Lock-Order Hardening in Professor & Role RPCs (Avoid FOR SHARE -> FOR UPDATE Deadlocks)
-- ---------------------------------------------------------------------------
create or replace function public.create_institute_professor(
  p_institute_id uuid,
  p_qualifications text default null,
  p_teaching_experience_months integer default null,
  p_bio text default null,
  p_member_id uuid default null,
  p_first_name text default null,
  p_last_name text default null,
  p_email text default null,
  p_phone text default null,
  p_avatar_url text default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_address text default null,
  p_notification_preferences jsonb default '{}'::jsonb,
  p_branch_access_type text default null,
  p_branch_ids uuid[] default null,
  p_role_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_target_member_id uuid;
  v_code text;
  v_professor_id uuid;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'professors.manage') then
    raise exception 'PERMISSION_DENIED: professors.manage permission is required'
      using errcode = '42501';
  end if;

  if (p_member_id is null and p_first_name is null)
     or (p_member_id is not null and p_first_name is not null) then
    raise exception 'INVALID_MEMBER_INPUT: Provide either member_id or new member details, not both'
      using errcode = '22023';
  end if;

  if p_member_id is null and not private.has_institute_permission(p_institute_id, 'members.manage') then
    raise exception 'PERMISSION_DENIED: members.manage permission is required to create a new member'
      using errcode = '42501';
  end if;

  if p_teaching_experience_months is not null and p_teaching_experience_months < 0 then
    raise exception 'INVALID_TEACHING_EXPERIENCE: teaching_experience_months must be nonnegative'
      using errcode = '22023';
  end if;

  -- Lock parent institute FOR UPDATE, enforce active status, subscription, and professors.limit.
  -- External professors do not require employee profiles and do not consume employees.limit.
  perform private.lock_and_assert_institute_limit(p_institute_id, 'professors.limit', 1);

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  if p_member_id is not null then
    select m.* into v_member
    from public.institute_members m
    where m.institute_id = p_institute_id
      and m.id = p_member_id
    for update;

    if not found then
      raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_member.id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
      raise exception 'OWNER_PROTECTED: Only the institute primary owner can manage the owner professor profile'
        using errcode = '42501';
    end if;

    perform private.assert_actor_can_manage_member(p_institute_id, p_member_id);

    if v_member.status = 'archived' then
      raise exception 'MEMBER_ARCHIVED: Cannot create a professor profile for an archived member'
        using errcode = '23514';
    end if;

    if v_member.status <> 'active' then
      raise exception 'MEMBER_NOT_ACTIVE: Member must be active to create a professor profile'
        using errcode = '23514';
    end if;

    if exists (
      select 1
      from public.institute_professors p
      where p.institute_id = p_institute_id
        and p.member_id = p_member_id
    ) then
      raise exception 'PROFESSOR_PROFILE_EXISTS: Member already has a professor profile in this institute'
        using errcode = '23505';
    end if;

    v_target_member_id := p_member_id;
  else
    v_target_member_id := private.create_institute_member_internal(
      p_institute_id,
      p_first_name,
      p_last_name,
      p_email,
      p_phone,
      p_avatar_url,
      p_date_of_birth,
      p_gender,
      p_address,
      p_notification_preferences,
      p_branch_access_type,
      p_branch_ids,
      p_role_ids
    );
  end if;

  v_code := private.allocate_professor_code(p_institute_id);

  insert into public.institute_professors (
    institute_id,
    member_id,
    professor_code,
    qualifications,
    teaching_experience_months,
    bio,
    status
  ) values (
    p_institute_id,
    v_target_member_id,
    v_code,
    nullif(btrim(p_qualifications), ''),
    p_teaching_experience_months,
    nullif(btrim(p_bio), ''),
    'active'
  )
  returning id into v_professor_id;

  return private.format_institute_professor_json(p_institute_id, v_professor_id);
end;
$$;

create or replace function public.reactivate_institute_professor(
  p_institute_id uuid,
  p_professor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_professor public.institute_professors%rowtype;
  v_member public.institute_members%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'professors.manage') then
    raise exception 'PERMISSION_DENIED: professors.manage permission is required'
      using errcode = '42501';
  end if;

  -- Lock parent institute FOR UPDATE, enforce active status, subscription, and professors.limit.
  perform private.lock_and_assert_institute_limit(p_institute_id, 'professors.limit', 1);

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select p.* into v_professor
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.id = p_professor_id
  for update;

  if not found then
    raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_professor.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can reactivate the owner professor profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_professor.member_id);

  if v_professor.status = 'archived' then
    raise exception 'PROFESSOR_ARCHIVED: Archived professors cannot be reactivated'
      using errcode = '23514';
  end if;

  if v_professor.status = 'active' then
    raise exception 'PROFESSOR_ALREADY_ACTIVE: Professor is already active'
      using errcode = '23514';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = v_professor.member_id
  for share;

  if not found or v_member.status = 'archived' then
    raise exception 'MEMBER_ARCHIVED: Cannot reactivate professor when member is archived'
      using errcode = '23514';
  end if;

  if v_member.status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE: Member must be active to reactivate professor profile'
      using errcode = '23514';
  end if;

  update public.institute_professors
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_professor_id;

  return private.format_institute_professor_json(p_institute_id, p_professor_id);
end;
$$;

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

  -- Lock parent institute FOR UPDATE, enforce active status, subscription, and custom_roles.limit.
  perform private.lock_and_assert_institute_limit(p_institute_id, 'custom_roles.limit', 1);

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_ROLE_NAME: Role name is required'
      using errcode = '22023';
  end if;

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
  v_inst_status text;
  v_existing_status text;
  v_existing_system_key text;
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

  -- Acquire FOR UPDATE before FOR SHARE when activating a non-active custom role to avoid
  -- lock-upgrade deadlocks under concurrent reactivations.
  if p_status = 'active' then
    select r.status, r.system_key
      into v_existing_status, v_existing_system_key
    from public.institute_roles r
    where r.institute_id = p_institute_id
      and r.id = p_role_id;

    if found and v_existing_system_key is null and v_existing_status <> 'active' then
      perform private.lock_and_assert_institute_limit(p_institute_id, 'custom_roles.limit', 1);
    else
      select i.status into v_inst_status
      from public.institutes i
      where i.id = p_institute_id
      for share;

      if not found or v_inst_status <> 'active' then
        raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
          using errcode = '42501';
      end if;

      perform private.assert_institute_subscription_active(p_institute_id);
    end if;
  else
    select i.status into v_inst_status
    from public.institutes i
    where i.id = p_institute_id
    for share;

    if not found or v_inst_status <> 'active' then
      raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
        using errcode = '42501';
    end if;

    perform private.assert_institute_subscription_active(p_institute_id);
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
    if v_role.system_key is not null and not private.is_institute_owner(p_institute_id) then
      raise exception 'OWNER_PROTECTED: Only the institute primary owner can customize predefined system role permissions'
        using errcode = '42501';
    end if;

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

    if v_role.system_key = 'administrator' then
      if exists (
        select 1
        from public.institute_role_permissions rp
        where rp.institute_id = p_institute_id
          and rp.role_id = p_role_id
          and not (rp.permission_id = any(v_distinct_perm_ids))
      ) then
        raise exception 'SYSTEM_ROLE_PROTECTED: Administrator role permissions cannot be removed'
          using errcode = '42501';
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

-- ---------------------------------------------------------------------------
-- 5. Publish Successor Plan Versions with Approved Workforce & Role Quotas
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_spec record;
  v_plan_id uuid;
  v_plan_status text;
  v_actor_id uuid;
  v_version_id uuid;
  v_version_number integer;
  v_expected jsonb;
  v_feature_count integer;
  v_expected_count integer;
begin
  select a.id
    into v_actor_id
  from public.platform_auth a
  join public.platform_auth_roles ar on ar.auth_id = a.id
  join public.platform_roles r on r.id = ar.role_id
  where r.system_key = 'super_admin'
  order by a.created_at, a.id
  limit 1;

  if v_actor_id is null then
    raise exception 'SUB_BE_06_PLATFORM_ACTOR_MISSING: Cannot attribute successor plan versions without a super_admin account';
  end if;

  for v_spec in
    select *
    from jsonb_to_recordset(
      '[
        {"code":"trial","price":0,"trial_days":30,"branch_limit":1,"student_limit":100,"employee_limit":3,"staff_account_limit":3,"professor_limit":3,"custom_role_limit":3,"email_allowance":null},
        {"code":"starter","price":14999,"trial_days":0,"branch_limit":1,"student_limit":200,"employee_limit":5,"staff_account_limit":10,"professor_limit":10,"custom_role_limit":20,"email_allowance":500},
        {"code":"growth","price":29999,"trial_days":0,"branch_limit":2,"student_limit":400,"employee_limit":10,"staff_account_limit":20,"professor_limit":20,"custom_role_limit":30,"email_allowance":1000},
        {"code":"professional","price":59999,"trial_days":0,"branch_limit":3,"student_limit":500,"employee_limit":20,"staff_account_limit":20,"professor_limit":30,"custom_role_limit":40,"email_allowance":2000}
      ]'::jsonb
    ) as x(
      code text,
      price numeric,
      trial_days integer,
      branch_limit bigint,
      student_limit bigint,
      employee_limit bigint,
      staff_account_limit bigint,
      professor_limit bigint,
      custom_role_limit bigint,
      email_allowance bigint
    )
  loop
    select p.id, p.status
      into v_plan_id, v_plan_status
    from public.platform_plans p
    where p.code = v_spec.code
    for update;

    if not found then
      raise exception 'SUB_BE_06_PLAN_MISSING: Expected plan % does not exist', v_spec.code;
    end if;

    if v_plan_status = 'archived' then
      raise exception 'SUB_BE_06_PLAN_ARCHIVED: Plan % is archived', v_spec.code;
    end if;

    select jsonb_agg(x.value order by x.value ->> 'key')
      into v_expected
    from jsonb_array_elements(
      case
        when v_spec.email_allowance is not null then
          jsonb_build_array(
            jsonb_build_object('key','institutes.limit','is_enabled',true,'limit_value',1),
            jsonb_build_object('key','branches.limit','is_enabled',true,'limit_value',v_spec.branch_limit),
            jsonb_build_object('key','students.limit','is_enabled',true,'limit_value',v_spec.student_limit),
            jsonb_build_object('key','employees.limit','is_enabled',true,'limit_value',v_spec.employee_limit),
            jsonb_build_object('key','staff_accounts.limit','is_enabled',true,'limit_value',v_spec.staff_account_limit),
            jsonb_build_object('key','professors.limit','is_enabled',true,'limit_value',v_spec.professor_limit),
            jsonb_build_object('key','custom_roles.limit','is_enabled',true,'limit_value',v_spec.custom_role_limit),
            jsonb_build_object('key','academic.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','fees.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','student_portal.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','website.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','website.custom_domain','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.email.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.sms.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.whatsapp.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.email.managed_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.sms.managed_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.whatsapp.managed_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.email.institute_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.sms.institute_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.whatsapp.institute_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.email.monthly_allowance','is_enabled',true,'limit_value',v_spec.email_allowance),
            jsonb_build_object('key','communication.sms.monthly_allowance','is_enabled',true,'limit_value',0),
            jsonb_build_object('key','communication.whatsapp.monthly_allowance','is_enabled',true,'limit_value',0),
            jsonb_build_object('key','communication.prepaid_credits.enabled','is_enabled',true,'limit_value',null)
          )
        else
          jsonb_build_array(
            jsonb_build_object('key','institutes.limit','is_enabled',true,'limit_value',1),
            jsonb_build_object('key','branches.limit','is_enabled',true,'limit_value',v_spec.branch_limit),
            jsonb_build_object('key','students.limit','is_enabled',true,'limit_value',v_spec.student_limit),
            jsonb_build_object('key','employees.limit','is_enabled',true,'limit_value',v_spec.employee_limit),
            jsonb_build_object('key','staff_accounts.limit','is_enabled',true,'limit_value',v_spec.staff_account_limit),
            jsonb_build_object('key','professors.limit','is_enabled',true,'limit_value',v_spec.professor_limit),
            jsonb_build_object('key','custom_roles.limit','is_enabled',true,'limit_value',v_spec.custom_role_limit),
            jsonb_build_object('key','academic.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','fees.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','student_portal.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','website.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','website.custom_domain','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.email.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.sms.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.whatsapp.enabled','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.email.managed_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.sms.managed_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.whatsapp.managed_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.email.institute_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.sms.institute_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.whatsapp.institute_provider','is_enabled',true,'limit_value',null),
            jsonb_build_object('key','communication.sms.monthly_allowance','is_enabled',true,'limit_value',0),
            jsonb_build_object('key','communication.whatsapp.monthly_allowance','is_enabled',true,'limit_value',0),
            jsonb_build_object('key','communication.prepaid_credits.enabled','is_enabled',true,'limit_value',null)
          )
      end
    ) as x(value);

    v_expected_count := jsonb_array_length(v_expected);

    select count(*)
      into v_feature_count
    from public.platform_features f
    where f.status = 'active'
      and f.key in (
        select x.value ->> 'key'
        from jsonb_array_elements(v_expected) as x(value)
      );

    if v_feature_count <> v_expected_count then
      raise exception 'SUB_BE_06_FEATURE_CATALOG_INCOMPLETE: Required entitlement keys missing or inactive for %', v_spec.code;
    end if;

    -- Idempotency: reuse exact published version if already present.
    select v.id
      into v_version_id
    from public.platform_plan_versions v
    where v.plan_id = v_plan_id
      and v.billing_interval = 'annual'
      and v.price = v_spec.price
      and v.currency = 'INR'
      and v.trial_days = v_spec.trial_days
      and v.status = 'published'
      and (
        select coalesce(jsonb_agg(jsonb_build_object(
          'key', f.key,
          'is_enabled', e.is_enabled,
          'limit_value', e.limit_value
        ) order by f.key), '[]'::jsonb)
        from public.platform_plan_entitlements e
        join public.platform_features f on f.id = e.feature_id
        where e.plan_version_id = v.id
      ) = v_expected
    order by v.version_number desc
    limit 1;

    if v_version_id is not null then
      continue;
    end if;

    select coalesce(max(v.version_number), 0) + 1
      into v_version_number
    from public.platform_plan_versions v
    where v.plan_id = v_plan_id
      and v.billing_interval = 'annual';

    insert into public.platform_plan_versions (
      plan_id, version_number, billing_interval, price, currency,
      trial_days, effective_from, status, created_by
    ) values (
      v_plan_id, v_version_number, 'annual', v_spec.price, 'INR',
      v_spec.trial_days, clock_timestamp(), 'draft', v_actor_id
    ) returning id into v_version_id;

    insert into public.platform_plan_entitlements (plan_version_id, feature_id, is_enabled, limit_value)
    select v_version_id, f.id, (x.value ->> 'is_enabled')::boolean,
      nullif(x.value ->> 'limit_value', '')::bigint
    from jsonb_array_elements(v_expected) as x(value)
    join public.platform_features f on f.key = x.value ->> 'key'
    where f.status = 'active';

    -- Retire prior published annual version(s); existing subscriptions keep immutable plan_version_id.
    update public.platform_plan_versions
    set status = 'retired'
    where plan_id = v_plan_id
      and billing_interval = 'annual'
      and status = 'published'
      and id <> v_version_id;

    update public.platform_plan_versions
    set status = 'published'
    where id = v_version_id
      and status = 'draft';
  end loop;
end;
$migration$;
