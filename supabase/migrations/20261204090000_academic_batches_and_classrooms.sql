-- Migration 17: Academic Batches and Institute Classrooms
-- Authority: docs/database/02-academic-structure.md, docs/domains/academic-structure.md, docs/database/STANDARDS.md

-- ---------------------------------------------------------------------------
-- 1. Register Batch & Classroom Permissions & Update Predefined Role Mappings
-- ---------------------------------------------------------------------------
insert into public.institute_permissions (key, module, description)
values
  ('academic.batches.read', 'academic', 'View academic batches within authorized branch scope'),
  ('academic.batches.manage', 'academic', 'Create, update, and manage academic batch lifecycles within authorized branch scope'),
  ('academic.classrooms.read', 'academic', 'View institute classrooms within authorized branch scope'),
  ('academic.classrooms.manage', 'academic', 'Create, update, and manage classroom lifecycles within authorized branch scope')
on conflict (key) do nothing;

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

  -- Non-admin predefined roles receive read-only institute, branch, and academic visibility.
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
  from public.institute_roles r
  inner join public.institute_permissions p
    on p.key in (
      'institute.read',
      'branches.read',
      'academic.sessions.read',
      'academic.courses.read',
      'academic.subjects.read',
      'academic.batches.read',
      'academic.classrooms.read'
    )
  where r.institute_id = p_institute_id
    and r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
  on conflict (role_id, permission_id) do nothing;

  return v_roles;
end;
$$;

revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;

-- Backfill new batch & classroom permissions onto existing predefined roles.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in (
    'academic.batches.read',
    'academic.batches.manage',
    'academic.classrooms.read',
    'academic.classrooms.manage'
  )
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in (
    'academic.batches.read',
    'academic.classrooms.read'
  )
