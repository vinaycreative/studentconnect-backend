-- Migration 16: Academic Sessions, Courses, Course Branches, Subjects, and Course Subjects
-- Authority: docs/database/02-academic-structure.md, docs/domains/academic-structure.md, docs/database/STANDARDS.md

-- ---------------------------------------------------------------------------
-- 1. Register Academic Permissions & Update Predefined Role Mappings
-- ---------------------------------------------------------------------------
insert into public.institute_permissions (key, module, description)
values
  ('academic.sessions.read', 'academic', 'View institute academic sessions'),
  ('academic.sessions.manage', 'academic', 'Create, update, and manage academic session lifecycles'),
  ('academic.courses.read', 'academic', 'View institute courses, branch availability, pricing, and course subjects'),
  ('academic.courses.manage', 'academic', 'Create, update, and manage courses, branch availability/pricing, and course subjects'),
  ('academic.subjects.read', 'academic', 'View institute academic subjects'),
  ('academic.subjects.manage', 'academic', 'Create, update, and manage academic subjects')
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

  -- Non-admin predefined roles receive read-only institute, branch, and academic catalog visibility.
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
  from public.institute_roles r
  inner join public.institute_permissions p
    on p.key in (
      'institute.read',
      'branches.read',
      'academic.sessions.read',
      'academic.courses.read',
      'academic.subjects.read'
    )
  where r.institute_id = p_institute_id
    and r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
  on conflict (role_id, permission_id) do nothing;

  return v_roles;
end;
$$;

revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;

-- Backfill new academic permissions onto existing predefined roles.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in (
    'academic.sessions.read',
    'academic.sessions.manage',
    'academic.courses.read',
    'academic.courses.manage',
    'academic.subjects.read',
    'academic.subjects.manage'
  )
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in (
    'academic.sessions.read',
    'academic.courses.read',
    'academic.subjects.read'
  )
