-- Migration 19: Professor Subject Expertise and Batch Teaching Assignments
-- Authority: docs/database/02-academic-structure.md, docs/domains/academic-structure.md, docs/database/STANDARDS.md

-- ---------------------------------------------------------------------------
-- 1. Register Professor Assignment Permissions & Update Predefined Role Mappings
-- ---------------------------------------------------------------------------
insert into public.institute_permissions (key, module, description)
values
  (
    'academic.professor_assignments.read',
    'academic',
    'View professor subject expertise and batch teaching assignments within authorized scope'
  ),
  (
    'academic.professor_assignments.manage',
    'academic',
    'Manage professor subject expertise and batch teaching assignments within authorized scope'
  )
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
      'academic.classrooms.read',
      'academic.professor_assignments.read'
    )
  where r.institute_id = p_institute_id
    and r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
  on conflict (role_id, permission_id) do nothing;

  return v_roles;
end;
$$;

revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;

-- Backfill new professor assignment permissions onto existing predefined roles.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in (
    'academic.professor_assignments.read',
    'academic.professor_assignments.manage'
  )
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in ('academic.professor_assignments.read')
where r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
on conflict (role_id, permission_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Tables: academic_professor_subjects & academic_professor_batch_assignments
-- ---------------------------------------------------------------------------

-- 2.1 academic_professor_subjects: Professor subject expertise relationships
create table public.academic_professor_subjects (
  institute_id uuid not null,
  professor_id uuid not null,
  subject_id uuid not null,

  constraint pk_academic_professor_subjects primary key (professor_id, subject_id),
  constraint fk_academic_professor_subjects_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_academic_professor_subjects_professor
    foreign key (institute_id, professor_id) references public.institute_professors (institute_id, id) on delete restrict,
  constraint fk_academic_professor_subjects_subject
    foreign key (institute_id, subject_id) references public.academic_subjects (institute_id, id) on delete restrict
);

create index idx_academic_professor_subjects_institute_professor
  on public.academic_professor_subjects (institute_id, professor_id);

create index idx_academic_professor_subjects_institute_subject
  on public.academic_professor_subjects (institute_id, subject_id);

-- 2.2 academic_professor_batch_assignments: Effective-dated professor teaching assignments
create table public.academic_professor_batch_assignments (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  professor_id uuid not null,
  batch_id uuid not null,
  subject_id uuid null,
  start_date date not null,
  end_date date null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_academic_prof_batch_assign_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_academic_prof_batch_assign_professor
    foreign key (institute_id, professor_id) references public.institute_professors (institute_id, id) on delete restrict,
  constraint fk_academic_prof_batch_assign_batch
    foreign key (institute_id, batch_id) references public.academic_batches (institute_id, id) on delete restrict,
  constraint fk_academic_prof_batch_assign_subject
    foreign key (institute_id, subject_id) references public.academic_subjects (institute_id, id) on delete restrict,
  constraint uq_academic_prof_batch_assign_institute_id_id unique (institute_id, id),
  constraint chk_academic_prof_batch_assign_dates_valid check (
    end_date is null or end_date >= start_date
  ),
  constraint chk_academic_prof_batch_assign_status check (
    status in ('active', 'inactive', 'completed', 'cancelled')
  ),
  constraint excl_academic_prof_batch_assign_with_subject
    exclude using gist (
      institute_id extensions.gist_uuid_ops with =,
      professor_id extensions.gist_uuid_ops with =,
      batch_id extensions.gist_uuid_ops with =,
      subject_id extensions.gist_uuid_ops with =,
      daterange(start_date, end_date, '[]') with &&
    )
    where (status = 'active' and subject_id is not null),
  constraint excl_academic_prof_batch_assign_without_subject
    exclude using gist (
      institute_id extensions.gist_uuid_ops with =,
      professor_id extensions.gist_uuid_ops with =,
      batch_id extensions.gist_uuid_ops with =,
      daterange(start_date, end_date, '[]') with &&
    )
    where (status = 'active' and subject_id is null)
);

create index idx_academic_prof_batch_assign_institute_professor_status
  on public.academic_professor_batch_assignments (institute_id, professor_id, status);

create index idx_academic_prof_batch_assign_institute_batch_status
  on public.academic_professor_batch_assignments (institute_id, batch_id, status);

create index idx_academic_prof_batch_assign_institute_subject
  on public.academic_professor_batch_assignments (institute_id, subject_id);

create trigger trg_academic_prof_batch_assign_set_updated_at
  before update on public.academic_professor_batch_assignments
  for each row
  execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Private Authorization & Validation Helpers
-- ---------------------------------------------------------------------------
create or replace function private.professor_belongs_to_current_member(
  p_institute_id uuid,
  p_professor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.institute_professors p
    where p.institute_id = p_institute_id
      and p.id = p_professor_id
      and p.member_id = (select private.current_institute_member_id(p_institute_id))
  );
$$;

create or replace function private.can_read_professor_academic_scope(
  p_institute_id uuid,
  p_professor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select private.actor_has_all_branch_access(p_institute_id))
    or (select private.professor_belongs_to_current_member(p_institute_id, p_professor_id))
    or exists (
      select 1
      from public.institute_professors p
      inner join public.institute_members m
        on m.institute_id = p.institute_id
       and m.id = p.member_id
      where p.institute_id = p_institute_id
        and p.id = p_professor_id
        and (
          (
            m.branch_access_type = 'selected'
            and (
              not exists (
                select 1
                from public.institute_member_branches imb
                where imb.institute_id = p_institute_id
                  and imb.member_id = m.id
              )
              or exists (
                select 1
                from public.institute_member_branches imb
                where imb.institute_id = p_institute_id
                  and imb.member_id = m.id
                  and imb.branch_id in (select private.authorized_branch_ids(p_institute_id))
              )
            )
          )
          or exists (
            select 1
            from public.academic_professor_batch_assignments pba
            inner join public.academic_batches b
              on b.institute_id = pba.institute_id
             and b.id = pba.batch_id
            where pba.institute_id = p_institute_id
              and pba.professor_id = p.id
              and (select private.has_batch_or_classroom_branch_read_access(p_institute_id, b.branch_id))
          )
        )
    );
$$;

create or replace function private.can_manage_professor_expertise_scope(
  p_institute_id uuid,
  p_professor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select private.actor_has_all_branch_access(p_institute_id))
    or exists (
      select 1
      from public.institute_professors p
      inner join public.institute_members m
        on m.institute_id = p.institute_id
       and m.id = p.member_id
      where p.institute_id = p_institute_id
        and p.id = p_professor_id
        and m.branch_access_type = 'selected'
        and not exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and not (select private.has_branch_access(p_institute_id, imb.branch_id))
        )
    );
