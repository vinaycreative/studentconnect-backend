-- Migration 15: Institute Employee and Professor Management Permissions, RLS Tightening, Triggers, and Atomic RPCs
-- Authority: docs/database/01-foundation.md, docs/domains/foundation.md, docs/features/institute-employees-professors.md

-- ---------------------------------------------------------------------------
-- 1. Register Employee & Professor Read Permissions & Update Administrator Role
-- ---------------------------------------------------------------------------
insert into public.institute_permissions (key, module, description)
values
  ('employees.read', 'employees', 'View institute employee profiles'),
  ('professors.read', 'professors', 'View institute professor profiles')
on conflict (key) do nothing;

-- Backfill employees.read and professors.read onto existing predefined Administrator roles.
-- Other predefined roles (receptionist, accountant, counselor, professor) remain unchanged.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in ('employees.read', 'professors.read')
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Supporting Indexes for Paginated Directory Listing
-- ---------------------------------------------------------------------------
create index if not exists idx_institute_employees_institute_created
  on public.institute_employees (institute_id, created_at desc);

create index if not exists idx_institute_professors_institute_created
  on public.institute_professors (institute_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Private Authorization & Code Allocation Helpers
-- ---------------------------------------------------------------------------

-- Extend member read visibility to authorized employee and professor readers within branch scope.
create or replace function private.can_access_institute_member(
  p_institute_id uuid,
  p_target_member_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.institute_members target_m
    where target_m.institute_id = p_institute_id
      and target_m.id = p_target_member_id
      and (p_institute_id in (select private.user_institute_ids()))
      and (
        target_m.auth_id = (select private.current_institute_auth_id())
        or (
          (
            private.is_institute_owner(p_institute_id)
            or private.has_institute_permission(p_institute_id, 'members.read')
            or private.has_institute_permission(p_institute_id, 'members.manage')
            or private.has_institute_permission(p_institute_id, 'members.invite')
            or private.has_institute_permission(p_institute_id, 'employees.read')
            or private.has_institute_permission(p_institute_id, 'employees.manage')
            or private.has_institute_permission(p_institute_id, 'professors.read')
            or private.has_institute_permission(p_institute_id, 'professors.manage')
            or private.has_institute_permission(p_institute_id, 'roles.manage')
            or private.has_institute_permission(p_institute_id, 'branches.manage')
          )
          and (
            private.actor_has_all_branch_access(p_institute_id)
            or (
              target_m.branch_access_type = 'selected'
              and (
                not exists (
                  select 1
                  from public.institute_member_branches imb
                  where imb.institute_id = p_institute_id
                    and imb.member_id = target_m.id
                )
                or exists (
                  select 1
                  from public.institute_member_branches imb
                  where imb.institute_id = p_institute_id
                    and imb.member_id = target_m.id
                    and imb.branch_id in (select private.authorized_branch_ids(p_institute_id))
                )
              )
            )
          )
        )
      )
  );
$$;

-- Evaluates whether the current actor can create/update employee or professor profiles
-- for p_target_member_id (enforces owner protection and full branch-scope containment).
create or replace function private.can_manage_institute_member_profile(
  p_institute_id uuid,
  p_target_member_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.institutes i
    inner join public.institute_members target_m
      on target_m.institute_id = i.id
     and target_m.id = p_target_member_id
    where i.id = p_institute_id
      and (p_institute_id in (select private.user_institute_ids()))
      and (
        private.is_institute_owner(p_institute_id)
        or (
          target_m.id <> i.owner_member_id
          and (
            private.actor_has_all_branch_access(p_institute_id)
            or (
              target_m.branch_access_type = 'selected'
              and not exists (
                select 1
                from public.institute_member_branches imb
                where imb.institute_id = p_institute_id
                  and imb.member_id = target_m.id
                  and not private.has_branch_access(p_institute_id, imb.branch_id)
              )
            )
          )
        )
      )
  );
$$;

revoke all on function private.can_manage_institute_member_profile(uuid, uuid) from public, anon;
grant execute on function private.can_manage_institute_member_profile(uuid, uuid) to authenticated, service_role;

create or replace function private.allocate_employee_code(p_institute_id uuid)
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
    v_candidate := 'EMP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1
      from public.institute_employees e
      where e.institute_id = p_institute_id
        and e.employee_code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'EMPLOYEE_CODE_ALLOCATION_FAILED: Unable to allocate unique employee code'
    using errcode = '23505';
end;
$$;

create or replace function private.allocate_professor_code(p_institute_id uuid)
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
    v_candidate := 'PROF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1
      from public.institute_professors p
      where p.institute_id = p_institute_id
        and p.professor_code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'PROFESSOR_CODE_ALLOCATION_FAILED: Unable to allocate unique professor code'
    using errcode = '23505';
end;
$$;

revoke all on function private.allocate_employee_code(uuid) from public, anon, authenticated;
revoke all on function private.allocate_professor_code(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Lifecycle Integrity Triggers on institute_employees & institute_professors
-- ---------------------------------------------------------------------------
create or replace function private.validate_employee_lifecycle_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'archived' then
    raise exception 'EMPLOYEE_ARCHIVED: Archived employees cannot be modified'
      using errcode = '23514';
  end if;

  if old.status = 'terminated' then
    if new.status not in ('terminated', 'archived') then
      raise exception 'EMPLOYEE_TERMINATED: Terminated employees cannot be reactivated or deactivated'
        using errcode = '23514';
    end if;
    if new.designation is distinct from old.designation
       or new.employment_type is distinct from old.employment_type
       or new.joining_date is distinct from old.joining_date
       or new.leaving_date is distinct from old.leaving_date then
      raise exception 'EMPLOYEE_TERMINATED: Terminated employees cannot be modified'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.validate_professor_lifecycle_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'archived' then
    raise exception 'PROFESSOR_ARCHIVED: Archived professors cannot be modified'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.validate_employee_lifecycle_update() from public, anon, authenticated;
revoke all on function private.validate_professor_lifecycle_update() from public, anon, authenticated;

drop trigger if exists trg_institute_employees_validate_lifecycle on public.institute_employees;
create trigger trg_institute_employees_validate_lifecycle
  before update on public.institute_employees
  for each row
  execute function private.validate_employee_lifecycle_update();

drop trigger if exists trg_institute_professors_validate_lifecycle on public.institute_professors;
create trigger trg_institute_professors_validate_lifecycle
  before update on public.institute_professors
  for each row
  execute function private.validate_professor_lifecycle_update();

-- ---------------------------------------------------------------------------
-- 5. Tighten Grants & RLS Policies on institute_employees & institute_professors
-- ---------------------------------------------------------------------------
revoke insert, update on table public.institute_employees from authenticated;
grant insert (
  institute_id, member_id, employee_code, designation, employment_type, joining_date, leaving_date, status
) on table public.institute_employees to authenticated;
grant update (
  designation, employment_type, joining_date, leaving_date, status
) on table public.institute_employees to authenticated;

drop policy if exists institute_employees_select_member on public.institute_employees;
create policy institute_employees_select_member
  on public.institute_employees
  for select
  to authenticated
  using (
    institute_id in (select private.user_institute_ids())
    and (
      member_id = (select private.current_institute_member_id(institute_id))
      or (
        (
          (select private.has_institute_permission(institute_id, 'employees.read'))
          or (select private.has_institute_permission(institute_id, 'employees.manage'))
        )
        and (select private.can_access_institute_member(institute_id, member_id))
      )
    )
  );

drop policy if exists institute_employees_insert_authorized on public.institute_employees;
create policy institute_employees_insert_authorized
  on public.institute_employees
  for insert
  to authenticated
  with check (
    (select private.has_institute_permission(institute_id, 'employees.manage'))
    and (select private.can_manage_institute_member_profile(institute_id, member_id))
  );

drop policy if exists institute_employees_update_authorized on public.institute_employees;
create policy institute_employees_update_authorized
  on public.institute_employees
  for update
  to authenticated
  using (
    status <> 'archived'
    and (select private.has_institute_permission(institute_id, 'employees.manage'))
    and (select private.can_manage_institute_member_profile(institute_id, member_id))
  )
  with check (
    (select private.has_institute_permission(institute_id, 'employees.manage'))
    and (select private.can_manage_institute_member_profile(institute_id, member_id))
  );

revoke insert, update on table public.institute_professors from authenticated;
grant insert (
  institute_id, member_id, professor_code, qualifications, teaching_experience_months, bio, status
) on table public.institute_professors to authenticated;
grant update (
  qualifications, teaching_experience_months, bio, status
) on table public.institute_professors to authenticated;

drop policy if exists institute_professors_select_member on public.institute_professors;
create policy institute_professors_select_member
  on public.institute_professors
  for select
  to authenticated
  using (
    institute_id in (select private.user_institute_ids())
    and (
      member_id = (select private.current_institute_member_id(institute_id))
      or (
        (
          (select private.has_institute_permission(institute_id, 'professors.read'))
          or (select private.has_institute_permission(institute_id, 'professors.manage'))
        )
        and (select private.can_access_institute_member(institute_id, member_id))
      )
    )
  );

drop policy if exists institute_professors_insert_authorized on public.institute_professors;
create policy institute_professors_insert_authorized
  on public.institute_professors
  for insert
  to authenticated
  with check (
    (select private.has_institute_permission(institute_id, 'professors.manage'))
    and (select private.can_manage_institute_member_profile(institute_id, member_id))
  );

drop policy if exists institute_professors_update_authorized on public.institute_professors;
create policy institute_professors_update_authorized
  on public.institute_professors
  for update
  to authenticated
  using (
    status <> 'archived'
    and (select private.has_institute_permission(institute_id, 'professors.manage'))
    and (select private.can_manage_institute_member_profile(institute_id, member_id))
  )
  with check (
    (select private.has_institute_permission(institute_id, 'professors.manage'))
    and (select private.can_manage_institute_member_profile(institute_id, member_id))
  );

-- ---------------------------------------------------------------------------
-- 6. Internal Member Creation & Combined Formatting Helpers
-- ---------------------------------------------------------------------------
create or replace function private.create_institute_member_internal(
  p_institute_id uuid,
  p_first_name text,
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
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_first_name text;
  v_distinct_role_ids uuid[] := '{}'::uuid[];
  v_distinct_branch_ids uuid[] := '{}'::uuid[];
  v_active_role_count integer;
  v_valid_branch_count integer;
  v_has_admin_role boolean := false;
  v_effective_branch_access_type text;
  v_role_id uuid;
  v_branch_id uuid;
  v_member_id uuid;
begin
  if not private.has_institute_permission(p_institute_id, 'members.manage') then
    raise exception 'PERMISSION_DENIED: members.manage permission is required to create a new member'
      using errcode = '42501';
  end if;

  v_clean_first_name := nullif(btrim(coalesce(p_first_name, '')), '');
  if v_clean_first_name is null then
    raise exception 'INVALID_MEMBER_NAME: first_name is required'
      using errcode = '22023';
  end if;

  if p_notification_preferences is null or jsonb_typeof(p_notification_preferences) <> 'object' then
    raise exception 'INVALID_NOTIFICATION_PREFERENCES: notification_preferences must be a JSON object'
      using errcode = '22023';
  end if;

  if p_date_of_birth is not null and p_date_of_birth > current_date then
    raise exception 'INVALID_DATE_OF_BIRTH: date_of_birth cannot be in the future'
      using errcode = '22023';
  end if;

  if p_role_ids is not null then
    select coalesce(array_agg(distinct r_id), '{}'::uuid[])
      into v_distinct_role_ids
    from unnest(p_role_ids) as r_id
    where r_id is not null;
  end if;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) > 0 then
    if not private.has_institute_permission(p_institute_id, 'roles.manage') then
      raise exception 'PERMISSION_DENIED: roles.manage permission is required to assign roles'
        using errcode = '42501';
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

    if not private.is_institute_owner(p_institute_id) then
      for v_role_id in select unnest(v_distinct_role_ids)
      loop
        if not private.actor_has_all_role_permissions(p_institute_id, v_role_id) then
          raise exception 'PRIVILEGE_ESCALATION: Cannot assign a role with permissions beyond your own authority'
            using errcode = '42501';
        end if;
      end loop;
    end if;

    select exists (
      select 1
      from public.institute_roles r
      where r.institute_id = p_institute_id
        and r.id = any(v_distinct_role_ids)
        and r.system_key = 'administrator'
    ) into v_has_admin_role;
  end if;

  if p_branch_ids is not null then
    select coalesce(array_agg(distinct b_id), '{}'::uuid[])
      into v_distinct_branch_ids
    from unnest(p_branch_ids) as b_id
    where b_id is not null;
  end if;

  if p_branch_access_type is not null then
    if p_branch_access_type not in ('all', 'selected') then
      raise exception 'INVALID_BRANCH_ACCESS_TYPE: branch_access_type must be all or selected'
        using errcode = '22023';
    end if;
    v_effective_branch_access_type := p_branch_access_type;
  elsif coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
    v_effective_branch_access_type := 'selected';
  elsif v_has_admin_role then
    v_effective_branch_access_type := 'all';
  else
    v_effective_branch_access_type := 'selected';
  end if;

  if v_effective_branch_access_type = 'all' then
    if coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
      raise exception 'INVALID_BRANCH_ASSIGNMENT: branch_ids must be empty when branch_access_type is all'
        using errcode = '22023';
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: Cannot grant all-branch access beyond your own branch scope'
        using errcode = '42501';
    end if;
  else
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

      if not private.actor_has_all_branch_access(p_institute_id) then
        for v_branch_id in select unnest(v_distinct_branch_ids)
        loop
          if not private.has_branch_access(p_institute_id, v_branch_id) then
            raise exception 'BRANCH_ACCESS_DENIED: Cannot assign branches outside your own authorized scope'
              using errcode = '42501';
          end if;
        end loop;
      end if;
    end if;
  end if;

  insert into public.institute_members (
    institute_id,
    auth_id,
    first_name,
    last_name,
    email,
    phone,
    avatar_url,
    date_of_birth,
    gender,
    address,
    branch_access_type,
    notification_preferences,
    status
  ) values (
    p_institute_id,
    null,
    v_clean_first_name,
    nullif(btrim(p_last_name), ''),
    nullif(lower(btrim(p_email)), ''),
    nullif(btrim(p_phone), ''),
    nullif(btrim(p_avatar_url), ''),
    p_date_of_birth,
    nullif(btrim(p_gender), ''),
    nullif(btrim(p_address), ''),
    v_effective_branch_access_type,
    p_notification_preferences,
    'active'
  )
  returning id into v_member_id;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) > 0 then
    insert into public.institute_member_roles (institute_id, member_id, role_id)
    select p_institute_id, v_member_id, r_id
    from unnest(v_distinct_role_ids) as r_id
    on conflict (member_id, role_id) do nothing;
  end if;

  if v_effective_branch_access_type = 'selected'
     and coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
    insert into public.institute_member_branches (institute_id, member_id, branch_id)
    select p_institute_id, v_member_id, b_id
    from unnest(v_distinct_branch_ids) as b_id
    on conflict (member_id, branch_id) do nothing;
  end if;

  return v_member_id;
end;
$$;

create or replace function private.format_staff_member_json(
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
  v_roles jsonb;
  v_branch_ids jsonb;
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

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'system_key', r.system_key,
        'status', r.status
      ) order by r.name
    ),
    '[]'::jsonb
  )
  into v_roles
  from public.institute_member_roles mr
  inner join public.institute_roles r
    on r.institute_id = mr.institute_id
   and r.id = mr.role_id
  where mr.institute_id = p_institute_id
    and mr.member_id = p_member_id;

  select coalesce(jsonb_agg(imb.branch_id order by imb.branch_id), '[]'::jsonb)
    into v_branch_ids
  from public.institute_member_branches imb
  where imb.institute_id = p_institute_id
    and imb.member_id = p_member_id;

  return jsonb_build_object(
    'id', v_member.id,
    'institute_id', v_member.institute_id,
    'auth_id', v_member.auth_id,
    'first_name', v_member.first_name,
    'last_name', v_member.last_name,
    'email', v_member.email,
    'phone', v_member.phone,
    'avatar_url', v_member.avatar_url,
    'date_of_birth', v_member.date_of_birth,
    'gender', v_member.gender,
    'address', v_member.address,
    'branch_access_type', v_member.branch_access_type,
    'status', v_member.status,
    'is_owner', (v_member.id = v_owner_member_id),
    'has_crm_access', (v_member.auth_id is not null and v_member.status = 'active'),
    'roles', v_roles,
    'assigned_branch_ids', v_branch_ids
  );