where r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
on conflict (role_id, permission_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Academic Structure Tables (02-academic-structure.md §§1-5)
-- ---------------------------------------------------------------------------

-- 2.1 academic_sessions: Institute-level academic periods shared across branches
create table public.academic_sessions (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  name text not null,
  start_date date not null,
  end_date date not null,
  status text not null default 'upcoming',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_academic_sessions_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint uq_academic_sessions_institute_id_id unique (institute_id, id),
  constraint uq_academic_sessions_institute_id_name unique (institute_id, name),
  constraint chk_academic_sessions_name_nonempty check (btrim(name) <> '' and name = btrim(name)),
  constraint chk_academic_sessions_dates_valid check (end_date >= start_date),
  constraint chk_academic_sessions_status check (status in ('upcoming', 'active', 'completed', 'archived'))
);

create index idx_academic_sessions_institute_status
  on public.academic_sessions (institute_id, status);

create index idx_academic_sessions_institute_start_date
  on public.academic_sessions (institute_id, start_date);

create trigger trg_academic_sessions_set_updated_at
  before update on public.academic_sessions
  for each row
  execute function private.set_updated_at();

-- 2.2 academic_courses: Authoritative institute-level course and program definitions
create table public.academic_courses (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  code text not null,
  name text not null,
  description text null,
  duration_value integer null,
  duration_unit text null,
  base_fee numeric(14,2) not null,
  branch_availability_type text not null default 'all',
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_academic_courses_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint uq_academic_courses_institute_id_id unique (institute_id, id),
  constraint uq_academic_courses_institute_id_code unique (institute_id, code),
  constraint chk_academic_courses_code_nonempty check (btrim(code) <> '' and code = btrim(code)),
  constraint chk_academic_courses_name_nonempty check (btrim(name) <> '' and name = btrim(name)),
  constraint chk_academic_courses_base_fee_nonnegative check (base_fee >= 0),
  constraint chk_academic_courses_duration_positive check (duration_value is null or duration_value > 0),
  constraint chk_academic_courses_duration_unit check (
    duration_unit is null or duration_unit in ('days', 'weeks', 'months', 'years')
  ),
  constraint chk_academic_courses_duration_pair check (
    (duration_value is null and duration_unit is null)
    or (duration_value is not null and duration_unit is not null)
  ),
  constraint chk_academic_courses_branch_availability_type check (
    branch_availability_type in ('all', 'selected')
  ),
  constraint chk_academic_courses_status check (status in ('active', 'inactive', 'archived'))
);

create index idx_academic_courses_institute_status
  on public.academic_courses (institute_id, status);

create index idx_academic_courses_institute_name
  on public.academic_courses (institute_id, name);

create trigger trg_academic_courses_set_updated_at
  before update on public.academic_courses
  for each row
  execute function private.set_updated_at();

-- 2.3 academic_course_branches: Course availability and optional branch-specific pricing
create table public.academic_course_branches (
  institute_id uuid not null,
  course_id uuid not null,
  branch_id uuid not null,
  fee_override numeric(14,2) null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint pk_academic_course_branches primary key (course_id, branch_id),
  constraint fk_academic_course_branches_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_academic_course_branches_course
    foreign key (institute_id, course_id) references public.academic_courses (institute_id, id) on delete restrict,
  constraint fk_academic_course_branches_branch
    foreign key (institute_id, branch_id) references public.institute_branches (institute_id, id) on delete restrict,
  constraint chk_academic_course_branches_fee_override_nonnegative check (
    fee_override is null or fee_override >= 0
  )
);

create index idx_academic_course_branches_institute_course
  on public.academic_course_branches (institute_id, course_id);

create index idx_academic_course_branches_institute_branch
  on public.academic_course_branches (institute_id, branch_id);

create trigger trg_academic_course_branches_set_updated_at
  before update on public.academic_course_branches
  for each row
  execute function private.set_updated_at();

-- 2.4 academic_subjects: Reusable institute-level academic subject definitions
create table public.academic_subjects (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  code text not null,
  name text not null,
  description text null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_academic_subjects_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint uq_academic_subjects_institute_id_id unique (institute_id, id),
  constraint uq_academic_subjects_institute_id_code unique (institute_id, code),
  constraint chk_academic_subjects_code_nonempty check (btrim(code) <> '' and code = btrim(code)),
  constraint chk_academic_subjects_name_nonempty check (btrim(name) <> '' and name = btrim(name)),
  constraint chk_academic_subjects_status check (status in ('active', 'inactive', 'archived'))
);

create index idx_academic_subjects_institute_status
  on public.academic_subjects (institute_id, status);

create index idx_academic_subjects_institute_name
  on public.academic_subjects (institute_id, name);

create trigger trg_academic_subjects_set_updated_at
  before update on public.academic_subjects
  for each row
  execute function private.set_updated_at();

-- 2.5 academic_course_subjects: Many-to-many relationship between courses and subjects
create table public.academic_course_subjects (
  institute_id uuid not null,
  course_id uuid not null,
  subject_id uuid not null,
  sort_order integer not null default 0,

  constraint pk_academic_course_subjects primary key (course_id, subject_id),
  constraint fk_academic_course_subjects_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_academic_course_subjects_course
    foreign key (institute_id, course_id) references public.academic_courses (institute_id, id) on delete restrict,
  constraint fk_academic_course_subjects_subject
    foreign key (institute_id, subject_id) references public.academic_subjects (institute_id, id) on delete restrict,
  constraint chk_academic_course_subjects_sort_order_nonnegative check (sort_order >= 0)
);

create index idx_academic_course_subjects_institute_course_sort
  on public.academic_course_subjects (institute_id, course_id, sort_order);

create index idx_academic_course_subjects_institute_subject
  on public.academic_course_subjects (institute_id, subject_id);

-- ---------------------------------------------------------------------------
-- 3. Private Helpers: Entitlement Checks, Code Allocation, Lifecycle Triggers
-- ---------------------------------------------------------------------------
create or replace function private.assert_institute_feature_enabled(
  p_institute_id uuid,
  p_feature_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_auth_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_ent record;
begin
  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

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

  select * into v_ent
  from private.resolve_owner_feature_entitlement(
    v_sub.id,
    v_sub.plan_version_id,
    p_feature_key
  );

  if not found or coalesce(v_ent.is_enabled, false) is not true then
    raise exception 'ENTITLEMENT_DISABLED: Active subscription does not include %', p_feature_key
      using errcode = '42501';
  end if;
end;
$$;

create or replace function private.allocate_course_code(p_institute_id uuid)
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
    v_candidate := 'CRS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1
      from public.academic_courses c
      where c.institute_id = p_institute_id
        and c.code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'COURSE_CODE_ALLOCATION_FAILED: Unable to allocate unique course code'
    using errcode = '23505';
end;
$$;

create or replace function private.allocate_subject_code(p_institute_id uuid)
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
    v_candidate := 'SUB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1
      from public.academic_subjects s
      where s.institute_id = p_institute_id
        and s.code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'SUBJECT_CODE_ALLOCATION_FAILED: Unable to allocate unique subject code'
    using errcode = '23505';
end;
$$;

create or replace function private.validate_academic_session_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id <> old.id or new.institute_id <> old.institute_id then
    raise exception 'IMMUTABLE_IDENTIFIER: Session identifiers cannot be changed'
      using errcode = '42501';
  end if;

  if old.status = 'archived' then
    raise exception 'SESSION_ARCHIVED: Archived academic sessions cannot be modified'
      using errcode = '23514';
  end if;

  if old.status = 'completed' and new.status not in ('completed', 'archived') then
    raise exception 'SESSION_COMPLETED: Completed academic sessions cannot transition to %', new.status
      using errcode = '23514';
  end if;

  if old.status = 'active' and new.status = 'upcoming' then
    raise exception 'SESSION_ALREADY_ACTIVE: Active academic sessions cannot revert to upcoming'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function private.validate_academic_course_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id <> old.id or new.institute_id <> old.institute_id or new.code <> old.code then
    raise exception 'IMMUTABLE_IDENTIFIER: Course identifiers and code cannot be changed'
      using errcode = '42501';
  end if;

  if old.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Archived courses cannot be modified'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function private.validate_academic_subject_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id <> old.id or new.institute_id <> old.institute_id or new.code <> old.code then
    raise exception 'IMMUTABLE_IDENTIFIER: Subject identifiers and code cannot be changed'
      using errcode = '42501';
  end if;

  if old.status = 'archived' then
    raise exception 'SUBJECT_ARCHIVED: Archived subjects cannot be modified'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function private.validate_academic_course_branch_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course_id uuid := coalesce(new.course_id, old.course_id);
  v_institute_id uuid := coalesce(new.institute_id, old.institute_id);
  v_course_status text;
  v_branch_status text;
begin
  select c.status into v_course_status
  from public.academic_courses c
  where c.institute_id = v_institute_id
    and c.id = v_course_id;

  if v_course_status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Cannot modify branch availability or pricing for an archived course'
      using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    select b.status into v_branch_status
    from public.institute_branches b
    where b.institute_id = new.institute_id
      and b.id = new.branch_id;

    if v_branch_status is distinct from 'active' then
      raise exception 'BRANCH_NOT_ACTIVE: Course branch associations require an active branch'
        using errcode = '23514';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.institute_id <> old.institute_id or new.course_id <> old.course_id or new.branch_id <> old.branch_id then
      raise exception 'IMMUTABLE_IDENTIFIER: Course branch keys cannot be changed'
        using errcode = '42501';
    end if;

    select b.status into v_branch_status
    from public.institute_branches b
    where b.institute_id = new.institute_id
      and b.id = new.branch_id;

    if v_branch_status is distinct from 'active' then
      raise exception 'BRANCH_NOT_ACTIVE: Course branch pricing changes require an active branch'
        using errcode = '23514';
    end if;
  end if;

  return coalesce(new, old);
end;
$$;

create or replace function private.validate_academic_course_subject_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course_id uuid := coalesce(new.course_id, old.course_id);
  v_institute_id uuid := coalesce(new.institute_id, old.institute_id);
  v_course_status text;
  v_subject_status text;
begin
  select c.status into v_course_status
  from public.academic_courses c
  where c.institute_id = v_institute_id
    and c.id = v_course_id;

  if v_course_status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Cannot modify subjects for an archived course'
      using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    select s.status into v_subject_status
    from public.academic_subjects s
    where s.institute_id = new.institute_id
      and s.id = new.subject_id;

    if v_subject_status is distinct from 'active' then
      raise exception 'SUBJECT_NOT_ACTIVE: Only active subjects can be assigned to a course'
        using errcode = '23514';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.institute_id <> old.institute_id or new.course_id <> old.course_id or new.subject_id <> old.subject_id then
      raise exception 'IMMUTABLE_IDENTIFIER: Course subject keys cannot be changed'
        using errcode = '42501';
    end if;
  end if;

  return coalesce(new, old);
end;
$$;

revoke all on function private.assert_institute_feature_enabled(uuid, text) from public, anon, authenticated;
revoke all on function private.allocate_course_code(uuid) from public, anon, authenticated;
revoke all on function private.allocate_subject_code(uuid) from public, anon, authenticated;
revoke all on function private.validate_academic_session_update() from public, anon, authenticated;
revoke all on function private.validate_academic_course_update() from public, anon, authenticated;
revoke all on function private.validate_academic_subject_update() from public, anon, authenticated;
revoke all on function private.validate_academic_course_branch_mutation() from public, anon, authenticated;
revoke all on function private.validate_academic_course_subject_mutation() from public, anon, authenticated;

create trigger trg_academic_sessions_validate_update
  before update on public.academic_sessions
  for each row
  execute function private.validate_academic_session_update();

create trigger trg_academic_courses_validate_update
  before update on public.academic_courses
  for each row
  execute function private.validate_academic_course_update();

create trigger trg_academic_subjects_validate_update
  before update on public.academic_subjects
  for each row
  execute function private.validate_academic_subject_update();

create trigger trg_academic_course_branches_validate_mutation
  before insert or update or delete on public.academic_course_branches
  for each row
  execute function private.validate_academic_course_branch_mutation();

create trigger trg_academic_course_subjects_validate_mutation
  before insert or update or delete on public.academic_course_subjects
  for each row
  execute function private.validate_academic_course_subject_mutation();

-- ---------------------------------------------------------------------------
-- 4. RLS Policies & Least-Privilege Grants
-- ---------------------------------------------------------------------------
alter table public.academic_sessions enable row level security;
alter table public.academic_courses enable row level security;
alter table public.academic_course_branches enable row level security;
alter table public.academic_subjects enable row level security;
alter table public.academic_course_subjects enable row level security;

revoke all on table
  public.academic_sessions,
  public.academic_courses,
  public.academic_course_branches,
  public.academic_subjects,
  public.academic_course_subjects
from public, anon;

grant select, insert, update on table public.academic_sessions to authenticated;
grant select on table public.academic_courses to authenticated;
grant insert (institute_id, code, name, description, duration_value, duration_unit, base_fee, branch_availability_type, status)
  on table public.academic_courses to authenticated;
grant update (name, description, duration_value, duration_unit, base_fee, branch_availability_type, status)
  on table public.academic_courses to authenticated;

grant select, insert, delete on table public.academic_course_branches to authenticated;
grant update (fee_override) on table public.academic_course_branches to authenticated;

grant select on table public.academic_subjects to authenticated;
grant insert (institute_id, code, name, description, status)
  on table public.academic_subjects to authenticated;
grant update (name, description, status)
  on table public.academic_subjects to authenticated;

grant select, insert, delete on table public.academic_course_subjects to authenticated;
grant update (sort_order) on table public.academic_course_subjects to authenticated;

grant all on table
  public.academic_sessions,
  public.academic_courses,
  public.academic_course_branches,
  public.academic_subjects,
  public.academic_course_subjects
to service_role;

-- academic_sessions RLS
create policy academic_sessions_select_authorized
  on public.academic_sessions
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.sessions.read'))
      or (select private.has_institute_permission(institute_id, 'academic.sessions.manage'))
    )
  );