$$;

create or replace function private.has_batch_assignment_branch_read_access(
  p_institute_id uuid,
  p_batch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.academic_batches b
    where b.institute_id = p_institute_id
      and b.id = p_batch_id
      and (select private.has_batch_or_classroom_branch_read_access(p_institute_id, b.branch_id))
  );
$$;

create or replace function private.has_batch_assignment_branch_manage_access(
  p_institute_id uuid,
  p_batch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.academic_batches b
    where b.institute_id = p_institute_id
      and b.id = p_batch_id
      and (
        (select private.actor_has_all_branch_access(p_institute_id))
        or (select private.has_branch_access(p_institute_id, b.branch_id))
      )
  );
$$;

create or replace function private.validate_professor_subject_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prof_status text;
  v_member_status text;
  v_subj_status text;
begin
  select p.status, m.status
    into v_prof_status, v_member_status
  from public.institute_professors p
  inner join public.institute_members m
    on m.institute_id = p.institute_id
   and m.id = p.member_id
  where p.institute_id = new.institute_id
    and p.id = new.professor_id
  for share;

  if not found then
    raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_prof_status <> 'active' then
    raise exception 'PROFESSOR_NOT_ACTIVE: Subject expertise can only be assigned to an active professor'
      using errcode = '23514';
  end if;

  if v_member_status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE: Professor member account must be active'
      using errcode = '23514';
  end if;

  select s.status into v_subj_status
  from public.academic_subjects s
  where s.institute_id = new.institute_id
    and s.id = new.subject_id
  for share;

  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_subj_status <> 'active' then
    raise exception 'SUBJECT_NOT_ACTIVE: Only active subjects can be assigned as professor expertise'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function private.validate_professor_batch_assignment_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prof_status text;
  v_member_status text;
  v_batch public.academic_batches%rowtype;
  v_branch_status text;
  v_subj_status text;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('active', 'inactive') then
      raise exception 'INVALID_ASSIGNMENT_STATUS: New teaching assignments must start as active or inactive'
        using errcode = '23514';
    end if;

    select p.status, m.status
      into v_prof_status, v_member_status
    from public.institute_professors p
    inner join public.institute_members m
      on m.institute_id = p.institute_id
     and m.id = p.member_id
    where p.institute_id = new.institute_id
      and p.id = new.professor_id
    for share;

    if not found then
      raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_prof_status <> 'active' then
      raise exception 'PROFESSOR_NOT_ACTIVE: Teaching assignments require an active professor'
        using errcode = '23514';
    end if;

    if v_member_status <> 'active' then
      raise exception 'MEMBER_NOT_ACTIVE: Professor member profile must be active'
        using errcode = '23514';
    end if;

    select * into v_batch
    from public.academic_batches b
    where b.institute_id = new.institute_id
      and b.id = new.batch_id
    for share;

    if not found then
      raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_batch.status not in ('upcoming', 'active') then
      raise exception 'BATCH_NOT_ASSIGNABLE: Cannot assign professors to a % batch', v_batch.status
        using errcode = '23514';
    end if;

    select br.status into v_branch_status
    from public.institute_branches br
    where br.institute_id = new.institute_id
      and br.id = v_batch.branch_id
    for share;

    if v_branch_status is distinct from 'active' then
      raise exception 'BRANCH_NOT_ACTIVE: Teaching assignments require an active batch branch'
        using errcode = '23514';
    end if;

    if new.subject_id is not null then
      select s.status into v_subj_status
      from public.academic_subjects s
      where s.institute_id = new.institute_id
        and s.id = new.subject_id
      for share;

      if not found then
        raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
      end if;

      if v_subj_status <> 'active' then
        raise exception 'SUBJECT_NOT_ACTIVE: Only active subjects can be assigned in a teaching assignment'
          using errcode = '23514';
      end if;

      if not exists (
        select 1
        from public.academic_course_subjects cs
        where cs.institute_id = new.institute_id
          and cs.course_id = v_batch.course_id
          and cs.subject_id = new.subject_id
      ) then
        raise exception 'SUBJECT_NOT_IN_BATCH_COURSE: Specified subject does not belong to the batch course'
          using errcode = '23514';
      end if;
    end if;

    return new;
  end if;

  -- UPDATE validations
  if new.id <> old.id
     or new.institute_id <> old.institute_id
     or new.professor_id <> old.professor_id
     or new.batch_id <> old.batch_id then
    raise exception 'IMMUTABLE_IDENTIFIER: Assignment identifiers, professor, and batch cannot be changed'
      using errcode = '42501';
  end if;

  if old.status = 'completed' then
    raise exception 'ASSIGNMENT_COMPLETED: Completed teaching assignments are preserved historical records and cannot be modified'
      using errcode = '23514';
  end if;

  if old.status = 'cancelled' then
    raise exception 'ASSIGNMENT_CANCELLED: Cancelled teaching assignments are preserved historical records and cannot be modified'
      using errcode = '23514';
  end if;

  if new.subject_id is distinct from old.subject_id and new.subject_id is not null then
    select * into v_batch
    from public.academic_batches b
    where b.institute_id = new.institute_id
      and b.id = new.batch_id
    for share;

    select s.status into v_subj_status
    from public.academic_subjects s
    where s.institute_id = new.institute_id
      and s.id = new.subject_id
    for share;

    if not found then
      raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
    end if;

    if v_subj_status <> 'active' then
      raise exception 'SUBJECT_NOT_ACTIVE: Only active subjects can be assigned in a teaching assignment'
        using errcode = '23514';
    end if;

    if not exists (
      select 1
      from public.academic_course_subjects cs
      where cs.institute_id = new.institute_id
        and cs.course_id = v_batch.course_id
        and cs.subject_id = new.subject_id
    ) then
      raise exception 'SUBJECT_NOT_IN_BATCH_COURSE: Specified subject does not belong to the batch course'
        using errcode = '23514';
    end if;
  end if;

  if old.status = 'inactive' and new.status = 'active' then
    select p.status, m.status
      into v_prof_status, v_member_status
    from public.institute_professors p
    inner join public.institute_members m
      on m.institute_id = p.institute_id
     and m.id = p.member_id
    where p.institute_id = new.institute_id
      and p.id = new.professor_id
    for share;

    if v_prof_status <> 'active' then
      raise exception 'PROFESSOR_NOT_ACTIVE: Cannot reactivate assignment for an inactive or archived professor'
        using errcode = '23514';
    end if;

    if v_member_status <> 'active' then
      raise exception 'MEMBER_NOT_ACTIVE: Professor member profile must be active'
        using errcode = '23514';
    end if;

    select * into v_batch
    from public.academic_batches b
    where b.institute_id = new.institute_id
      and b.id = new.batch_id
    for share;

    if v_batch.status not in ('upcoming', 'active') then
      raise exception 'BATCH_NOT_ASSIGNABLE: Cannot reactivate assignment for a % batch', v_batch.status
        using errcode = '23514';
    end if;

    select br.status into v_branch_status
    from public.institute_branches br
    where br.institute_id = new.institute_id
      and br.id = v_batch.branch_id
    for share;

    if v_branch_status is distinct from 'active' then
      raise exception 'BRANCH_NOT_ACTIVE: Cannot reactivate assignment for an inactive or archived branch'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