where r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
on conflict (role_id, permission_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Tables: academic_batches & institute_classrooms
-- ---------------------------------------------------------------------------

-- 2.1 academic_batches: Branch-level operational student groups associated with courses
create table public.academic_batches (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  branch_id uuid not null,
  course_id uuid not null,
  session_id uuid null,
  code text not null,
  name text not null,
  description text null,
  capacity integer null,
  start_date date null,
  end_date date null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_academic_batches_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_academic_batches_branch
    foreign key (institute_id, branch_id) references public.institute_branches (institute_id, id) on delete restrict,
  constraint fk_academic_batches_course
    foreign key (institute_id, course_id) references public.academic_courses (institute_id, id) on delete restrict,
  constraint fk_academic_batches_session
    foreign key (institute_id, session_id) references public.academic_sessions (institute_id, id) on delete restrict,
  constraint uq_academic_batches_institute_id_id unique (institute_id, id),
  constraint uq_academic_batches_institute_id_code unique (institute_id, code),
  constraint chk_academic_batches_code_nonempty check (btrim(code) <> '' and code = btrim(code)),
  constraint chk_academic_batches_name_nonempty check (btrim(name) <> '' and name = btrim(name)),
  constraint chk_academic_batches_capacity_positive check (capacity is null or capacity > 0),
  constraint chk_academic_batches_dates_valid check (
    start_date is null or end_date is null or end_date >= start_date
  ),
  constraint chk_academic_batches_status check (
    status in ('upcoming', 'active', 'completed', 'cancelled', 'archived')
  )
);

create index idx_academic_batches_institute_branch_status
  on public.academic_batches (institute_id, branch_id, status);

create index idx_academic_batches_institute_course_status
  on public.academic_batches (institute_id, course_id, status);

create index idx_academic_batches_institute_session
  on public.academic_batches (institute_id, session_id);

create trigger trg_academic_batches_set_updated_at
  before update on public.academic_batches
  for each row
  execute function private.set_updated_at();

-- 2.2 institute_classrooms: Branch-owned physical teaching spaces
create table public.institute_classrooms (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  branch_id uuid not null,
  code text not null,
  name text not null,
  capacity integer null,
  description text null,
  amenities jsonb not null default '{}'::jsonb,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_institute_classrooms_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_classrooms_branch
    foreign key (institute_id, branch_id) references public.institute_branches (institute_id, id) on delete restrict,
  constraint uq_institute_classrooms_institute_id_id unique (institute_id, id),
  constraint uq_institute_classrooms_institute_branch_code unique (institute_id, branch_id, code),
  constraint chk_institute_classrooms_code_nonempty check (btrim(code) <> '' and code = btrim(code)),
  constraint chk_institute_classrooms_name_nonempty check (btrim(name) <> '' and name = btrim(name)),
  constraint chk_institute_classrooms_capacity_positive check (capacity is null or capacity > 0),
  constraint chk_institute_classrooms_amenities_object check (
    amenities is not null and jsonb_typeof(amenities) = 'object'
  ),
  constraint chk_institute_classrooms_status check (status in ('active', 'inactive', 'archived'))
);

create index idx_institute_classrooms_institute_branch_status
  on public.institute_classrooms (institute_id, branch_id, status);

create trigger trg_institute_classrooms_set_updated_at
  before update on public.institute_classrooms
  for each row
  execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Private Helpers: Code Allocation, Validation, Capacity & Scheduling Guards
-- ---------------------------------------------------------------------------
create or replace function private.allocate_batch_code(p_institute_id uuid)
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
    v_candidate := 'BAT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1
      from public.academic_batches b
      where b.institute_id = p_institute_id
        and b.code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'BATCH_CODE_ALLOCATION_FAILED: Unable to allocate unique batch code'
    using errcode = '23505';
end;
$$;

create or replace function private.allocate_classroom_code(
  p_institute_id uuid,
  p_branch_id uuid
)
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
    v_candidate := 'CLS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1
      from public.institute_classrooms c
      where c.institute_id = p_institute_id
        and c.branch_id = p_branch_id
        and c.code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'CLASSROOM_CODE_ALLOCATION_FAILED: Unable to allocate unique classroom code'
    using errcode = '23505';
end;
$$;

create or replace function private.is_valid_classroom_amenities(p_amenities jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_val jsonb;
  v_elem jsonb;
  v_seen text[] := '{}'::text[];
  v_elem_text text;
begin
  if p_amenities is null or jsonb_typeof(p_amenities) <> 'object' then
    return false;
  end if;

  for v_key, v_val in select * from jsonb_each(p_amenities) loop
    if v_key not in (
      'has_projector',
      'has_smart_board',
      'has_whiteboard',
      'has_ac',
      'has_audio_system',
      'has_wifi',
      'has_recording_setup',
      'is_wheelchair_accessible',
      'seating_type',
      'equipment',
      'notes'
    ) then
      return false;
    end if;

    if v_key in (
      'has_projector',
      'has_smart_board',
      'has_whiteboard',
      'has_ac',
      'has_audio_system',
      'has_wifi',
      'has_recording_setup',
      'is_wheelchair_accessible'
    ) then
      if jsonb_typeof(v_val) <> 'boolean' then
        return false;
      end if;
    elsif v_key = 'seating_type' then
      if jsonb_typeof(v_val) <> 'null' and (
        jsonb_typeof(v_val) <> 'string'
        or (v_val #>> '{}') not in ('desks', 'chairs', 'benches', 'lab_stations', 'auditorium', 'mixed')
      ) then
        return false;
      end if;
    elsif v_key = 'notes' then
      if jsonb_typeof(v_val) <> 'null' and (
        jsonb_typeof(v_val) <> 'string'
        or btrim(v_val #>> '{}') = ''
        or char_length(v_val #>> '{}') > 500
      ) then
        return false;
      end if;
    elsif v_key = 'equipment' then
      if jsonb_typeof(v_val) <> 'array' or jsonb_array_length(v_val) > 30 then
        return false;
      end if;

      v_seen := '{}'::text[];
      for v_elem in select * from jsonb_array_elements(v_val) loop
        if jsonb_typeof(v_elem) <> 'string' then
          return false;
        end if;
        v_elem_text := btrim(v_elem #>> '{}');
        if v_elem_text = '' or char_length(v_elem #>> '{}') > 60 then
          return false;
        end if;
        if lower(v_elem_text) = any(v_seen) then
          return false;
        end if;
        v_seen := array_append(v_seen, lower(v_elem_text));
      end loop;
    end if;
  end loop;

  return true;
end;
$$;

-- Derived effective occupancy helper for future student_batch_assignments integration.
-- Returns 0 until student_batch_assignments is migrated, avoiding redundant persisted counters.
create or replace function private.get_academic_batch_effective_occupancy(
  p_institute_id uuid,
  p_batch_id uuid,
  p_as_of date default current_date
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count bigint := 0;
begin
  if to_regclass('public.student_batch_assignments') is null then
    return 0;
  end if;

  execute $q$
    select count(*)
    from public.student_batch_assignments sba
    where sba.institute_id = $1
      and sba.batch_id = $2
      and sba.start_date <= $3
      and (sba.end_date is null or sba.end_date >= $3)
  $q$
  into v_count
  using p_institute_id, p_batch_id, coalesce(p_as_of, current_date);

  return coalesce(v_count, 0)::integer;
end;
$$;

-- Transactional batch assignment readiness & capacity check for Student Lifecycle.
create or replace function private.assert_academic_batch_accepts_assignment(
  p_institute_id uuid,
  p_batch_id uuid,
  p_additional_students integer default 1,
  p_as_of date default current_date
)
returns public.academic_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.academic_batches%rowtype;
  v_occupancy integer;
begin
  if coalesce(p_additional_students, 0) < 1 then
    raise exception 'INVALID_ASSIGNMENT_COUNT: Additional student count must be positive'
      using errcode = '22023';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = p_batch_id
  for update;

  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_batch.status not in ('upcoming', 'active') then
    raise exception 'BATCH_NOT_ASSIGNABLE: Cannot assign students to a % batch', v_batch.status
      using errcode = '23514';
  end if;

  if v_batch.capacity is not null then
    v_occupancy := private.get_academic_batch_effective_occupancy(
      p_institute_id,
      p_batch_id,
      p_as_of
    );

    if v_occupancy + p_additional_students > v_batch.capacity then
      raise exception 'BATCH_CAPACITY_EXCEEDED: Batch capacity (%) would be exceeded', v_batch.capacity
        using errcode = '23514';
    end if;
  end if;

  return v_batch;
end;
$$;

-- Classroom scheduling readiness check for Academic Operations lecture scheduling.
create or replace function private.assert_classroom_available_for_scheduling(
  p_institute_id uuid,
  p_classroom_id uuid
)
returns public.institute_classrooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_classroom public.institute_classrooms%rowtype;
  v_branch_status text;
begin
  select * into v_classroom
  from public.institute_classrooms c
  where c.institute_id = p_institute_id
    and c.id = p_classroom_id
  for share;

  if not found then
    raise exception 'CLASSROOM_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_classroom.status <> 'active' then
    raise exception 'CLASSROOM_NOT_ACTIVE: Inactive and archived classrooms cannot be used for lecture scheduling'
      using errcode = '23514';
  end if;

  select b.status into v_branch_status
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and b.id = v_classroom.branch_id
  for share;

  if v_branch_status is distinct from 'active' then
    raise exception 'BRANCH_NOT_ACTIVE: Classroom branch must be active for lecture scheduling'
      using errcode = '23514';
  end if;

  return v_classroom;
end;
$$;

create or replace function private.has_batch_or_classroom_branch_read_access(
  p_institute_id uuid,
  p_branch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select private.actor_has_all_branch_access(p_institute_id))
    or (select private.has_branch_access(p_institute_id, p_branch_id))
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
      where imb.institute_id = p_institute_id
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
    );
$$;

create or replace function private.validate_academic_batch_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch_status text;
  v_course public.academic_courses%rowtype;
  v_session_status text;
  v_occupancy integer;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('upcoming', 'active') then
      raise exception 'INVALID_BATCH_STATUS: New batches must start as upcoming or active'
        using errcode = '23514';
    end if;

    select b.status into v_branch_status
    from public.institute_branches b
    where b.institute_id = new.institute_id
      and b.id = new.branch_id
    for share;

    if not found then
      raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_branch_status <> 'active' then
      raise exception 'BRANCH_NOT_ACTIVE: Batches can only be created at an active branch'
        using errcode = '23514';
    end if;

    select * into v_course
    from public.academic_courses c
    where c.institute_id = new.institute_id
      and c.id = new.course_id
    for share;

    if not found then
      raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_course.status <> 'active' then
      raise exception 'COURSE_NOT_ACTIVE: Batches can only be created for an active course'
        using errcode = '23514';
    end if;

    if v_course.branch_availability_type = 'selected' and not exists (
      select 1
      from public.academic_course_branches cb
      where cb.institute_id = new.institute_id
        and cb.course_id = new.course_id
        and cb.branch_id = new.branch_id
    ) then
      raise exception 'COURSE_NOT_AVAILABLE_AT_BRANCH: Course is not available at the selected branch'
        using errcode = '23514';
    end if;

    if new.session_id is not null then
      select s.status into v_session_status
      from public.academic_sessions s
      where s.institute_id = new.institute_id
        and s.id = new.session_id
      for share;

      if not found then
        raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
      end if;

      if v_session_status not in ('upcoming', 'active') then
        raise exception 'SESSION_NOT_ASSIGNABLE: Batches cannot be assigned to a % academic session', v_session_status
          using errcode = '23514';
      end if;
    end if;

    return new;
  end if;

  -- UPDATE validations
  if new.id <> old.id
     or new.institute_id <> old.institute_id
     or new.code <> old.code
     or new.branch_id <> old.branch_id
     or new.course_id <> old.course_id then
    raise exception 'IMMUTABLE_IDENTIFIER: Batch identifiers, code, branch, and course cannot be changed'
      using errcode = '42501';
  end if;

  if old.status = 'archived' then
    raise exception 'BATCH_ARCHIVED: Archived batches cannot be modified'
      using errcode = '23514';
  end if;

  if old.status = 'completed' then
    if new.status <> 'archived'
       or new.name is distinct from old.name
       or new.session_id is distinct from old.session_id
       or new.description is distinct from old.description
       or new.capacity is distinct from old.capacity
       or new.start_date is distinct from old.start_date
       or new.end_date is distinct from old.end_date then
      raise exception 'BATCH_COMPLETED: Completed batches cannot be modified and can only be archived'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if old.status = 'cancelled' then
    if new.status <> 'archived'
       or new.name is distinct from old.name
       or new.session_id is distinct from old.session_id
       or new.description is distinct from old.description
       or new.capacity is distinct from old.capacity
       or new.start_date is distinct from old.start_date
       or new.end_date is distinct from old.end_date then
      raise exception 'BATCH_CANCELLED: Cancelled batches cannot be modified and can only be archived'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if old.status = 'active' and new.status = 'upcoming' then
    raise exception 'BATCH_ALREADY_ACTIVE: Active batches cannot revert to upcoming'
      using errcode = '23514';
  end if;

  if old.status = 'upcoming' and new.status = 'completed' then
    raise exception 'BATCH_NOT_ACTIVE: Only active batches can be marked completed'
      using errcode = '23514';
  end if;

  if new.session_id is distinct from old.session_id and new.session_id is not null then
    select s.status into v_session_status
    from public.academic_sessions s
    where s.institute_id = new.institute_id
      and s.id = new.session_id
    for share;

    if not found then
      raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_session_status not in ('upcoming', 'active') then
      raise exception 'SESSION_NOT_ASSIGNABLE: Batches cannot be assigned to a % academic session', v_session_status
        using errcode = '23514';
    end if;
  end if;

  if new.capacity is not null and (old.capacity is null or new.capacity < old.capacity) then
    v_occupancy := private.get_academic_batch_effective_occupancy(new.institute_id, new.id);
    if new.capacity < v_occupancy then
      raise exception 'BATCH_CAPACITY_BELOW_OCCUPANCY: Batch capacity (%) cannot be reduced below effective occupancy (%)', new.capacity, v_occupancy
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.validate_institute_classroom_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch_status text;
begin
  if not private.is_valid_classroom_amenities(new.amenities) then
    raise exception 'INVALID_CLASSROOM_AMENITIES: Classroom amenities do not match the approved schema'
      using errcode = '22023';
  end if;

  if tg_op = 'INSERT' then
    select b.status into v_branch_status
    from public.institute_branches b
    where b.institute_id = new.institute_id
      and b.id = new.branch_id
    for share;

    if not found then
      raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_branch_status <> 'active' then
      raise exception 'BRANCH_NOT_ACTIVE: Classrooms can only be created at an active branch'
        using errcode = '23514';
    end if;

    return new;
  end if;

  -- UPDATE validations
  if new.id <> old.id
     or new.institute_id <> old.institute_id
     or new.branch_id <> old.branch_id
     or new.code <> old.code then
    raise exception 'IMMUTABLE_IDENTIFIER: Classroom identifiers, branch, and code cannot be changed'
      using errcode = '42501';
  end if;

  if old.status = 'archived' then
    raise exception 'CLASSROOM_ARCHIVED: Archived classrooms cannot be modified'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.allocate_batch_code(uuid) from public, anon, authenticated;
revoke all on function private.allocate_classroom_code(uuid, uuid) from public, anon, authenticated;
revoke all on function private.is_valid_classroom_amenities(jsonb) from public, anon, authenticated;
revoke all on function private.get_academic_batch_effective_occupancy(uuid, uuid, date) from public, anon, authenticated;
revoke all on function private.assert_academic_batch_accepts_assignment(uuid, uuid, integer, date) from public, anon, authenticated;
revoke all on function private.assert_classroom_available_for_scheduling(uuid, uuid) from public, anon, authenticated;
revoke all on function private.has_batch_or_classroom_branch_read_access(uuid, uuid) from public, anon, authenticated;
revoke all on function private.validate_academic_batch_write() from public, anon, authenticated;
revoke all on function private.validate_institute_classroom_write() from public, anon, authenticated;

create trigger trg_academic_batches_validate_write
  before insert or update on public.academic_batches
  for each row
  execute function private.validate_academic_batch_write();

create trigger trg_institute_classrooms_validate_write
  before insert or update on public.institute_classrooms
  for each row
  execute function private.validate_institute_classroom_write();

-- ---------------------------------------------------------------------------
-- 4. RLS Policies & Least-Privilege Grants
-- ---------------------------------------------------------------------------
alter table public.academic_batches enable row level security;
alter table public.institute_classrooms enable row level security;

revoke all on table
  public.academic_batches,
  public.institute_classrooms
from public, anon;

grant select on table public.academic_batches to authenticated;
grant insert (institute_id, branch_id, course_id, session_id, code, name, description, capacity, start_date, end_date, status)
  on table public.academic_batches to authenticated;
grant update (session_id, name, description, capacity, start_date, end_date, status)
  on table public.academic_batches to authenticated;

grant select on table public.institute_classrooms to authenticated;
grant insert (institute_id, branch_id, code, name, capacity, description, amenities, status)
  on table public.institute_classrooms to authenticated;
grant update (name, capacity, description, amenities, status)
  on table public.institute_classrooms to authenticated;

grant all on table
  public.academic_batches,
  public.institute_classrooms
to service_role;

-- academic_batches RLS
create policy academic_batches_select_authorized
  on public.academic_batches
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.batches.read'))
      or (select private.has_institute_permission(institute_id, 'academic.batches.manage'))
    )
    and (select private.has_batch_or_classroom_branch_read_access(institute_id, branch_id))
  );

create policy academic_batches_insert_authorized
  on public.academic_batches
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.batches.manage'))
    and (select private.has_branch_access(institute_id, branch_id))
  );

create policy academic_batches_update_authorized
  on public.academic_batches
  for update
  to authenticated
  using (
    status not in ('completed', 'cancelled', 'archived')
    and (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.batches.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, branch_id))
    )
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.batches.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, branch_id))
    )
  );