end;
$$;

create or replace function private.format_institute_employee_json(
  p_institute_id uuid,
  p_employee_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_emp public.institute_employees%rowtype;
  v_prof public.institute_professors%rowtype;
  v_prof_json jsonb := null;
  v_can_read_prof boolean;
begin
  select e.* into v_emp
  from public.institute_employees e
  where e.institute_id = p_institute_id
    and e.id = p_employee_id;

  if not found then
    return null;
  end if;

  v_can_read_prof :=
    v_emp.member_id = private.current_institute_member_id(p_institute_id)
    or private.is_institute_owner(p_institute_id)
    or private.has_institute_permission(p_institute_id, 'professors.read')
    or private.has_institute_permission(p_institute_id, 'professors.manage');

  if v_can_read_prof then
    select p.* into v_prof
    from public.institute_professors p
    where p.institute_id = p_institute_id
      and p.member_id = v_emp.member_id;

    if found then
      v_prof_json := jsonb_build_object(
        'id', v_prof.id,
        'professor_code', v_prof.professor_code,
        'qualifications', v_prof.qualifications,
        'teaching_experience_months', v_prof.teaching_experience_months,
        'status', v_prof.status
      );
    end if;
  end if;

  return jsonb_build_object(
    'id', v_emp.id,
    'institute_id', v_emp.institute_id,
    'member_id', v_emp.member_id,
    'employee_code', v_emp.employee_code,
    'designation', v_emp.designation,
    'employment_type', v_emp.employment_type,
    'joining_date', v_emp.joining_date,
    'leaving_date', v_emp.leaving_date,
    'status', v_emp.status,
    'created_at', v_emp.created_at,
    'updated_at', v_emp.updated_at,
    'member', private.format_staff_member_json(p_institute_id, v_emp.member_id),
    'professor_profile', v_prof_json
  );
end;
$$;

create or replace function private.format_institute_professor_json(
  p_institute_id uuid,
  p_professor_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_prof public.institute_professors%rowtype;
  v_emp public.institute_employees%rowtype;
  v_emp_json jsonb := null;
  v_can_read_emp boolean;
begin
  select p.* into v_prof
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.id = p_professor_id;

  if not found then
    return null;
  end if;

  v_can_read_emp :=
    v_prof.member_id = private.current_institute_member_id(p_institute_id)
    or private.is_institute_owner(p_institute_id)
    or private.has_institute_permission(p_institute_id, 'employees.read')
    or private.has_institute_permission(p_institute_id, 'employees.manage');

  if v_can_read_emp then
    select e.* into v_emp
    from public.institute_employees e
    where e.institute_id = p_institute_id
      and e.member_id = v_prof.member_id;

    if found then
      v_emp_json := jsonb_build_object(
        'id', v_emp.id,
        'employee_code', v_emp.employee_code,
        'designation', v_emp.designation,
        'employment_type', v_emp.employment_type,
        'joining_date', v_emp.joining_date,
        'leaving_date', v_emp.leaving_date,
        'status', v_emp.status
      );
    end if;
  end if;

  return jsonb_build_object(
    'id', v_prof.id,
    'institute_id', v_prof.institute_id,
    'member_id', v_prof.member_id,
    'professor_code', v_prof.professor_code,
    'qualifications', v_prof.qualifications,
    'teaching_experience_months', v_prof.teaching_experience_months,
    'bio', v_prof.bio,
    'status', v_prof.status,
    'created_at', v_prof.created_at,
    'updated_at', v_prof.updated_at,
    'member', private.format_staff_member_json(p_institute_id, v_prof.member_id),
    'employee_profile', v_emp_json
  );
end;
$$;

revoke all on function private.create_institute_member_internal(
  uuid, text, text, text, text, text, date, text, text, jsonb, text, uuid[], uuid[]
) from public, anon, authenticated;
revoke all on function private.format_staff_member_json(uuid, uuid) from public, anon, authenticated;
revoke all on function private.format_institute_employee_json(uuid, uuid) from public, anon, authenticated;
revoke all on function private.format_institute_professor_json(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Authenticated Atomic Employee Management RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_institute_employee(
  p_institute_id uuid,
  p_designation text,
  p_employment_type text,
  p_joining_date date default null,
  p_leaving_date date default null,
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
  v_clean_designation text;
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_target_member_id uuid;
  v_code text;
  v_employee_id uuid;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'employees.manage') then
    raise exception 'PERMISSION_DENIED: employees.manage permission is required'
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

  v_clean_designation := nullif(btrim(coalesce(p_designation, '')), '');
  if v_clean_designation is null then
    raise exception 'INVALID_DESIGNATION: designation is required'
      using errcode = '22023';
  end if;

  if p_employment_type not in ('full_time', 'part_time', 'contract', 'temporary') then
    raise exception 'INVALID_EMPLOYMENT_TYPE: Invalid employment_type'
      using errcode = '22023';
  end if;

  if p_joining_date is not null and p_leaving_date is not null and p_leaving_date < p_joining_date then
    raise exception 'INVALID_EMPLOYMENT_DATES: leaving_date cannot precede joining_date'
      using errcode = '22023';
  end if;

  -- Lock parent institute FOR UPDATE, enforce active status, subscription, and employees.limit.
  perform private.lock_and_assert_institute_limit(p_institute_id, 'employees.limit', 1);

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
      raise exception 'OWNER_PROTECTED: Only the institute primary owner can manage the owner employee profile'
        using errcode = '42501';
    end if;

    perform private.assert_actor_can_manage_member(p_institute_id, p_member_id);

    if v_member.status = 'archived' then
      raise exception 'MEMBER_ARCHIVED: Cannot create an employee profile for an archived member'
        using errcode = '23514';
    end if;

    if v_member.status <> 'active' then
      raise exception 'MEMBER_NOT_ACTIVE: Member must be active to create an employee profile'
        using errcode = '23514';
    end if;

    if exists (
      select 1
      from public.institute_employees e
      where e.institute_id = p_institute_id
        and e.member_id = p_member_id
    ) then
      raise exception 'EMPLOYEE_PROFILE_EXISTS: Member already has an employee profile in this institute'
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

  v_code := private.allocate_employee_code(p_institute_id);

  insert into public.institute_employees (
    institute_id,
    member_id,
    employee_code,
    designation,
    employment_type,
    joining_date,
    leaving_date,
    status
  ) values (
    p_institute_id,
    v_target_member_id,
    v_code,
    v_clean_designation,
    p_employment_type,
    p_joining_date,
    p_leaving_date,
    'active'
  )
  returning id into v_employee_id;

  return private.format_institute_employee_json(p_institute_id, v_employee_id);
end;
$$;

create or replace function public.update_institute_employee(
  p_institute_id uuid,
  p_employee_id uuid,
  p_designation text default null,
  p_employment_type text default null,
  p_joining_date date default null,
  p_set_joining_date boolean default false,
  p_leaving_date date default null,
  p_set_leaving_date boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_employee public.institute_employees%rowtype;
  v_next_designation text;
  v_next_employment_type text;
  v_next_joining_date date;
  v_next_leaving_date date;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'employees.manage') then
    raise exception 'PERMISSION_DENIED: employees.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select e.* into v_employee
  from public.institute_employees e
  where e.institute_id = p_institute_id
    and e.id = p_employee_id
  for update;

  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_employee.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can update the owner employee profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_employee.member_id);

  if v_employee.status = 'archived' then
    raise exception 'EMPLOYEE_ARCHIVED: Archived employees cannot be modified'
      using errcode = '23514';
  end if;

  if v_employee.status = 'terminated' then
    raise exception 'EMPLOYEE_TERMINATED: Terminated employees cannot be modified'
      using errcode = '23514';
  end if;

  if p_designation is not null then
    v_next_designation := nullif(btrim(p_designation), '');
    if v_next_designation is null then
      raise exception 'INVALID_DESIGNATION: designation cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_designation := v_employee.designation;
  end if;

  if p_employment_type is not null then
    if p_employment_type not in ('full_time', 'part_time', 'contract', 'temporary') then
      raise exception 'INVALID_EMPLOYMENT_TYPE: Invalid employment_type'
        using errcode = '22023';
    end if;
    v_next_employment_type := p_employment_type;
  else
    v_next_employment_type := v_employee.employment_type;
  end if;

  v_next_joining_date := case when p_set_joining_date then p_joining_date else v_employee.joining_date end;
  v_next_leaving_date := case when p_set_leaving_date then p_leaving_date else v_employee.leaving_date end;

  if v_next_joining_date is not null and v_next_leaving_date is not null and v_next_leaving_date < v_next_joining_date then
    raise exception 'INVALID_EMPLOYMENT_DATES: leaving_date cannot precede joining_date'
      using errcode = '22023';
  end if;

  update public.institute_employees
  set designation = v_next_designation,
      employment_type = v_next_employment_type,
      joining_date = v_next_joining_date,
      leaving_date = v_next_leaving_date
  where institute_id = p_institute_id
    and id = p_employee_id;

  return private.format_institute_employee_json(p_institute_id, p_employee_id);
end;
$$;

create or replace function public.deactivate_institute_employee(
  p_institute_id uuid,
  p_employee_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_employee public.institute_employees%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'employees.manage') then
    raise exception 'PERMISSION_DENIED: employees.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select e.* into v_employee
  from public.institute_employees e
  where e.institute_id = p_institute_id
    and e.id = p_employee_id
  for update;

  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_employee.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can deactivate the owner employee profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_employee.member_id);

  if v_employee.status = 'archived' then
    raise exception 'EMPLOYEE_ARCHIVED: Archived employees cannot be deactivated'
      using errcode = '23514';
  end if;

  if v_employee.status = 'terminated' then
    raise exception 'EMPLOYEE_TERMINATED: Terminated employees cannot be deactivated'
      using errcode = '23514';
  end if;

  if v_employee.status = 'inactive' then
    raise exception 'EMPLOYEE_ALREADY_INACTIVE: Employee is already inactive'
      using errcode = '23514';
  end if;

  update public.institute_employees
  set status = 'inactive'
  where institute_id = p_institute_id
    and id = p_employee_id;

  return private.format_institute_employee_json(p_institute_id, p_employee_id);
end;
$$;

create or replace function public.reactivate_institute_employee(
  p_institute_id uuid,
  p_employee_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_employee public.institute_employees%rowtype;
  v_member public.institute_members%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'employees.manage') then
    raise exception 'PERMISSION_DENIED: employees.manage permission is required'
      using errcode = '42501';
  end if;

  -- Lock parent institute FOR UPDATE and enforce active status, subscription, and employees.limit.
  perform private.lock_and_assert_institute_limit(p_institute_id, 'employees.limit', 1);

  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select e.* into v_employee
  from public.institute_employees e
  where e.institute_id = p_institute_id
    and e.id = p_employee_id
  for update;

  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_employee.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can reactivate the owner employee profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_employee.member_id);

  if v_employee.status = 'archived' then
    raise exception 'EMPLOYEE_ARCHIVED: Archived employees cannot be reactivated'
      using errcode = '23514';
  end if;

  if v_employee.status = 'terminated' then
    raise exception 'EMPLOYEE_TERMINATED: Terminated employees cannot be reactivated'
      using errcode = '23514';
  end if;

  if v_employee.status = 'active' then
    raise exception 'EMPLOYEE_ALREADY_ACTIVE: Employee is already active'
      using errcode = '23514';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = v_employee.member_id
  for share;

  if not found or v_member.status = 'archived' then
    raise exception 'MEMBER_ARCHIVED: Cannot reactivate employee when member is archived'
      using errcode = '23514';
  end if;

  if v_member.status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE: Member must be active to reactivate employee profile'
      using errcode = '23514';
  end if;

  update public.institute_employees
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_employee_id;

  return private.format_institute_employee_json(p_institute_id, p_employee_id);