-- RLS predicate helpers must be executable by authenticated; triggers remain private.
revoke all on function private.professor_belongs_to_current_member(uuid, uuid) from public, anon;
grant execute on function private.professor_belongs_to_current_member(uuid, uuid) to authenticated;

revoke all on function private.can_read_professor_academic_scope(uuid, uuid) from public, anon;
grant execute on function private.can_read_professor_academic_scope(uuid, uuid) to authenticated;

revoke all on function private.can_manage_professor_expertise_scope(uuid, uuid) from public, anon;
grant execute on function private.can_manage_professor_expertise_scope(uuid, uuid) to authenticated;

revoke all on function private.has_batch_assignment_branch_read_access(uuid, uuid) from public, anon;
grant execute on function private.has_batch_assignment_branch_read_access(uuid, uuid) to authenticated;

revoke all on function private.has_batch_assignment_branch_manage_access(uuid, uuid) from public, anon;
grant execute on function private.has_batch_assignment_branch_manage_access(uuid, uuid) to authenticated;

revoke all on function private.validate_professor_subject_insert() from public, anon, authenticated;
revoke all on function private.validate_professor_batch_assignment_write() from public, anon, authenticated;

create trigger trg_academic_professor_subjects_validate_insert
  before insert on public.academic_professor_subjects
  for each row
  execute function private.validate_professor_subject_insert();