-- institute_classrooms RLS
create policy institute_classrooms_select_authorized
  on public.institute_classrooms
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.classrooms.read'))
      or (select private.has_institute_permission(institute_id, 'academic.classrooms.manage'))
    )
    and (select private.has_batch_or_classroom_branch_read_access(institute_id, branch_id))
  );

create policy institute_classrooms_insert_authorized
  on public.institute_classrooms
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.classrooms.manage'))
    and (select private.has_branch_access(institute_id, branch_id))
  );

create policy institute_classrooms_update_authorized
  on public.institute_classrooms
  for update
  to authenticated
  using (
    status <> 'archived'
    and (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.classrooms.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, branch_id))
    )
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.classrooms.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, branch_id))
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Atomic Authenticated RPCs: Academic Batches
-- ---------------------------------------------------------------------------
create or replace function public.create_academic_batch(
  p_institute_id uuid,
  p_branch_id uuid,
  p_course_id uuid,
  p_name text,
  p_session_id uuid default null,
  p_description text default null,
  p_capacity integer default null,
  p_start_date date default null,
  p_end_date date default null,
  p_status text default 'active'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text;
  v_clean_desc text;
  v_status text;
  v_code text;
  v_batch public.academic_batches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.batches.manage') then
    raise exception 'PERMISSION_DENIED: academic.batches.manage permission is required'
      using errcode = '42501';
  end if;

  if p_branch_id is null then
    raise exception 'INVALID_BRANCH_ID: branch_id is required'
      using errcode = '22023';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, p_branch_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  if p_course_id is null then
    raise exception 'INVALID_COURSE_ID: course_id is required'
      using errcode = '22023';
  end if;

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_BATCH_NAME: Batch name is required'
      using errcode = '22023';
  end if;

  v_clean_desc := nullif(btrim(coalesce(p_description, '')), '');

  if p_capacity is not null and p_capacity <= 0 then
    raise exception 'INVALID_BATCH_CAPACITY: capacity must be a positive integer'
      using errcode = '22023';
  end if;

  if p_start_date is not null and p_end_date is not null and p_end_date < p_start_date then
    raise exception 'INVALID_BATCH_DATES: end_date cannot precede start_date'
      using errcode = '22023';
  end if;

  v_status := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'active');
  if v_status not in ('upcoming', 'active') then
    raise exception 'INVALID_BATCH_STATUS: New batches must start as upcoming or active'
      using errcode = '22023';
  end if;

  v_code := private.allocate_batch_code(p_institute_id);

  insert into public.academic_batches (
    institute_id,
    branch_id,
    course_id,
    session_id,
    code,
    name,
    description,
    capacity,
    start_date,
    end_date,
    status
  ) values (
    p_institute_id,
    p_branch_id,
    p_course_id,
    p_session_id,
    v_code,
    v_clean_name,
    v_clean_desc,
    p_capacity,
    p_start_date,
    p_end_date,
    v_status
  )
  returning * into v_batch;

  return to_jsonb(v_batch);