end;
$$;

create or replace function public.terminate_institute_employee(
  p_institute_id uuid,
  p_employee_id uuid,
  p_leaving_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_employee public.institute_employees%rowtype;
  v_next_leaving_date date;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'employees.manage') then
    raise exception 'PERMISSION_DENIED: employees.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select e.* into v_employee
  from public.institute_employees e
  where e.institute_id = p_institute_id
    and e.id = p_employee_id
  for update;

  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_employee.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can terminate the owner employee profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_employee.member_id);

  if v_employee.status = 'archived' then
    raise exception 'EMPLOYEE_ARCHIVED: Archived employees cannot be terminated'
      using errcode = '23514';
  end if;

  if v_employee.status = 'terminated' then
    raise exception 'EMPLOYEE_ALREADY_TERMINATED: Employee is already terminated'
      using errcode = '23514';
  end if;

  v_next_leaving_date := coalesce(p_leaving_date, v_employee.leaving_date);
  if v_employee.joining_date is not null and v_next_leaving_date is not null and v_next_leaving_date < v_employee.joining_date then
    raise exception 'INVALID_EMPLOYMENT_DATES: leaving_date cannot precede joining_date'
      using errcode = '22023';
  end if;

  update public.institute_employees
  set status = 'terminated',
      leaving_date = v_next_leaving_date
  where institute_id = p_institute_id
    and id = p_employee_id;

  return private.format_institute_employee_json(p_institute_id, p_employee_id);