create policy academic_sessions_insert_authorized
  on public.academic_sessions
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.sessions.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

create policy academic_sessions_update_authorized
  on public.academic_sessions
  for update
  to authenticated
  using (
    status <> 'archived'
    and (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.sessions.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.sessions.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

-- academic_courses RLS
create policy academic_courses_select_authorized
  on public.academic_courses
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.courses.read'))
      or (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    )
  );

create policy academic_courses_insert_authorized
  on public.academic_courses
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

create policy academic_courses_update_authorized
  on public.academic_courses
  for update
  to authenticated
  using (
    status <> 'archived'
    and (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

-- academic_course_branches RLS
create policy academic_course_branches_select_authorized
  on public.academic_course_branches
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.courses.read'))
      or (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    )
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, branch_id))
    )
  );

create policy academic_course_branches_insert_authorized
  on public.academic_course_branches
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (
        (select private.has_branch_access(institute_id, branch_id))
        and exists (
          select 1
          from public.academic_courses c
          where c.institute_id = academic_course_branches.institute_id
            and c.id = academic_course_branches.course_id
            and c.branch_availability_type = 'all'
            and c.status <> 'archived'
        )
      )
    )
  );

create policy academic_course_branches_update_authorized
  on public.academic_course_branches
  for update
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, branch_id))
    )
    and exists (
      select 1
      from public.academic_courses c
      where c.institute_id = academic_course_branches.institute_id
        and c.id = academic_course_branches.course_id
        and c.status <> 'archived'
    )
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (select private.has_branch_access(institute_id, branch_id))
    )
  );

create policy academic_course_branches_delete_authorized
  on public.academic_course_branches
  for delete
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (
      (select private.actor_has_all_branch_access(institute_id))
      or (
        (select private.has_branch_access(institute_id, branch_id))
        and exists (
          select 1
          from public.academic_courses c
          where c.institute_id = academic_course_branches.institute_id
            and c.id = academic_course_branches.course_id
            and c.branch_availability_type = 'all'
            and c.status <> 'archived'
        )
      )
    )
  );

-- academic_subjects RLS
create policy academic_subjects_select_authorized
  on public.academic_subjects
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.subjects.read'))
      or (select private.has_institute_permission(institute_id, 'academic.subjects.manage'))
      or (select private.has_institute_permission(institute_id, 'academic.courses.read'))
      or (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    )
  );

create policy academic_subjects_insert_authorized
  on public.academic_subjects
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.subjects.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

create policy academic_subjects_update_authorized
  on public.academic_subjects
  for update
  to authenticated
  using (
    status <> 'archived'
    and (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.subjects.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.subjects.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

-- academic_course_subjects RLS
create policy academic_course_subjects_select_authorized
  on public.academic_course_subjects
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.courses.read'))
      or (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
      or (select private.has_institute_permission(institute_id, 'academic.subjects.read'))
      or (select private.has_institute_permission(institute_id, 'academic.subjects.manage'))
    )
  );

create policy academic_course_subjects_insert_authorized
  on public.academic_course_subjects
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

create policy academic_course_subjects_update_authorized
  on public.academic_course_subjects
  for update
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

create policy academic_course_subjects_delete_authorized
  on public.academic_course_subjects
  for delete
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.courses.manage'))
    and (select private.actor_has_all_branch_access(institute_id))
  );