create trigger trg_academic_prof_batch_assign_validate_write
  before insert or update on public.academic_professor_batch_assignments
  for each row
  execute function private.validate_professor_batch_assignment_write();

-- ---------------------------------------------------------------------------
-- 4. RLS Policies & Least-Privilege Grants
-- ---------------------------------------------------------------------------
alter table public.academic_professor_subjects enable row level security;
alter table public.academic_professor_batch_assignments enable row level security;

revoke all on table
  public.academic_professor_subjects,
  public.academic_professor_batch_assignments
from public, anon;

grant select, insert, delete on table public.academic_professor_subjects to authenticated;

grant select on table public.academic_professor_batch_assignments to authenticated;
grant insert (institute_id, professor_id, batch_id, subject_id, start_date, end_date, status)
  on table public.academic_professor_batch_assignments to authenticated;
grant update (subject_id, start_date, end_date, status)
  on table public.academic_professor_batch_assignments to authenticated;

grant all on table
  public.academic_professor_subjects,
  public.academic_professor_batch_assignments
to service_role;

-- academic_professor_subjects RLS
create policy academic_professor_subjects_select_authorized
  on public.academic_professor_subjects
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.professor_assignments.read'))
      or (select private.has_institute_permission(institute_id, 'academic.professor_assignments.manage'))
      or (select private.professor_belongs_to_current_member(institute_id, professor_id))
    )
    and (select private.can_read_professor_academic_scope(institute_id, professor_id))
  );