end;
$$;

create or replace function public.archive_institute_employee(
  p_institute_id uuid,
  p_employee_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_employee public.institute_employees%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'employees.manage') then
    raise exception 'PERMISSION_DENIED: employees.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select e.* into v_employee
  from public.institute_employees e
  where e.institute_id = p_institute_id
    and e.id = p_employee_id
  for update;

  if not found then
    raise exception 'EMPLOYEE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_employee.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can archive the owner employee profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_employee.member_id);

  if v_employee.status = 'archived' then
    raise exception 'EMPLOYEE_ALREADY_ARCHIVED: Employee is already archived'
      using errcode = '23514';
  end if;

  update public.institute_employees
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_employee_id;

  return private.format_institute_employee_json(p_institute_id, p_employee_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Authenticated Atomic Professor Management RPCs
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
  v_inst_status text;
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

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  -- External professors do not require employee profiles and do not consume employees.limit.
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

create or replace function public.update_institute_professor(
  p_institute_id uuid,
  p_professor_id uuid,
  p_qualifications text default null,
  p_set_qualifications boolean default false,
  p_teaching_experience_months integer default null,
  p_set_teaching_experience_months boolean default false,
  p_bio text default null,
  p_set_bio boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_professor public.institute_professors%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'professors.manage') then
    raise exception 'PERMISSION_DENIED: professors.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select p.* into v_professor
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.id = p_professor_id
  for update;

  if not found then
    raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_professor.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can update the owner professor profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_professor.member_id);

  if v_professor.status = 'archived' then
    raise exception 'PROFESSOR_ARCHIVED: Archived professors cannot be modified'
      using errcode = '23514';
  end if;

  if p_set_teaching_experience_months and p_teaching_experience_months is not null and p_teaching_experience_months < 0 then
    raise exception 'INVALID_TEACHING_EXPERIENCE: teaching_experience_months must be nonnegative'
      using errcode = '22023';
  end if;

  update public.institute_professors
  set qualifications = case
        when p_set_qualifications then nullif(btrim(p_qualifications), '')
        else v_professor.qualifications
      end,
      teaching_experience_months = case
        when p_set_teaching_experience_months then p_teaching_experience_months
        else v_professor.teaching_experience_months
      end,
      bio = case
        when p_set_bio then nullif(btrim(p_bio), '')
        else v_professor.bio
      end
  where institute_id = p_institute_id
    and id = p_professor_id;

  return private.format_institute_professor_json(p_institute_id, p_professor_id);