-- ---------------------------------------------------------------------------
-- 5. Atomic Authenticated RPCs: Academic Sessions
-- ---------------------------------------------------------------------------
create or replace function public.create_academic_session(
  p_institute_id uuid,
  p_name text,
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text;
  v_session public.academic_sessions%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.sessions.manage') then
    raise exception 'PERMISSION_DENIED: academic.sessions.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide academic sessions'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_SESSION_NAME: Session name is required'
      using errcode = '22023';
  end if;

  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'INVALID_SESSION_DATES: end_date cannot precede start_date'
      using errcode = '22023';
  end if;

  insert into public.academic_sessions (
    institute_id,
    name,
    start_date,
    end_date,
    status
  ) values (
    p_institute_id,
    v_clean_name,
    p_start_date,
    p_end_date,
    'upcoming'
  )
  returning * into v_session;

  return to_jsonb(v_session);
end;
$$;

create or replace function public.update_academic_session(
  p_institute_id uuid,
  p_session_id uuid,
  p_name text default null,
  p_start_date date default null,
  p_end_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_sessions%rowtype;
  v_updated public.academic_sessions%rowtype;
  v_next_name text;
  v_next_start date;
  v_next_end date;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.sessions.manage') then
    raise exception 'PERMISSION_DENIED: academic.sessions.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide academic sessions'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_sessions s
  where s.institute_id = p_institute_id
    and s.id = p_session_id
  for update;

  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SESSION_ARCHIVED: Archived academic sessions cannot be modified'
      using errcode = '23514';
  end if;

  if p_name is not null then
    v_next_name := nullif(btrim(p_name), '');
    if v_next_name is null then
      raise exception 'INVALID_SESSION_NAME: Session name cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_name := v_existing.name;
  end if;

  v_next_start := coalesce(p_start_date, v_existing.start_date);
  v_next_end := coalesce(p_end_date, v_existing.end_date);

  if v_next_end < v_next_start then
    raise exception 'INVALID_SESSION_DATES: end_date cannot precede start_date'
      using errcode = '22023';
  end if;

  update public.academic_sessions
  set
    name = v_next_name,
    start_date = v_next_start,
    end_date = v_next_end
  where institute_id = p_institute_id
    and id = p_session_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.activate_academic_session(
  p_institute_id uuid,
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_sessions%rowtype;
  v_updated public.academic_sessions%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.sessions.manage') then
    raise exception 'PERMISSION_DENIED: academic.sessions.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide academic sessions'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_sessions s
  where s.institute_id = p_institute_id
    and s.id = p_session_id
  for update;

  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SESSION_ARCHIVED: Archived academic sessions cannot be activated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'completed' then
    raise exception 'SESSION_COMPLETED: Completed academic sessions cannot be activated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'active' then
    raise exception 'SESSION_ALREADY_ACTIVE: Academic session is already active'
      using errcode = '23514';
  end if;

  update public.academic_sessions
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_session_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.complete_academic_session(
  p_institute_id uuid,
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_sessions%rowtype;
  v_updated public.academic_sessions%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.sessions.manage') then
    raise exception 'PERMISSION_DENIED: academic.sessions.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide academic sessions'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_sessions s
  where s.institute_id = p_institute_id
    and s.id = p_session_id
  for update;

  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SESSION_ARCHIVED: Archived academic sessions cannot be completed'
      using errcode = '23514';
  end if;
  if v_existing.status = 'completed' then
    raise exception 'SESSION_ALREADY_COMPLETED: Academic session is already completed'
      using errcode = '23514';
  end if;

  update public.academic_sessions
  set status = 'completed'
  where institute_id = p_institute_id
    and id = p_session_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.archive_academic_session(
  p_institute_id uuid,
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_sessions%rowtype;
  v_updated public.academic_sessions%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.sessions.manage') then
    raise exception 'PERMISSION_DENIED: academic.sessions.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide academic sessions'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_sessions s
  where s.institute_id = p_institute_id
    and s.id = p_session_id
  for update;

  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SESSION_ALREADY_ARCHIVED: Academic session is already archived'
      using errcode = '23514';
  end if;

  update public.academic_sessions
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_session_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Atomic Authenticated RPCs: Academic Subjects
-- ---------------------------------------------------------------------------
create or replace function public.create_academic_subject(
  p_institute_id uuid,
  p_name text,
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text;
  v_clean_desc text;
  v_code text;
  v_subject public.academic_subjects%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.subjects.manage') then
    raise exception 'PERMISSION_DENIED: academic.subjects.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_SUBJECT_NAME: Subject name is required'
      using errcode = '22023';
  end if;

  v_clean_desc := nullif(btrim(coalesce(p_description, '')), '');
  v_code := private.allocate_subject_code(p_institute_id);

  insert into public.academic_subjects (
    institute_id,
    code,
    name,
    description,
    status
  ) values (
    p_institute_id,
    v_code,
    v_clean_name,
    v_clean_desc,
    'active'
  )
  returning * into v_subject;

  return to_jsonb(v_subject);
end;
$$;

create or replace function public.update_academic_subject(
  p_institute_id uuid,
  p_subject_id uuid,
  p_name text default null,
  p_description text default null,
  p_set_description boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_subjects%rowtype;
  v_updated public.academic_subjects%rowtype;
  v_next_name text;
  v_next_desc text;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.subjects.manage') then
    raise exception 'PERMISSION_DENIED: academic.subjects.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_subjects s
  where s.institute_id = p_institute_id
    and s.id = p_subject_id
  for update;

  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SUBJECT_ARCHIVED: Archived subjects cannot be modified'
      using errcode = '23514';
  end if;

  if p_name is not null then
    v_next_name := nullif(btrim(p_name), '');
    if v_next_name is null then
      raise exception 'INVALID_SUBJECT_NAME: Subject name cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_name := v_existing.name;
  end if;

  if p_set_description then
    v_next_desc := nullif(btrim(coalesce(p_description, '')), '');
  else
    v_next_desc := v_existing.description;
  end if;

  update public.academic_subjects
  set
    name = v_next_name,
    description = v_next_desc
  where institute_id = p_institute_id
    and id = p_subject_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.deactivate_academic_subject(
  p_institute_id uuid,
  p_subject_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_subjects%rowtype;
  v_updated public.academic_subjects%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.subjects.manage') then
    raise exception 'PERMISSION_DENIED: academic.subjects.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_subjects s
  where s.institute_id = p_institute_id
    and s.id = p_subject_id
  for update;

  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SUBJECT_ARCHIVED: Archived subjects cannot be deactivated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'inactive' then
    raise exception 'SUBJECT_ALREADY_INACTIVE: Subject is already inactive'
      using errcode = '23514';
  end if;

  update public.academic_subjects
  set status = 'inactive'
  where institute_id = p_institute_id
    and id = p_subject_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.reactivate_academic_subject(
  p_institute_id uuid,
  p_subject_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_subjects%rowtype;
  v_updated public.academic_subjects%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.subjects.manage') then
    raise exception 'PERMISSION_DENIED: academic.subjects.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_subjects s
  where s.institute_id = p_institute_id
    and s.id = p_subject_id
  for update;

  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SUBJECT_ARCHIVED: Archived subjects cannot be reactivated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'active' then
    raise exception 'SUBJECT_ALREADY_ACTIVE: Subject is already active'
      using errcode = '23514';
  end if;

  update public.academic_subjects
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_subject_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.archive_academic_subject(
  p_institute_id uuid,
  p_subject_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_subjects%rowtype;
  v_updated public.academic_subjects%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.subjects.manage') then
    raise exception 'PERMISSION_DENIED: academic.subjects.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_subjects s
  where s.institute_id = p_institute_id
    and s.id = p_subject_id
  for update;

  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'SUBJECT_ALREADY_ARCHIVED: Subject is already archived'
      using errcode = '23514';
  end if;

  update public.academic_subjects
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_subject_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Atomic Authenticated RPCs: Courses, Branch Availability & Pricing, Subjects
-- ---------------------------------------------------------------------------
create or replace function private.apply_course_branches_atomic(
  p_institute_id uuid,
  p_course_id uuid,
  p_branch_availability_type text,
  p_branches jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_branch_id uuid;
  v_fee_override numeric(14,2);
  v_branch_status text;
  v_seen_branches uuid[] := '{}'::uuid[];
begin
  if p_branches is not null and jsonb_typeof(p_branches) <> 'array' then
    raise exception 'INVALID_BRANCH_LIST: branches must be an array'
      using errcode = '22023';
  end if;

  delete from public.academic_course_branches
  where institute_id = p_institute_id
    and course_id = p_course_id;

  if p_branches is null then
    return;
  end if;

  for v_item in select * from jsonb_array_elements(p_branches) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'INVALID_BRANCH_LIST: Each branch entry must be an object'
        using errcode = '22023';
    end if;

    begin
      v_branch_id := (v_item ->> 'branch_id')::uuid;
    exception when others then
      raise exception 'INVALID_BRANCH_ID: Invalid branch_id in branches'
        using errcode = '22023';
    end;

    if v_branch_id is null then
      raise exception 'INVALID_BRANCH_ID: branch_id is required'
        using errcode = '22023';
    end if;

    if v_branch_id = any(v_seen_branches) then
      raise exception 'DUPLICATE_BRANCH_ASSIGNMENT: Duplicate branch_id in course branches'
        using errcode = '22023';
    end if;
    v_seen_branches := array_append(v_seen_branches, v_branch_id);

    select b.status into v_branch_status
    from public.institute_branches b
    where b.institute_id = p_institute_id
      and b.id = v_branch_id
    for share;

    if not found then
      raise exception 'BRANCH_NOT_FOUND: Branch does not belong to this institute'
        using errcode = 'P0002';
    end if;

    if v_branch_status <> 'active' then
      raise exception 'BRANCH_NOT_ACTIVE: Course branches must be active'
        using errcode = '23514';
    end if;

    if (v_item -> 'fee_override') is null or jsonb_typeof(v_item -> 'fee_override') = 'null' then
      v_fee_override := null;
    else
      begin
        v_fee_override := round((v_item ->> 'fee_override')::numeric, 2);
      exception when others then
        raise exception 'INVALID_FEE_OVERRIDE: fee_override must be a valid number'
          using errcode = '22023';
      end;

      if v_fee_override < 0 then
        raise exception 'INVALID_FEE_OVERRIDE: fee_override must be nonnegative'
          using errcode = '22023';
      end if;
    end if;

    -- For 'all' mode, rows are needed only when a branch has an explicit fee_override.
    if p_branch_availability_type = 'selected' or v_fee_override is not null then
      insert into public.academic_course_branches (
        institute_id,
        course_id,
        branch_id,
        fee_override
      ) values (
        p_institute_id,
        p_course_id,
        v_branch_id,
        v_fee_override
      );
    end if;
  end loop;
end;
$$;

revoke all on function private.apply_course_branches_atomic(uuid, uuid, text, jsonb)
  from public, anon, authenticated;

create or replace function public.create_academic_course(
  p_institute_id uuid,
  p_name text,
  p_base_fee numeric,
  p_description text default null,
  p_duration_value integer default null,
  p_duration_unit text default null,
  p_branch_availability_type text default 'all',
  p_branches jsonb default null,
  p_subjects jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text;
  v_clean_desc text;
  v_clean_unit text;
  v_base_fee numeric(14,2);
  v_availability text;
  v_code text;
  v_course public.academic_courses%rowtype;
  v_subj_item jsonb;
  v_subject_id uuid;
  v_sort_order integer;
  v_subj_status text;
  v_seen_subjects uuid[] := '{}'::uuid[];
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide courses'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_COURSE_NAME: Course name is required'
      using errcode = '22023';
  end if;

  if p_base_fee is null or p_base_fee < 0 then
    raise exception 'INVALID_BASE_FEE: base_fee must be nonnegative'
      using errcode = '22023';
  end if;
  v_base_fee := round(p_base_fee, 2);

  v_clean_desc := nullif(btrim(coalesce(p_description, '')), '');
  v_clean_unit := nullif(btrim(coalesce(p_duration_unit, '')), '');

  if (p_duration_value is null) <> (v_clean_unit is null) then
    raise exception 'INVALID_DURATION: duration_value and duration_unit must be provided together'
      using errcode = '22023';
  end if;

  if p_duration_value is not null then
    if p_duration_value <= 0 then
      raise exception 'INVALID_DURATION: duration_value must be positive'
        using errcode = '22023';
    end if;
    if v_clean_unit not in ('days', 'weeks', 'months', 'years') then
      raise exception 'INVALID_DURATION: Invalid duration_unit'
        using errcode = '22023';
    end if;
  end if;

  v_availability := coalesce(nullif(btrim(coalesce(p_branch_availability_type, '')), ''), 'all');
  if v_availability not in ('all', 'selected') then
    raise exception 'INVALID_AVAILABILITY_TYPE: branch_availability_type must be all or selected'
      using errcode = '22023';
  end if;

  v_code := private.allocate_course_code(p_institute_id);

  insert into public.academic_courses (
    institute_id,
    code,
    name,
    description,
    duration_value,
    duration_unit,
    base_fee,
    branch_availability_type,
    status
  ) values (
    p_institute_id,
    v_code,
    v_clean_name,
    v_clean_desc,
    p_duration_value,
    v_clean_unit,
    v_base_fee,
    v_availability,
    'active'
  )
  returning * into v_course;

  if p_branches is not null then
    perform private.apply_course_branches_atomic(
      p_institute_id,
      v_course.id,
      v_availability,
      p_branches
    );
  end if;

  if p_subjects is not null then
    if jsonb_typeof(p_subjects) <> 'array' then
      raise exception 'INVALID_SUBJECT_LIST: subjects must be an array'
        using errcode = '22023';
    end if;

    for v_subj_item in select * from jsonb_array_elements(p_subjects) loop
      if jsonb_typeof(v_subj_item) <> 'object' then
        raise exception 'INVALID_SUBJECT_LIST: Each subject entry must be an object'
          using errcode = '22023';
      end if;

      begin
        v_subject_id := (v_subj_item ->> 'subject_id')::uuid;
      exception when others then
        raise exception 'INVALID_SUBJECT_ID: Invalid subject_id in subjects'
          using errcode = '22023';
      end;

      if v_subject_id is null then
        raise exception 'INVALID_SUBJECT_ID: subject_id is required'
          using errcode = '22023';
      end if;

      if v_subject_id = any(v_seen_subjects) then
        raise exception 'DUPLICATE_COURSE_SUBJECT: Duplicate subject_id in subjects'
          using errcode = '22023';
      end if;
      v_seen_subjects := array_append(v_seen_subjects, v_subject_id);

      select s.status into v_subj_status
      from public.academic_subjects s
      where s.institute_id = p_institute_id
        and s.id = v_subject_id
      for share;

      if not found then
        raise exception 'SUBJECT_NOT_FOUND: Subject does not belong to this institute'
          using errcode = 'P0002';
      end if;

      if v_subj_status <> 'active' then
        raise exception 'SUBJECT_NOT_ACTIVE: Only active subjects can be assigned to a course'
          using errcode = '23514';
      end if;

      v_sort_order := coalesce((v_subj_item ->> 'sort_order')::integer, 0);
      if v_sort_order < 0 then
        raise exception 'INVALID_SORT_ORDER: sort_order must be nonnegative'
          using errcode = '22023';
      end if;

      insert into public.academic_course_subjects (
        institute_id,
        course_id,
        subject_id,
        sort_order
      ) values (
        p_institute_id,
        v_course.id,
        v_subject_id,
        v_sort_order
      );
    end loop;
  end if;

  return to_jsonb(v_course);
end;
$$;

create or replace function public.update_academic_course(
  p_institute_id uuid,
  p_course_id uuid,
  p_name text default null,
  p_description text default null,
  p_set_description boolean default false,
  p_duration_value integer default null,
  p_duration_unit text default null,
  p_set_duration boolean default false,
  p_base_fee numeric default null,
  p_branch_availability_type text default null,
  p_branches jsonb default null,
  p_set_branches boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_courses%rowtype;
  v_updated public.academic_courses%rowtype;
  v_next_name text;
  v_next_desc text;
  v_next_duration_val integer;
  v_next_duration_unit text;
  v_next_base_fee numeric(14,2);
  v_next_availability text;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide courses'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Archived courses cannot be modified'
      using errcode = '23514';
  end if;

  if p_name is not null then
    v_next_name := nullif(btrim(p_name), '');
    if v_next_name is null then
      raise exception 'INVALID_COURSE_NAME: Course name cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_name := v_existing.name;
  end if;

  if p_set_description then
    v_next_desc := nullif(btrim(coalesce(p_description, '')), '');
  else
    v_next_desc := v_existing.description;
  end if;

  if p_set_duration then
    v_next_duration_unit := nullif(btrim(coalesce(p_duration_unit, '')), '');
    if (p_duration_value is null) <> (v_next_duration_unit is null) then
      raise exception 'INVALID_DURATION: duration_value and duration_unit must be provided together'
        using errcode = '22023';
    end if;
    if p_duration_value is not null then
      if p_duration_value <= 0 then
        raise exception 'INVALID_DURATION: duration_value must be positive'
          using errcode = '22023';
      end if;
      if v_next_duration_unit not in ('days', 'weeks', 'months', 'years') then
        raise exception 'INVALID_DURATION: Invalid duration_unit'
          using errcode = '22023';
      end if;
    end if;
    v_next_duration_val := p_duration_value;
  else
    v_next_duration_val := v_existing.duration_value;
    v_next_duration_unit := v_existing.duration_unit;
  end if;

  if p_base_fee is not null then
    if p_base_fee < 0 then
      raise exception 'INVALID_BASE_FEE: base_fee must be nonnegative'
        using errcode = '22023';
    end if;
    v_next_base_fee := round(p_base_fee, 2);
  else
    v_next_base_fee := v_existing.base_fee;
  end if;

  if p_branch_availability_type is not null then
    v_next_availability := btrim(p_branch_availability_type);
    if v_next_availability not in ('all', 'selected') then
      raise exception 'INVALID_AVAILABILITY_TYPE: branch_availability_type must be all or selected'
        using errcode = '22023';
    end if;
  else
    v_next_availability := v_existing.branch_availability_type;
  end if;

  if v_existing.branch_availability_type = 'all'
     and v_next_availability = 'selected'
     and not p_set_branches then
    raise exception 'COURSE_BRANCHES_REQUIRED: Explicit branches list is required when switching availability to selected'
      using errcode = '22023';
  end if;

  update public.academic_courses
  set
    name = v_next_name,
    description = v_next_desc,
    duration_value = v_next_duration_val,
    duration_unit = v_next_duration_unit,
    base_fee = v_next_base_fee,
    branch_availability_type = v_next_availability
  where institute_id = p_institute_id
    and id = p_course_id
  returning * into v_updated;

  if p_set_branches then
    perform private.apply_course_branches_atomic(
      p_institute_id,
      p_course_id,
      v_next_availability,
      p_branches
    );
  elsif v_existing.branch_availability_type = 'selected' and v_next_availability = 'all' then
    -- In 'all' mode, retain only rows with explicit fee overrides.
    delete from public.academic_course_branches
    where institute_id = p_institute_id
      and course_id = p_course_id
      and fee_override is null;
  end if;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.deactivate_academic_course(
  p_institute_id uuid,
  p_course_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_courses%rowtype;
  v_updated public.academic_courses%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide courses'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Archived courses cannot be deactivated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'inactive' then
    raise exception 'COURSE_ALREADY_INACTIVE: Course is already inactive'
      using errcode = '23514';
  end if;

  update public.academic_courses
  set status = 'inactive'
  where institute_id = p_institute_id
    and id = p_course_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.reactivate_academic_course(
  p_institute_id uuid,
  p_course_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_courses%rowtype;
  v_updated public.academic_courses%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide courses'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Archived courses cannot be reactivated'
      using errcode = '23514';
  end if;
  if v_existing.status = 'active' then
    raise exception 'COURSE_ALREADY_ACTIVE: Course is already active'
      using errcode = '23514';
  end if;

  update public.academic_courses
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_course_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.archive_academic_course(
  p_institute_id uuid,
  p_course_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_courses%rowtype;
  v_updated public.academic_courses%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required for institute-wide courses'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'COURSE_ALREADY_ARCHIVED: Course is already archived'
      using errcode = '23514';
  end if;

  update public.academic_courses
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_course_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.set_academic_course_branches(
  p_institute_id uuid,
  p_course_id uuid,
  p_branch_availability_type text,
  p_branches jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_courses%rowtype;
  v_updated public.academic_courses%rowtype;
  v_availability text;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to change course branch availability'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  v_availability := btrim(coalesce(p_branch_availability_type, ''));
  if v_availability not in ('all', 'selected') then
    raise exception 'INVALID_AVAILABILITY_TYPE: branch_availability_type must be all or selected'
      using errcode = '22023';
  end if;

  select * into v_existing
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Archived courses cannot be modified'
      using errcode = '23514';
  end if;

  update public.academic_courses
  set branch_availability_type = v_availability
  where institute_id = p_institute_id
    and id = p_course_id
  returning * into v_updated;

  perform private.apply_course_branches_atomic(
    p_institute_id,
    p_course_id,
    v_availability,
    coalesce(p_branches, '[]'::jsonb)
  );

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.set_academic_course_branch_pricing(
  p_institute_id uuid,
  p_course_id uuid,
  p_branch_id uuid,
  p_fee_override numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course public.academic_courses%rowtype;
  v_branch public.institute_branches%rowtype;
  v_fee numeric(14,2);
  v_row public.academic_course_branches%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, p_branch_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_course
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_course.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Archived courses cannot be modified'
      using errcode = '23514';
  end if;

  select * into v_branch
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and b.id = p_branch_id
  for share;

  if not found then
    raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_branch.status <> 'active' then
    raise exception 'BRANCH_NOT_ACTIVE: Branch must be active to configure course pricing'
      using errcode = '23514';
  end if;

  if p_fee_override is not null then
    if p_fee_override < 0 then
      raise exception 'INVALID_FEE_OVERRIDE: fee_override must be nonnegative'
        using errcode = '22023';
    end if;
    v_fee := round(p_fee_override, 2);
  else
    v_fee := null;
  end if;

  if v_course.branch_availability_type = 'selected' then
    update public.academic_course_branches
    set fee_override = v_fee
    where institute_id = p_institute_id
      and course_id = p_course_id
      and branch_id = p_branch_id
    returning * into v_row;

    if not found then
      raise exception 'COURSE_NOT_AVAILABLE_AT_BRANCH: Course is not assigned to this branch'
        using errcode = '23514';
    end if;
  else
    if v_fee is null then
      delete from public.academic_course_branches
      where institute_id = p_institute_id
        and course_id = p_course_id
        and branch_id = p_branch_id;
    else
      insert into public.academic_course_branches (
        institute_id,
        course_id,
        branch_id,
        fee_override
      ) values (
        p_institute_id,
        p_course_id,
        p_branch_id,
        v_fee
      )
      on conflict (course_id, branch_id) do update
        set fee_override = excluded.fee_override
      returning * into v_row;
    end if;
  end if;

  return jsonb_build_object(
    'branch_id', v_branch.id,
    'branch_code', v_branch.code,
    'branch_name', v_branch.name,
    'is_default', v_branch.is_default,
    'branch_status', v_branch.status,
    'fee_override', v_fee,
    'effective_fee', coalesce(v_fee, v_course.base_fee),
    'is_fee_overridden', v_fee is not null
  );
end;
$$;

create or replace function public.assign_academic_course_subject(
  p_institute_id uuid,
  p_course_id uuid,
  p_subject_id uuid,
  p_sort_order integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course public.academic_courses%rowtype;
  v_subject public.academic_subjects%rowtype;
  v_sort integer := coalesce(p_sort_order, 0);
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to manage course subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  if v_sort < 0 then
    raise exception 'INVALID_SORT_ORDER: sort_order must be nonnegative'
      using errcode = '22023';
  end if;

  select * into v_course
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_course.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Cannot modify subjects for an archived course'
      using errcode = '23514';
  end if;

  select * into v_subject
  from public.academic_subjects s
  where s.institute_id = p_institute_id
    and s.id = p_subject_id
  for share;

  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_subject.status <> 'active' then
    raise exception 'SUBJECT_NOT_ACTIVE: Only active subjects can be assigned to a course'
      using errcode = '23514';
  end if;

  insert into public.academic_course_subjects (
    institute_id,
    course_id,
    subject_id,
    sort_order
  ) values (
    p_institute_id,
    p_course_id,
    p_subject_id,
    v_sort
  );

  return jsonb_build_object(
    'subject_id', v_subject.id,
    'code', v_subject.code,
    'name', v_subject.name,
    'description', v_subject.description,
    'status', v_subject.status,
    'sort_order', v_sort
  );
end;
$$;

create or replace function public.reorder_academic_course_subjects(
  p_institute_id uuid,
  p_course_id uuid,
  p_subjects jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course public.academic_courses%rowtype;
  v_item jsonb;
  v_subject_id uuid;
  v_sort_order integer;
  v_seen_subjects uuid[] := '{}'::uuid[];
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to reorder course subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  if p_subjects is null or jsonb_typeof(p_subjects) <> 'array' or jsonb_array_length(p_subjects) = 0 then
    raise exception 'INVALID_SUBJECT_LIST: subjects must be a non-empty array'
      using errcode = '22023';
  end if;

  select * into v_course
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_course.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Cannot modify subjects for an archived course'
      using errcode = '23514';
  end if;

  for v_item in select * from jsonb_array_elements(p_subjects) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'INVALID_SUBJECT_LIST: Each subject entry must be an object'
        using errcode = '22023';
    end if;

    begin
      v_subject_id := (v_item ->> 'subject_id')::uuid;
    exception when others then
      raise exception 'INVALID_SUBJECT_ID: Invalid subject_id in subjects'
        using errcode = '22023';
    end;

    if v_subject_id is null then
      raise exception 'INVALID_SUBJECT_ID: subject_id is required'
        using errcode = '22023';
    end if;

    if v_subject_id = any(v_seen_subjects) then
      raise exception 'DUPLICATE_COURSE_SUBJECT: Duplicate subject_id in reorder request'
        using errcode = '22023';
    end if;
    v_seen_subjects := array_append(v_seen_subjects, v_subject_id);

    begin
      v_sort_order := (v_item ->> 'sort_order')::integer;
    exception when others then
      raise exception 'INVALID_SORT_ORDER: sort_order must be a nonnegative integer'
        using errcode = '22023';
    end;

    if v_sort_order is null or v_sort_order < 0 then
      raise exception 'INVALID_SORT_ORDER: sort_order must be nonnegative'
        using errcode = '22023';
    end if;

    update public.academic_course_subjects
    set sort_order = v_sort_order
    where institute_id = p_institute_id
      and course_id = p_course_id
      and subject_id = v_subject_id;

    if not found then
      raise exception 'COURSE_SUBJECT_NOT_FOUND: Subject is not assigned to this course'
        using errcode = 'P0002';
    end if;
  end loop;
end;
$$;

create or replace function public.remove_academic_course_subject(
  p_institute_id uuid,
  p_course_id uuid,
  p_subject_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course public.academic_courses%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.courses.manage') then
    raise exception 'PERMISSION_DENIED: academic.courses.manage permission is required'
      using errcode = '42501';
  end if;

  if not private.actor_has_all_branch_access(p_institute_id) then
    raise exception 'BRANCH_ACCESS_DENIED: All-branch access is required to remove course subjects'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_course
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and c.id = p_course_id
  for update;

  if not found then
    raise exception 'COURSE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_course.status = 'archived' then
    raise exception 'COURSE_ARCHIVED: Cannot modify subjects for an archived course'
      using errcode = '23514';
  end if;

  delete from public.academic_course_subjects
  where institute_id = p_institute_id
    and course_id = p_course_id
    and subject_id = p_subject_id;

  if not found then
    raise exception 'COURSE_SUBJECT_NOT_FOUND: Subject is not assigned to this course'
      using errcode = 'P0002';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Explicit Function Execution Grants (authenticated only)
-- ---------------------------------------------------------------------------
revoke all on function public.create_academic_session(uuid, text, date, date) from public, anon;
revoke all on function public.update_academic_session(uuid, uuid, text, date, date) from public, anon;
revoke all on function public.activate_academic_session(uuid, uuid) from public, anon;
revoke all on function public.complete_academic_session(uuid, uuid) from public, anon;
revoke all on function public.archive_academic_session(uuid, uuid) from public, anon;

revoke all on function public.create_academic_subject(uuid, text, text) from public, anon;
revoke all on function public.update_academic_subject(uuid, uuid, text, text, boolean) from public, anon;
revoke all on function public.deactivate_academic_subject(uuid, uuid) from public, anon;
revoke all on function public.reactivate_academic_subject(uuid, uuid) from public, anon;
revoke all on function public.archive_academic_subject(uuid, uuid) from public, anon;

revoke all on function public.create_academic_course(
  uuid, text, numeric, text, integer, text, text, jsonb, jsonb
) from public, anon;
revoke all on function public.update_academic_course(
  uuid, uuid, text, text, boolean, integer, text, boolean, numeric, text, jsonb, boolean
) from public, anon;
revoke all on function public.deactivate_academic_course(uuid, uuid) from public, anon;
revoke all on function public.reactivate_academic_course(uuid, uuid) from public, anon;
revoke all on function public.archive_academic_course(uuid, uuid) from public, anon;
revoke all on function public.set_academic_course_branches(uuid, uuid, text, jsonb) from public, anon;
revoke all on function public.set_academic_course_branch_pricing(uuid, uuid, uuid, numeric) from public, anon;
revoke all on function public.assign_academic_course_subject(uuid, uuid, uuid, integer) from public, anon;
revoke all on function public.reorder_academic_course_subjects(uuid, uuid, jsonb) from public, anon;
revoke all on function public.remove_academic_course_subject(uuid, uuid, uuid) from public, anon;

grant execute on function public.create_academic_session(uuid, text, date, date) to authenticated;
grant execute on function public.update_academic_session(uuid, uuid, text, date, date) to authenticated;
grant execute on function public.activate_academic_session(uuid, uuid) to authenticated;
grant execute on function public.complete_academic_session(uuid, uuid) to authenticated;
grant execute on function public.archive_academic_session(uuid, uuid) to authenticated;

grant execute on function public.create_academic_subject(uuid, text, text) to authenticated;
grant execute on function public.update_academic_subject(uuid, uuid, text, text, boolean) to authenticated;
grant execute on function public.deactivate_academic_subject(uuid, uuid) to authenticated;
grant execute on function public.reactivate_academic_subject(uuid, uuid) to authenticated;
grant execute on function public.archive_academic_subject(uuid, uuid) to authenticated;

grant execute on function public.create_academic_course(
  uuid, text, numeric, text, integer, text, text, jsonb, jsonb
) to authenticated;
grant execute on function public.update_academic_course(
  uuid, uuid, text, text, boolean, integer, text, boolean, numeric, text, jsonb, boolean
) to authenticated;
grant execute on function public.deactivate_academic_course(uuid, uuid) to authenticated;
grant execute on function public.reactivate_academic_course(uuid, uuid) to authenticated;
grant execute on function public.archive_academic_course(uuid, uuid) to authenticated;
grant execute on function public.set_academic_course_branches(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.set_academic_course_branch_pricing(uuid, uuid, uuid, numeric) to authenticated;
grant execute on function public.assign_academic_course_subject(uuid, uuid, uuid, integer) to authenticated;
grant execute on function public.reorder_academic_course_subjects(uuid, uuid, jsonb) to authenticated;
grant execute on function public.remove_academic_course_subject(uuid, uuid, uuid) to authenticated;