end;
$$;

create or replace function public.update_academic_batch(
  p_institute_id uuid,
  p_batch_id uuid,
  p_name text default null,
  p_session_id uuid default null,
  p_set_session boolean default false,
  p_description text default null,
  p_set_description boolean default false,
  p_capacity integer default null,
  p_set_capacity boolean default false,
  p_start_date date default null,
  p_set_start_date boolean default false,
  p_end_date date default null,
  p_set_end_date boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_batches%rowtype;
  v_updated public.academic_batches%rowtype;
  v_branch_status text;
  v_next_name text;
  v_next_session_id uuid;
  v_next_desc text;
  v_next_capacity integer;
  v_next_start date;
  v_next_end date;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.batches.manage') then
    raise exception 'PERMISSION_DENIED: academic.batches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = p_batch_id
  for update;

  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  select br.status into v_branch_status
  from public.institute_branches br
  where br.institute_id = p_institute_id
    and br.id = v_existing.branch_id
  for share;

  if v_branch_status = 'archived' then
    raise exception 'BRANCH_ARCHIVED: Cannot modify batches belonging to an archived branch'
      using errcode = '23514';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'BATCH_ARCHIVED: Archived batches cannot be modified'
      using errcode = '23514';
  end if;
  if v_existing.status = 'completed' then
    raise exception 'BATCH_COMPLETED: Completed batches cannot be modified'
      using errcode = '23514';
  end if;
  if v_existing.status = 'cancelled' then
    raise exception 'BATCH_CANCELLED: Cancelled batches cannot be modified'
      using errcode = '23514';
  end if;

  if p_name is not null then
    v_next_name := nullif(btrim(p_name), '');
    if v_next_name is null then
      raise exception 'INVALID_BATCH_NAME: Batch name cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_name := v_existing.name;
  end if;

  if p_set_session then
    v_next_session_id := p_session_id;
  else
    v_next_session_id := v_existing.session_id;
  end if;

  if p_set_description then
    v_next_desc := nullif(btrim(coalesce(p_description, '')), '');
  else
    v_next_desc := v_existing.description;
  end if;

  if p_set_capacity then
    if p_capacity is not null and p_capacity <= 0 then
      raise exception 'INVALID_BATCH_CAPACITY: capacity must be a positive integer'
        using errcode = '22023';
    end if;
    v_next_capacity := p_capacity;
  else
    v_next_capacity := v_existing.capacity;
  end if;

  if p_set_start_date then
    v_next_start := p_start_date;
  else
    v_next_start := v_existing.start_date;
  end if;

  if p_set_end_date then
    v_next_end := p_end_date;
  else
    v_next_end := v_existing.end_date;
  end if;

  if v_next_start is not null and v_next_end is not null and v_next_end < v_next_start then
    raise exception 'INVALID_BATCH_DATES: end_date cannot precede start_date'
      using errcode = '22023';
  end if;

  update public.academic_batches
  set
    name = v_next_name,
    session_id = v_next_session_id,
    description = v_next_desc,
    capacity = v_next_capacity,
    start_date = v_next_start,
    end_date = v_next_end
  where institute_id = p_institute_id
    and id = p_batch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.activate_academic_batch(
  p_institute_id uuid,
  p_batch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_batches%rowtype;
  v_updated public.academic_batches%rowtype;
  v_branch_status text;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.batches.manage') then
    raise exception 'PERMISSION_DENIED: academic.batches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = p_batch_id
  for update;

  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  select br.status into v_branch_status
  from public.institute_branches br
  where br.institute_id = p_institute_id
    and br.id = v_existing.branch_id
  for share;

  if v_branch_status <> 'active' then
    raise exception 'BRANCH_NOT_ACTIVE: Branch must be active to activate a batch'
      using errcode = '23514';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'BATCH_ARCHIVED: Archived batches cannot be activated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'completed' then
    raise exception 'BATCH_COMPLETED: Completed batches cannot be activated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'cancelled' then
    raise exception 'BATCH_CANCELLED: Cancelled batches cannot be activated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'active' then
    raise exception 'BATCH_ALREADY_ACTIVE: Batch is already active'
      using errcode = '23514';
  end if;

  update public.academic_batches
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_batch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.complete_academic_batch(
  p_institute_id uuid,
  p_batch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_batches%rowtype;
  v_updated public.academic_batches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.batches.manage') then
    raise exception 'PERMISSION_DENIED: academic.batches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = p_batch_id
  for update;

  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  if v_existing.status = 'archived' then
    raise exception 'BATCH_ARCHIVED: Archived batches cannot be completed'
      using errcode = '23514';
  end if;
  if v_existing.status = 'cancelled' then
    raise exception 'BATCH_CANCELLED: Cancelled batches cannot be completed'
      using errcode = '23514';
  end if;
  if v_existing.status = 'completed' then
    raise exception 'BATCH_ALREADY_COMPLETED: Batch is already completed'
      using errcode = '23514';
  end if;
  if v_existing.status = 'upcoming' then
    raise exception 'BATCH_NOT_ACTIVE: Only active batches can be marked completed'
      using errcode = '23514';
  end if;

  update public.academic_batches
  set status = 'completed'
  where institute_id = p_institute_id
    and id = p_batch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.cancel_academic_batch(
  p_institute_id uuid,
  p_batch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_batches%rowtype;
  v_updated public.academic_batches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.batches.manage') then
    raise exception 'PERMISSION_DENIED: academic.batches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = p_batch_id
  for update;

  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  if v_existing.status = 'archived' then
    raise exception 'BATCH_ARCHIVED: Archived batches cannot be cancelled'
      using errcode = '23514';
  end if;
  if v_existing.status = 'completed' then
    raise exception 'BATCH_COMPLETED: Completed batches cannot be cancelled'
      using errcode = '23514';
  end if;
  if v_existing.status = 'cancelled' then
    raise exception 'BATCH_ALREADY_CANCELLED: Batch is already cancelled'
      using errcode = '23514';
  end if;

  update public.academic_batches
  set status = 'cancelled'
  where institute_id = p_institute_id
    and id = p_batch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.archive_academic_batch(
  p_institute_id uuid,
  p_batch_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_batches%rowtype;
  v_updated public.academic_batches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.batches.manage') then
    raise exception 'PERMISSION_DENIED: academic.batches.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = p_batch_id
  for update;

  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  if v_existing.status = 'archived' then
    raise exception 'BATCH_ALREADY_ARCHIVED: Batch is already archived'
      using errcode = '23514';
  end if;

  update public.academic_batches
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_batch_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Atomic Authenticated RPCs: Institute Classrooms
-- ---------------------------------------------------------------------------
create or replace function public.create_institute_classroom(
  p_institute_id uuid,
  p_branch_id uuid,
  p_name text,
  p_capacity integer default null,
  p_description text default null,
  p_amenities jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text;
  v_clean_desc text;
  v_amenities jsonb;
  v_code text;
  v_classroom public.institute_classrooms%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.classrooms.manage') then
    raise exception 'PERMISSION_DENIED: academic.classrooms.manage permission is required'
      using errcode = '42501';
  end if;

  if p_branch_id is null then
    raise exception 'INVALID_BRANCH_ID: branch_id is required'
      using errcode = '22023';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, p_branch_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_CLASSROOM_NAME: Classroom name is required'
      using errcode = '22023';
  end if;

  if p_capacity is not null and p_capacity <= 0 then
    raise exception 'INVALID_CLASSROOM_CAPACITY: capacity must be a positive integer'
      using errcode = '22023';
  end if;

  v_clean_desc := nullif(btrim(coalesce(p_description, '')), '');
  v_amenities := coalesce(p_amenities, '{}'::jsonb);

  if not private.is_valid_classroom_amenities(v_amenities) then
    raise exception 'INVALID_CLASSROOM_AMENITIES: Classroom amenities do not match the approved schema'
      using errcode = '22023';
  end if;

  v_code := private.allocate_classroom_code(p_institute_id, p_branch_id);

  insert into public.institute_classrooms (
    institute_id,
    branch_id,
    code,
    name,
    capacity,
    description,
    amenities,
    status
  ) values (
    p_institute_id,
    p_branch_id,
    v_code,
    v_clean_name,
    p_capacity,
    v_clean_desc,
    v_amenities,
    'active'
  )
  returning * into v_classroom;

  return to_jsonb(v_classroom);
end;
$$;

create or replace function public.update_institute_classroom(
  p_institute_id uuid,
  p_classroom_id uuid,
  p_name text default null,
  p_capacity integer default null,
  p_set_capacity boolean default false,
  p_description text default null,
  p_set_description boolean default false,
  p_amenities jsonb default null,
  p_set_amenities boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.institute_classrooms%rowtype;
  v_updated public.institute_classrooms%rowtype;
  v_branch_status text;
  v_next_name text;
  v_next_capacity integer;
  v_next_desc text;
  v_next_amenities jsonb;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.classrooms.manage') then
    raise exception 'PERMISSION_DENIED: academic.classrooms.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.institute_classrooms c
  where c.institute_id = p_institute_id
    and c.id = p_classroom_id
  for update;

  if not found then
    raise exception 'CLASSROOM_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  select br.status into v_branch_status
  from public.institute_branches br
  where br.institute_id = p_institute_id
    and br.id = v_existing.branch_id
  for share;

  if v_branch_status = 'archived' then
    raise exception 'BRANCH_ARCHIVED: Cannot modify classrooms belonging to an archived branch'
      using errcode = '23514';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'CLASSROOM_ARCHIVED: Archived classrooms cannot be modified'
      using errcode = '23514';
  end if;

  if p_name is not null then
    v_next_name := nullif(btrim(p_name), '');
    if v_next_name is null then
      raise exception 'INVALID_CLASSROOM_NAME: Classroom name cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_name := v_existing.name;
  end if;

  if p_set_capacity then
    if p_capacity is not null and p_capacity <= 0 then
      raise exception 'INVALID_CLASSROOM_CAPACITY: capacity must be a positive integer'
        using errcode = '22023';
    end if;
    v_next_capacity := p_capacity;
  else
    v_next_capacity := v_existing.capacity;
  end if;

  if p_set_description then
    v_next_desc := nullif(btrim(coalesce(p_description, '')), '');
  else
    v_next_desc := v_existing.description;
  end if;

  if p_set_amenities then
    v_next_amenities := coalesce(p_amenities, '{}'::jsonb);
    if not private.is_valid_classroom_amenities(v_next_amenities) then
      raise exception 'INVALID_CLASSROOM_AMENITIES: Classroom amenities do not match the approved schema'
        using errcode = '22023';
    end if;
  else
    v_next_amenities := v_existing.amenities;
  end if;

  update public.institute_classrooms
  set
    name = v_next_name,
    capacity = v_next_capacity,
    description = v_next_desc,
    amenities = v_next_amenities
  where institute_id = p_institute_id
    and id = p_classroom_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.deactivate_institute_classroom(
  p_institute_id uuid,
  p_classroom_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.institute_classrooms%rowtype;
  v_updated public.institute_classrooms%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.classrooms.manage') then
    raise exception 'PERMISSION_DENIED: academic.classrooms.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.institute_classrooms c
  where c.institute_id = p_institute_id
    and c.id = p_classroom_id
  for update;

  if not found then
    raise exception 'CLASSROOM_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  if v_existing.status = 'archived' then
    raise exception 'CLASSROOM_ARCHIVED: Archived classrooms cannot be deactivated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'inactive' then
    raise exception 'CLASSROOM_ALREADY_INACTIVE: Classroom is already inactive'
      using errcode = '23514';
  end if;

  update public.institute_classrooms
  set status = 'inactive'
  where institute_id = p_institute_id
    and id = p_classroom_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.reactivate_institute_classroom(
  p_institute_id uuid,
  p_classroom_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.institute_classrooms%rowtype;
  v_updated public.institute_classrooms%rowtype;
  v_branch_status text;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.classrooms.manage') then
    raise exception 'PERMISSION_DENIED: academic.classrooms.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.institute_classrooms c
  where c.institute_id = p_institute_id
    and c.id = p_classroom_id
  for update;

  if not found then
    raise exception 'CLASSROOM_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  select br.status into v_branch_status
  from public.institute_branches br
  where br.institute_id = p_institute_id
    and br.id = v_existing.branch_id
  for share;

  if v_branch_status <> 'active' then
    raise exception 'BRANCH_NOT_ACTIVE: Branch must be active to reactivate a classroom'
      using errcode = '23514';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'CLASSROOM_ARCHIVED: Archived classrooms cannot be reactivated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'active' then
    raise exception 'CLASSROOM_ALREADY_ACTIVE: Classroom is already active'
      using errcode = '23514';
  end if;

  update public.institute_classrooms
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_classroom_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.archive_institute_classroom(
  p_institute_id uuid,
  p_classroom_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.institute_classrooms%rowtype;
  v_updated public.institute_classrooms%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.classrooms.manage') then
    raise exception 'PERMISSION_DENIED: academic.classrooms.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.institute_classrooms c
  where c.institute_id = p_institute_id
    and c.id = p_classroom_id
  for update;

  if not found then
    raise exception 'CLASSROOM_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_existing.branch_id);

  if v_existing.status = 'archived' then
    raise exception 'CLASSROOM_ALREADY_ARCHIVED: Classroom is already archived'
      using errcode = '23514';
  end if;

  update public.institute_classrooms
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_classroom_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Explicit Function Execution Grants (authenticated only)
-- ---------------------------------------------------------------------------
revoke all on function public.create_academic_batch(
  uuid, uuid, uuid, text, uuid, text, integer, date, date, text
) from public, anon;
revoke all on function public.update_academic_batch(
  uuid, uuid, text, uuid, boolean, text, boolean, integer, boolean, date, boolean, date, boolean
) from public, anon;
revoke all on function public.activate_academic_batch(uuid, uuid) from public, anon;
revoke all on function public.complete_academic_batch(uuid, uuid) from public, anon;
revoke all on function public.cancel_academic_batch(uuid, uuid) from public, anon;
revoke all on function public.archive_academic_batch(uuid, uuid) from public, anon;

revoke all on function public.create_institute_classroom(
  uuid, uuid, text, integer, text, jsonb
) from public, anon;
revoke all on function public.update_institute_classroom(
  uuid, uuid, text, integer, boolean, text, boolean, jsonb, boolean
) from public, anon;
revoke all on function public.deactivate_institute_classroom(uuid, uuid) from public, anon;
revoke all on function public.reactivate_institute_classroom(uuid, uuid) from public, anon;
revoke all on function public.archive_institute_classroom(uuid, uuid) from public, anon;

grant execute on function public.create_academic_batch(
  uuid, uuid, uuid, text, uuid, text, integer, date, date, text
) to authenticated;
grant execute on function public.update_academic_batch(
  uuid, uuid, text, uuid, boolean, text, boolean, integer, boolean, date, boolean, date, boolean
) to authenticated;
grant execute on function public.activate_academic_batch(uuid, uuid) to authenticated;
grant execute on function public.complete_academic_batch(uuid, uuid) to authenticated;
grant execute on function public.cancel_academic_batch(uuid, uuid) to authenticated;
grant execute on function public.archive_academic_batch(uuid, uuid) to authenticated;

grant execute on function public.create_institute_classroom(
  uuid, uuid, text, integer, text, jsonb
) to authenticated;
grant execute on function public.update_institute_classroom(
  uuid, uuid, text, integer, boolean, text, boolean, jsonb, boolean
) to authenticated;
grant execute on function public.deactivate_institute_classroom(uuid, uuid) to authenticated;
grant execute on function public.reactivate_institute_classroom(uuid, uuid) to authenticated;
grant execute on function public.archive_institute_classroom(uuid, uuid) to authenticated;