end;
$$;

create or replace function public.deactivate_institute_professor(
  p_institute_id uuid,
  p_professor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_professor public.institute_professors%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'professors.manage') then
    raise exception 'PERMISSION_DENIED: professors.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select p.* into v_professor
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.id = p_professor_id
  for update;

  if not found then
    raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_professor.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can deactivate the owner professor profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_professor.member_id);

  if v_professor.status = 'archived' then
    raise exception 'PROFESSOR_ARCHIVED: Archived professors cannot be deactivated'
      using errcode = '23514';
  end if;

  if v_professor.status = 'inactive' then
    raise exception 'PROFESSOR_ALREADY_INACTIVE: Professor is already inactive'
      using errcode = '23514';
  end if;

  update public.institute_professors
  set status = 'inactive'
  where institute_id = p_institute_id
    and id = p_professor_id;

  return private.format_institute_professor_json(p_institute_id, p_professor_id);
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
  v_inst_status text;
  v_owner_member_id uuid;
  v_professor public.institute_professors%rowtype;
  v_member public.institute_members%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'professors.manage') then
    raise exception 'PERMISSION_DENIED: professors.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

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

create or replace function public.archive_institute_professor(
  p_institute_id uuid,
  p_professor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_professor public.institute_professors%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'professors.manage') then
    raise exception 'PERMISSION_DENIED: professors.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select p.* into v_professor
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.id = p_professor_id
  for update;

  if not found then
    raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_professor.member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can archive the owner professor profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_professor.member_id);

  if v_professor.status = 'archived' then
    raise exception 'PROFESSOR_ALREADY_ARCHIVED: Professor is already archived'
      using errcode = '23514';
  end if;

  update public.institute_professors
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_professor_id;

  return private.format_institute_professor_json(p_institute_id, p_professor_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Explicit RPC Execution Grants (authenticated only)
-- ---------------------------------------------------------------------------
revoke all on function public.create_institute_employee(
  uuid, text, text, date, date, uuid, text, text, text, text, text, date, text, text, jsonb, text, uuid[], uuid[]
) from public, anon;
revoke all on function public.update_institute_employee(
  uuid, uuid, text, text, date, boolean, date, boolean
) from public, anon;
revoke all on function public.deactivate_institute_employee(uuid, uuid) from public, anon;
revoke all on function public.reactivate_institute_employee(uuid, uuid) from public, anon;
revoke all on function public.terminate_institute_employee(uuid, uuid, date) from public, anon;
revoke all on function public.archive_institute_employee(uuid, uuid) from public, anon;

revoke all on function public.create_institute_professor(
  uuid, text, integer, text, uuid, text, text, text, text, text, date, text, text, jsonb, text, uuid[], uuid[]
) from public, anon;
revoke all on function public.update_institute_professor(
  uuid, uuid, text, boolean, integer, boolean, text, boolean
) from public, anon;
revoke all on function public.deactivate_institute_professor(uuid, uuid) from public, anon;
revoke all on function public.reactivate_institute_professor(uuid, uuid) from public, anon;
revoke all on function public.archive_institute_professor(uuid, uuid) from public, anon;

grant execute on function public.create_institute_employee(
  uuid, text, text, date, date, uuid, text, text, text, text, text, date, text, text, jsonb, text, uuid[], uuid[]
) to authenticated;
grant execute on function public.update_institute_employee(
  uuid, uuid, text, text, date, boolean, date, boolean
) to authenticated;
grant execute on function public.deactivate_institute_employee(uuid, uuid) to authenticated;
grant execute on function public.reactivate_institute_employee(uuid, uuid) to authenticated;
grant execute on function public.terminate_institute_employee(uuid, uuid, date) to authenticated;
grant execute on function public.archive_institute_employee(uuid, uuid) to authenticated;

grant execute on function public.create_institute_professor(
  uuid, text, integer, text, uuid, text, text, text, text, text, date, text, text, jsonb, text, uuid[], uuid[]
) to authenticated;
grant execute on function public.update_institute_professor(
  uuid, uuid, text, boolean, integer, boolean, text, boolean
) to authenticated;
grant execute on function public.deactivate_institute_professor(uuid, uuid) to authenticated;
grant execute on function public.reactivate_institute_professor(uuid, uuid) to authenticated;
grant execute on function public.archive_institute_professor(uuid, uuid) to authenticated;

