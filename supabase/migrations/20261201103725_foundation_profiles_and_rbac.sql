-- Migration 4: Employee/Professor Profiles, Roles, and Branch Access
-- Sequence (01-foundation.md §16):
--   8.  institute_employees
--   9.  institute_professors
--   10. institute_roles
--   11. institute_role_permissions
--   12. institute_member_roles
--   13. institute_member_branches

-- 8. institute_employees: Employment-specific profile associated with an institute member.
create table public.institute_employees (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  member_id uuid not null,
  employee_code text not null,
  designation text not null,
  employment_type text not null,
  joining_date date null,
  leaving_date date null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_institute_employees_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_employees_member
    foreign key (institute_id, member_id) references public.institute_members (institute_id, id) on delete restrict,
  constraint uq_institute_employees_institute_id_id unique (institute_id, id),
  constraint uq_institute_employees_institute_id_member_id unique (institute_id, member_id),
  constraint uq_institute_employees_institute_id_code unique (institute_id, employee_code),
  constraint chk_institute_employees_code_nonempty check (btrim(employee_code) <> ''),
  constraint chk_institute_employees_designation_nonempty check (btrim(designation) <> ''),
  constraint chk_institute_employees_employment_type check (
    employment_type in ('full_time', 'part_time', 'contract', 'temporary')
  ),
  constraint chk_institute_employees_dates_valid check (
    joining_date is null or leaving_date is null or leaving_date >= joining_date
  ),
  constraint chk_institute_employees_status check (
    status in ('active', 'inactive', 'terminated', 'archived')
  )
);

create index idx_institute_employees_institute_status
  on public.institute_employees (institute_id, status);

create trigger trg_institute_employees_set_updated_at
  before update on public.institute_employees
  for each row
  execute function private.set_updated_at();

-- 9. institute_professors: Academic teaching profile associated with an institute member.
create table public.institute_professors (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  member_id uuid not null,
  professor_code text not null,
  qualifications text null,
  teaching_experience_months integer null,
  bio text null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_institute_professors_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_professors_member
    foreign key (institute_id, member_id) references public.institute_members (institute_id, id) on delete restrict,
  constraint uq_institute_professors_institute_id_id unique (institute_id, id),
  constraint uq_institute_professors_institute_id_member_id unique (institute_id, member_id),
  constraint uq_institute_professors_institute_id_code unique (institute_id, professor_code),
  constraint chk_institute_professors_code_nonempty check (btrim(professor_code) <> ''),
  constraint chk_institute_professors_experience_nonnegative check (
    teaching_experience_months is null or teaching_experience_months >= 0
  ),
  constraint chk_institute_professors_status check (status in ('active', 'inactive', 'archived'))
);

create index idx_institute_professors_institute_status
  on public.institute_professors (institute_id, status);

create trigger trg_institute_professors_set_updated_at
  before update on public.institute_professors
  for each row
  execute function private.set_updated_at();

-- 10. institute_roles: Institute-specific configurable authorization roles.
create table public.institute_roles (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  name text not null,
  description text null,
  system_key text null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_institute_roles_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint uq_institute_roles_institute_id_id unique (institute_id, id),
  constraint chk_institute_roles_name_nonempty check (btrim(name) <> ''),
  constraint chk_institute_roles_system_key_format check (
    system_key is null or (btrim(system_key) <> '' and system_key = lower(btrim(system_key)))
  ),
  constraint chk_institute_roles_status check (status in ('active', 'inactive', 'archived'))
);

create unique index uq_institute_roles_institute_normalized_name
  on public.institute_roles (institute_id, lower(btrim(name)));

create unique index uq_institute_roles_institute_system_key
  on public.institute_roles (institute_id, system_key)
  where system_key is not null;

create index idx_institute_roles_institute_status
  on public.institute_roles (institute_id, status);

create trigger trg_institute_roles_set_updated_at
  before update on public.institute_roles
  for each row
  execute function private.set_updated_at();

-- 11. institute_role_permissions: Role-to-permission assignments within an institute.
create table public.institute_role_permissions (
  institute_id uuid not null,
  role_id uuid not null,
  permission_id uuid not null,

  constraint pk_institute_role_permissions primary key (role_id, permission_id),
  constraint fk_institute_role_permissions_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_role_permissions_role
    foreign key (institute_id, role_id) references public.institute_roles (institute_id, id) on delete cascade,
  constraint fk_institute_role_permissions_permission
    foreign key (permission_id) references public.institute_permissions (id) on delete restrict
);

create index idx_institute_role_permissions_institute_role
  on public.institute_role_permissions (institute_id, role_id);

create index idx_institute_role_permissions_permission_id
  on public.institute_role_permissions (permission_id);

-- 12. institute_member_roles: Member-to-role assignments within an institute.
create table public.institute_member_roles (
  institute_id uuid not null,
  member_id uuid not null,
  role_id uuid not null,

  constraint pk_institute_member_roles primary key (member_id, role_id),
  constraint fk_institute_member_roles_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_member_roles_member
    foreign key (institute_id, member_id) references public.institute_members (institute_id, id) on delete cascade,
  constraint fk_institute_member_roles_role
    foreign key (institute_id, role_id) references public.institute_roles (institute_id, id) on delete restrict
);

create index idx_institute_member_roles_institute_member
  on public.institute_member_roles (institute_id, member_id);

create index idx_institute_member_roles_institute_role
  on public.institute_member_roles (institute_id, role_id);

-- 13. institute_member_branches: Explicit branch access assignments for institute members.
create table public.institute_member_branches (
  institute_id uuid not null,
  member_id uuid not null,
  branch_id uuid not null,

  constraint pk_institute_member_branches primary key (member_id, branch_id),
  constraint fk_institute_member_branches_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_member_branches_member
    foreign key (institute_id, member_id) references public.institute_members (institute_id, id) on delete cascade,
  constraint fk_institute_member_branches_branch
    foreign key (institute_id, branch_id) references public.institute_branches (institute_id, id) on delete restrict
);

create index idx_institute_member_branches_institute_member
  on public.institute_member_branches (institute_id, member_id);

create index idx_institute_member_branches_institute_branch
  on public.institute_member_branches (institute_id, branch_id);