create policy academic_professor_subjects_insert_authorized
  on public.academic_professor_subjects
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.professor_assignments.manage'))
    and (select private.can_manage_professor_expertise_scope(institute_id, professor_id))
  );

create policy academic_professor_subjects_delete_authorized
  on public.academic_professor_subjects
  for delete
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.professor_assignments.manage'))
    and (select private.can_manage_professor_expertise_scope(institute_id, professor_id))
  );

-- academic_professor_batch_assignments RLS
create policy academic_prof_batch_assign_select_authorized
  on public.academic_professor_batch_assignments
  for select
  to authenticated
  using (
    (institute_id in (select private.user_institute_ids()))
    and (
      (select private.has_institute_permission(institute_id, 'academic.professor_assignments.read'))
      or (select private.has_institute_permission(institute_id, 'academic.professor_assignments.manage'))
      or (select private.professor_belongs_to_current_member(institute_id, professor_id))
    )
    and (select private.has_batch_assignment_branch_read_access(institute_id, batch_id))
  );

create policy academic_prof_batch_assign_insert_authorized
  on public.academic_professor_batch_assignments
  for insert
  to authenticated
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.professor_assignments.manage'))
    and (select private.has_batch_assignment_branch_manage_access(institute_id, batch_id))
  );

create policy academic_prof_batch_assign_update_authorized
  on public.academic_professor_batch_assignments
  for update
  to authenticated
  using (
    status in ('active', 'inactive')
    and (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.professor_assignments.manage'))
    and (select private.has_batch_assignment_branch_manage_access(institute_id, batch_id))
  )
  with check (
    (institute_id in (select private.user_institute_ids()))
    and (select private.has_institute_permission(institute_id, 'academic.professor_assignments.manage'))
    and (select private.has_batch_assignment_branch_manage_access(institute_id, batch_id))
  );

-- ---------------------------------------------------------------------------
-- 5. Atomic Authenticated RPCs: Safe Display Projection & Subject Expertise
-- ---------------------------------------------------------------------------
create or replace function public.list_academic_professor_summaries(
  p_institute_id uuid,
  p_professor_ids uuid[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or (
       not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.read')
       and not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage')
       and not private.has_institute_permission(p_institute_id, 'professors.read')
       and not private.has_institute_permission(p_institute_id, 'professors.manage')
     ) then
    raise exception 'PERMISSION_DENIED: Academic professor assignment read permission is required'
      using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'professor_code', p.professor_code,
        'member_id', p.member_id,
        'first_name', m.first_name,
        'last_name', m.last_name,
        'status', p.status
      )
      order by p.professor_code asc, p.id asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.institute_professors p
  inner join public.institute_members m
    on m.institute_id = p.institute_id
   and m.id = p.member_id
  where p.institute_id = p_institute_id
    and (p_professor_ids is null or p.id = any(p_professor_ids))
    and (select private.can_read_professor_academic_scope(p_institute_id, p.id));

  return v_result;
end;
$$;

create or replace function public.assign_professor_subject(
  p_institute_id uuid,
  p_professor_id uuid,
  p_subject_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prof public.institute_professors%rowtype;
  v_subject public.academic_subjects%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_prof
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.id = p_professor_id
  for update;

  if not found then
    raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not private.can_manage_professor_expertise_scope(p_institute_id, p_professor_id) then
    raise exception 'BRANCH_ACCESS_DENIED: You do not have branch scope authority for this professor'
      using errcode = '42501';
  end if;

  select * into v_subject
  from public.academic_subjects s
  where s.institute_id = p_institute_id
    and s.id = p_subject_id
  for share;

  if not found then
    raise exception 'SUBJECT_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into public.academic_professor_subjects (
    institute_id,
    professor_id,
    subject_id
  ) values (
    p_institute_id,
    p_professor_id,
    p_subject_id
  );

  return jsonb_build_object(
    'subject_id', v_subject.id,
    'code', v_subject.code,
    'name', v_subject.name,
    'description', v_subject.description,
    'status', v_subject.status
  );
end;
$$;

create or replace function public.remove_professor_subject(
  p_institute_id uuid,
  p_professor_id uuid,
  p_subject_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prof public.institute_professors%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_prof
  from public.institute_professors p
  where p.institute_id = p_institute_id
    and p.id = p_professor_id
  for update;

  if not found then
    raise exception 'PROFESSOR_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not private.can_manage_professor_expertise_scope(p_institute_id, p_professor_id) then
    raise exception 'BRANCH_ACCESS_DENIED: You do not have branch scope authority for this professor'
      using errcode = '42501';
  end if;

  if v_prof.status = 'archived' then
    raise exception 'PROFESSOR_ARCHIVED: Cannot modify subject expertise for an archived professor'
      using errcode = '23514';
  end if;

  delete from public.academic_professor_subjects
  where institute_id = p_institute_id
    and professor_id = p_professor_id
    and subject_id = p_subject_id;

  if not found then
    raise exception 'PROFESSOR_SUBJECT_NOT_FOUND: Subject expertise is not assigned to this professor'
      using errcode = 'P0002';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Atomic Authenticated RPCs: Professor Batch Assignments
-- ---------------------------------------------------------------------------
create or replace function public.create_professor_batch_assignment(
  p_institute_id uuid,
  p_professor_id uuid,
  p_batch_id uuid,
  p_start_date date,
  p_subject_id uuid default null,
  p_end_date date default null,
  p_status text default 'active'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.academic_batches%rowtype;
  v_status text;
  v_assignment public.academic_professor_batch_assignments%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  if p_professor_id is null then
    raise exception 'INVALID_PROFESSOR_ID: professor_id is required'
      using errcode = '22023';
  end if;

  if p_batch_id is null then
    raise exception 'INVALID_BATCH_ID: batch_id is required'
      using errcode = '22023';
  end if;

  if p_start_date is null then
    raise exception 'INVALID_ASSIGNMENT_DATES: start_date is required'
      using errcode = '22023';
  end if;

  if p_end_date is not null and p_end_date < p_start_date then
    raise exception 'INVALID_ASSIGNMENT_DATES: end_date cannot precede start_date'
      using errcode = '22023';
  end if;

  v_status := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'active');
  if v_status not in ('active', 'inactive') then
    raise exception 'INVALID_ASSIGNMENT_STATUS: New teaching assignments must start as active or inactive'
      using errcode = '23514';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = p_batch_id
  for share;

  if not found then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);

  insert into public.academic_professor_batch_assignments (
    institute_id,
    professor_id,
    batch_id,
    subject_id,
    start_date,
    end_date,
    status
  ) values (
    p_institute_id,
    p_professor_id,
    p_batch_id,
    p_subject_id,
    p_start_date,
    p_end_date,
    v_status
  )
  returning * into v_assignment;

  return to_jsonb(v_assignment);
end;
$$;

create or replace function public.update_professor_batch_assignment(
  p_institute_id uuid,
  p_assignment_id uuid,
  p_subject_id uuid default null,
  p_set_subject boolean default false,
  p_start_date date default null,
  p_end_date date default null,
  p_set_end_date boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_professor_batch_assignments%rowtype;
  v_batch public.academic_batches%rowtype;
  v_next_subject_id uuid;
  v_next_start date;
  v_next_end date;
  v_updated public.academic_professor_batch_assignments%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_professor_batch_assignments a
  where a.institute_id = p_institute_id
    and a.id = p_assignment_id
  for update;

  if not found then
    raise exception 'ASSIGNMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = v_existing.batch_id
  for share;

  perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);

  if v_existing.status = 'completed' then
    raise exception 'ASSIGNMENT_COMPLETED: Completed teaching assignments cannot be modified'
      using errcode = '23514';
  end if;

  if v_existing.status = 'cancelled' then
    raise exception 'ASSIGNMENT_CANCELLED: Cancelled teaching assignments cannot be modified'
      using errcode = '23514';
  end if;

  v_next_subject_id := case when p_set_subject then p_subject_id else v_existing.subject_id end;
  v_next_start := coalesce(p_start_date, v_existing.start_date);
  v_next_end := case when p_set_end_date then p_end_date else v_existing.end_date end;

  if v_next_end is not null and v_next_end < v_next_start then
    raise exception 'INVALID_ASSIGNMENT_DATES: end_date cannot precede start_date'
      using errcode = '22023';
  end if;

  update public.academic_professor_batch_assignments
  set
    subject_id = v_next_subject_id,
    start_date = v_next_start,
    end_date = v_next_end
  where institute_id = p_institute_id
    and id = p_assignment_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.deactivate_professor_batch_assignment(
  p_institute_id uuid,
  p_assignment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_professor_batch_assignments%rowtype;
  v_batch public.academic_batches%rowtype;
  v_updated public.academic_professor_batch_assignments%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_professor_batch_assignments a
  where a.institute_id = p_institute_id
    and a.id = p_assignment_id
  for update;

  if not found then
    raise exception 'ASSIGNMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = v_existing.batch_id
  for share;

  perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);

  if v_existing.status = 'completed' then
    raise exception 'ASSIGNMENT_COMPLETED: Completed teaching assignments cannot be deactivated'
      using errcode = '23514';
  end if;

  if v_existing.status = 'cancelled' then
    raise exception 'ASSIGNMENT_CANCELLED: Cancelled teaching assignments cannot be deactivated'
      using errcode = '23514';
  end if;

  if v_existing.status = 'inactive' then
    raise exception 'ASSIGNMENT_ALREADY_INACTIVE: Teaching assignment is already inactive'
      using errcode = '23514';
  end if;

  update public.academic_professor_batch_assignments
  set status = 'inactive'
  where institute_id = p_institute_id
    and id = p_assignment_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.reactivate_professor_batch_assignment(
  p_institute_id uuid,
  p_assignment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_professor_batch_assignments%rowtype;
  v_batch public.academic_batches%rowtype;
  v_updated public.academic_professor_batch_assignments%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_professor_batch_assignments a
  where a.institute_id = p_institute_id
    and a.id = p_assignment_id
  for update;

  if not found then
    raise exception 'ASSIGNMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = v_existing.batch_id
  for share;

  perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);

  if v_existing.status = 'completed' then
    raise exception 'ASSIGNMENT_COMPLETED: Completed teaching assignments cannot be reactivated'
      using errcode = '23514';
  end if;

  if v_existing.status = 'cancelled' then
    raise exception 'ASSIGNMENT_CANCELLED: Cancelled teaching assignments cannot be reactivated'
      using errcode = '23514';
  end if;

  if v_existing.status = 'active' then
    raise exception 'ASSIGNMENT_ALREADY_ACTIVE: Teaching assignment is already active'
      using errcode = '23514';
  end if;

  update public.academic_professor_batch_assignments
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_assignment_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.complete_professor_batch_assignment(
  p_institute_id uuid,
  p_assignment_id uuid,
  p_end_date date default null,
  p_set_end_date boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_professor_batch_assignments%rowtype;
  v_batch public.academic_batches%rowtype;
  v_next_end date;
  v_updated public.academic_professor_batch_assignments%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_professor_batch_assignments a
  where a.institute_id = p_institute_id
    and a.id = p_assignment_id
  for update;

  if not found then
    raise exception 'ASSIGNMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = v_existing.batch_id
  for share;

  perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);

  if v_existing.status = 'completed' then
    raise exception 'ASSIGNMENT_COMPLETED: Teaching assignment is already completed'
      using errcode = '23514';
  end if;

  if v_existing.status = 'cancelled' then
    raise exception 'ASSIGNMENT_CANCELLED: Cancelled teaching assignments cannot be completed'
      using errcode = '23514';
  end if;

  v_next_end := case when p_set_end_date then p_end_date else v_existing.end_date end;
  if v_next_end is not null and v_next_end < v_existing.start_date then
    raise exception 'INVALID_ASSIGNMENT_DATES: end_date cannot precede start_date'
      using errcode = '22023';
  end if;

  update public.academic_professor_batch_assignments
  set
    status = 'completed',
    end_date = v_next_end
  where institute_id = p_institute_id
    and id = p_assignment_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.cancel_professor_batch_assignment(
  p_institute_id uuid,
  p_assignment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.academic_professor_batch_assignments%rowtype;
  v_batch public.academic_batches%rowtype;
  v_updated public.academic_professor_batch_assignments%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage') then
    raise exception 'PERMISSION_DENIED: academic.professor_assignments.manage permission is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  select * into v_existing
  from public.academic_professor_batch_assignments a
  where a.institute_id = p_institute_id
    and a.id = p_assignment_id
  for update;

  if not found then
    raise exception 'ASSIGNMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_batch
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and b.id = v_existing.batch_id
  for share;

  perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);

  if v_existing.status = 'completed' then
    raise exception 'ASSIGNMENT_COMPLETED: Completed teaching assignments cannot be cancelled'
      using errcode = '23514';
  end if;

  if v_existing.status = 'cancelled' then
    raise exception 'ASSIGNMENT_CANCELLED: Teaching assignment is already cancelled'
      using errcode = '23514';
  end if;

  update public.academic_professor_batch_assignments
  set status = 'cancelled'
  where institute_id = p_institute_id
    and id = p_assignment_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Explicit Function Execution Grants (authenticated only)
-- ---------------------------------------------------------------------------
revoke all on function public.list_academic_professor_summaries(uuid, uuid[]) from public, anon;
revoke all on function public.assign_professor_subject(uuid, uuid, uuid) from public, anon;
revoke all on function public.remove_professor_subject(uuid, uuid, uuid) from public, anon;
revoke all on function public.create_professor_batch_assignment(
  uuid, uuid, uuid, date, uuid, date, text
) from public, anon;
revoke all on function public.update_professor_batch_assignment(
  uuid, uuid, uuid, boolean, date, date, boolean
) from public, anon;
revoke all on function public.deactivate_professor_batch_assignment(uuid, uuid) from public, anon;
revoke all on function public.reactivate_professor_batch_assignment(uuid, uuid) from public, anon;
revoke all on function public.complete_professor_batch_assignment(uuid, uuid, date, boolean) from public, anon;
revoke all on function public.cancel_professor_batch_assignment(uuid, uuid) from public, anon;

grant execute on function public.list_academic_professor_summaries(uuid, uuid[]) to authenticated;
grant execute on function public.assign_professor_subject(uuid, uuid, uuid) to authenticated;
grant execute on function public.remove_professor_subject(uuid, uuid, uuid) to authenticated;
grant execute on function public.create_professor_batch_assignment(
  uuid, uuid, uuid, date, uuid, date, text
) to authenticated;
grant execute on function public.update_professor_batch_assignment(
  uuid, uuid, uuid, boolean, date, date, boolean
) to authenticated;
grant execute on function public.deactivate_professor_batch_assignment(uuid, uuid) to authenticated;
grant execute on function public.reactivate_professor_batch_assignment(uuid, uuid) to authenticated;
grant execute on function public.complete_professor_batch_assignment(uuid, uuid, date, boolean) to authenticated;
grant execute on function public.cancel_professor_batch_assignment(uuid, uuid) to authenticated;
