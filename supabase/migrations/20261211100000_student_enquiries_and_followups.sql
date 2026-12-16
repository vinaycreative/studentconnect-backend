-- Milestone 02 / BE-01: Student enquiry management and follow-ups.
-- The optional student_id relationship is intentionally completed by the
-- students migration (docs/database/03-student-lifecycle.md §13).

insert into public.institute_permissions (key, module, description)
values
  ('student.enquiries.read', 'student', 'View enquiries and follow-up history in authorized scope'),
  ('student.enquiries.manage', 'student', 'Create and manage enquiries, course interests, and follow-ups')
on conflict (key) do nothing;

create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_admin uuid; v_roles jsonb;
begin
  with inserted as (
    insert into public.institute_roles (institute_id, name, description, system_key, status)
    values
      (p_institute_id, 'Administrator', 'Full administrative access across the institute', 'administrator', 'active'),
      (p_institute_id, 'Receptionist', 'Front-desk enquiries, admissions, and visitor coordination', 'receptionist', 'active'),
      (p_institute_id, 'Accountant', 'Fee collection, receipts, and financial reporting', 'accountant', 'active'),
      (p_institute_id, 'Counselor', 'Lead management, student counseling, and follow-ups', 'counselor', 'active'),
      (p_institute_id, 'Professor', 'Academic instruction, attendance, and assessments', 'professor', 'active')
    returning *
  )
  select (select id from inserted where system_key = 'administrator'),
         coalesce(jsonb_agg(to_jsonb(inserted) order by name), '[]'::jsonb)
    into v_admin, v_roles from inserted;
  if v_admin is not null then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, v_admin, id from public.institute_permissions
    on conflict (role_id, permission_id) do nothing;
  end if;
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
    from public.institute_roles r cross join public.institute_permissions p
   where r.institute_id = p_institute_id
     and r.system_key in ('receptionist', 'counselor')
     and p.key in (
       'institute.read', 'branches.read',
       'academic.sessions.read', 'academic.courses.read', 'academic.subjects.read',
       'academic.batches.read', 'academic.classrooms.read', 'academic.professor_assignments.read',
       'student.enquiries.read', 'student.enquiries.manage'
     )
  on conflict (role_id, permission_id) do nothing;
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
    from public.institute_roles r cross join public.institute_permissions p
   where r.institute_id = p_institute_id
     and r.system_key in ('accountant', 'professor')
     and p.key in (
       'institute.read', 'branches.read',
       'academic.sessions.read', 'academic.courses.read', 'academic.subjects.read',
       'academic.batches.read', 'academic.classrooms.read', 'academic.professor_assignments.read',
       'student.enquiries.read'
     )
  on conflict (role_id, permission_id) do nothing;
  return v_roles;
end;
$$;
revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator' and p.key in ('student.enquiries.read', 'student.enquiries.manage')
on conflict (role_id, permission_id) do nothing;
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id from public.institute_roles r
cross join public.institute_permissions p
where r.system_key in ('receptionist', 'counselor')
  and p.key in ('student.enquiries.read', 'student.enquiries.manage')
on conflict (role_id, permission_id) do nothing;
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id from public.institute_roles r
cross join public.institute_permissions p
where r.system_key in ('accountant', 'professor') and p.key = 'student.enquiries.read'
on conflict (role_id, permission_id) do nothing;

create table public.student_enquiries (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  branch_id uuid,
  student_id uuid,
  enquiry_code text not null,
  student_name text not null,
  email text,
  phone text,
  guardian_name text,
  guardian_phone text,
  source text not null,
  source_details jsonb not null default '{}'::jsonb,
  assigned_member_id uuid,
  message text,
  status text not null default 'new',
  lost_reason text,
  converted_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_student_enquiries_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_enquiries_branch foreign key (institute_id, branch_id) references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_student_enquiries_assigned_member foreign key (institute_id, assigned_member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_student_enquiries_created_by foreign key (institute_id, created_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_enquiries_institute_id_id unique (institute_id, id),
  constraint uq_student_enquiries_institute_code unique (institute_id, enquiry_code),
  constraint chk_student_enquiries_status check (status in ('new', 'contacted', 'interested', 'follow_up', 'converted', 'lost')),
  constraint chk_student_enquiries_source check (source in ('walk_in', 'website', 'phone', 'referral', 'social_media', 'other')),
  constraint chk_student_enquiries_contact check (nullif(btrim(email), '') is not null or nullif(btrim(phone), '') is not null or nullif(btrim(guardian_phone), '') is not null),
  constraint chk_student_enquiries_lost_reason check (status <> 'lost' or nullif(btrim(lost_reason), '') is not null),
  constraint chk_student_enquiries_converted check (status <> 'converted' or (converted_at is not null and student_id is not null))
);

create table public.student_enquiry_courses (
  institute_id uuid not null,
  enquiry_id uuid not null,
  course_id uuid not null,
  constraint pk_student_enquiry_courses primary key (enquiry_id, course_id),
  constraint fk_student_enquiry_courses_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_enquiry_courses_enquiry foreign key (institute_id, enquiry_id) references public.student_enquiries(institute_id, id) on delete cascade,
  constraint fk_student_enquiry_courses_course foreign key (institute_id, course_id) references public.academic_courses(institute_id, id) on delete restrict
);

create table public.student_enquiry_followups (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  enquiry_id uuid not null,
  member_id uuid not null,
  interaction_type text not null,
  notes text,
  outcome text,
  followup_at timestamptz,
  completed_at timestamptz,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_student_enquiry_followups_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_enquiry_followups_enquiry foreign key (institute_id, enquiry_id) references public.student_enquiries(institute_id, id) on delete cascade,
  constraint fk_student_enquiry_followups_member foreign key (institute_id, member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_enquiry_followups_institute_id_id unique (institute_id, id),
  constraint chk_student_enquiry_followups_type check (interaction_type in ('call', 'meeting', 'email', 'message', 'note', 'other')),
  constraint chk_student_enquiry_followups_status check (status in ('pending', 'completed', 'cancelled')),
  constraint chk_student_enquiry_followups_pending_date check (status <> 'pending' or followup_at is not null),
  constraint chk_student_enquiry_followups_completed_date check (status <> 'completed' or completed_at is not null)
);

create index idx_student_enquiries_status on public.student_enquiries(institute_id, status, created_at desc);
create index idx_student_enquiries_branch_status on public.student_enquiries(institute_id, branch_id, status);
create index idx_student_enquiries_assigned_status on public.student_enquiries(institute_id, assigned_member_id, status);
create index idx_student_enquiries_student on public.student_enquiries(institute_id, student_id);
create index idx_student_enquiries_phone on public.student_enquiries(institute_id, phone);
create index idx_student_enquiries_source on public.student_enquiries(institute_id, source, created_at desc);
create index idx_student_enquiry_courses_enquiry on public.student_enquiry_courses(institute_id, enquiry_id);
create index idx_student_enquiry_courses_course on public.student_enquiry_courses(institute_id, course_id);
create index idx_student_enquiry_followups_enquiry on public.student_enquiry_followups(institute_id, enquiry_id, created_at);
create index idx_student_enquiry_followups_member_status on public.student_enquiry_followups(institute_id, member_id, status, followup_at);
create index idx_student_enquiry_followups_status on public.student_enquiry_followups(institute_id, status, followup_at);
create trigger trg_student_enquiries_updated_at before update on public.student_enquiries for each row execute function private.set_updated_at();
create trigger trg_student_enquiry_followups_updated_at before update on public.student_enquiry_followups for each row execute function private.set_updated_at();

create or replace function private.can_access_student_enquiry(p_institute_id uuid, p_branch_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (private.has_institute_permission(p_institute_id, 'student.enquiries.read') or private.has_institute_permission(p_institute_id, 'student.enquiries.manage'))
     and (private.actor_has_all_branch_access(p_institute_id) or p_branch_id is null or private.has_branch_access(p_institute_id, p_branch_id));
$$;
create or replace function private.can_manage_student_enquiry(p_institute_id uuid, p_branch_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_institute_permission(p_institute_id, 'student.enquiries.manage')
     and (private.actor_has_all_branch_access(p_institute_id) or p_branch_id is null or private.has_branch_access(p_institute_id, p_branch_id));
$$;
revoke all on function private.can_access_student_enquiry(uuid, uuid) from public, anon, authenticated;
revoke all on function private.can_manage_student_enquiry(uuid, uuid) from public, anon, authenticated;

alter table public.student_enquiries enable row level security;
alter table public.student_enquiry_courses enable row level security;
alter table public.student_enquiry_followups enable row level security;
create policy student_enquiries_select on public.student_enquiries for select to authenticated using (private.can_access_student_enquiry(institute_id, branch_id));
create policy student_enquiries_insert on public.student_enquiries for insert to authenticated with check (private.can_manage_student_enquiry(institute_id, branch_id) and (created_by is null or created_by = private.current_institute_member_id(institute_id)));
create policy student_enquiries_update on public.student_enquiries for update to authenticated using (private.can_manage_student_enquiry(institute_id, branch_id)) with check (private.can_manage_student_enquiry(institute_id, branch_id));
create policy student_enquiry_courses_select on public.student_enquiry_courses for select to authenticated using (exists (select 1 from public.student_enquiries e where e.institute_id = institute_id and e.id = enquiry_id));
create policy student_enquiry_courses_write on public.student_enquiry_courses for all to authenticated using (exists (select 1 from public.student_enquiries e where e.institute_id = institute_id and e.id = enquiry_id and private.can_manage_student_enquiry(e.institute_id, e.branch_id))) with check (exists (select 1 from public.student_enquiries e where e.institute_id = institute_id and e.id = enquiry_id and private.can_manage_student_enquiry(e.institute_id, e.branch_id)));
create policy student_enquiry_followups_select on public.student_enquiry_followups for select to authenticated using (exists (select 1 from public.student_enquiries e where e.institute_id = institute_id and e.id = enquiry_id));
create policy student_enquiry_followups_write on public.student_enquiry_followups for all to authenticated using (exists (select 1 from public.student_enquiries e where e.institute_id = institute_id and e.id = enquiry_id and private.can_manage_student_enquiry(e.institute_id, e.branch_id))) with check (exists (select 1 from public.student_enquiries e where e.institute_id = institute_id and e.id = enquiry_id and private.can_manage_student_enquiry(e.institute_id, e.branch_id)));

grant select on public.student_enquiries, public.student_enquiry_courses, public.student_enquiry_followups to authenticated;
revoke insert, update, delete on public.student_enquiries, public.student_enquiry_courses, public.student_enquiry_followups from authenticated;

create or replace function public.create_student_enquiry(
  p_institute_id uuid, p_student_name text, p_email text default null, p_phone text default null,
  p_guardian_name text default null, p_guardian_phone text default null, p_source text default 'other',
  p_source_details jsonb default '{}'::jsonb, p_branch_id uuid default null, p_assigned_member_id uuid default null,
  p_message text default null, p_course_ids uuid[] default '{}'
) returns public.student_enquiries language plpgsql security definer set search_path = '' as $$
declare v_row public.student_enquiries; v_course uuid;
begin
  if not private.can_manage_student_enquiry(p_institute_id, p_branch_id) then raise exception 'ENQUIRY_ACCESS_DENIED'; end if;
  if p_assigned_member_id is not null and not exists (select 1 from public.institute_members m where m.institute_id = p_institute_id and m.id = p_assigned_member_id and m.status = 'active') then raise exception 'ENQUIRY_ASSIGNEE_INVALID'; end if;
  insert into public.student_enquiries(institute_id, branch_id, enquiry_code, student_name, email, phone, guardian_name, guardian_phone, source, source_details, assigned_member_id, message, created_by)
  values (p_institute_id, p_branch_id, 'ENQ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), btrim(p_student_name), nullif(btrim(p_email), ''), nullif(btrim(p_phone), ''), nullif(btrim(p_guardian_name), ''), nullif(btrim(p_guardian_phone), ''), p_source, coalesce(p_source_details, '{}'::jsonb), p_assigned_member_id, nullif(btrim(p_message), ''), private.current_institute_member_id(p_institute_id)) returning * into v_row;
  foreach v_course in array coalesce(p_course_ids, '{}') loop
    if not exists (select 1 from public.academic_courses c where c.institute_id = p_institute_id and c.id = v_course) then raise exception 'ENQUIRY_COURSE_INVALID'; end if;
    insert into public.student_enquiry_courses(institute_id, enquiry_id, course_id) values (p_institute_id, v_row.id, v_course);
  end loop;
  return v_row;
end; $$;

create or replace function public.update_student_enquiry(
  p_institute_id uuid, p_enquiry_id uuid, p_student_name text default null, p_email text default null,
  p_phone text default null, p_guardian_name text default null, p_guardian_phone text default null,
  p_source text default null, p_source_details jsonb default null, p_branch_id uuid default null,
  p_assigned_member_id uuid default null, p_message text default null, p_status text default null,
  p_lost_reason text default null, p_course_ids uuid[] default null
) returns public.student_enquiries language plpgsql security definer set search_path = '' as $$
declare v_row public.student_enquiries; v_course uuid; v_old_branch uuid;
begin
  select branch_id into v_old_branch from public.student_enquiries where institute_id = p_institute_id and id = p_enquiry_id for update;
  if not found then raise exception 'ENQUIRY_NOT_FOUND'; end if;
  if p_status = 'converted' then raise exception 'ENQUIRY_CONVERSION_OUT_OF_SCOPE'; end if;
  if not private.can_manage_student_enquiry(p_institute_id, coalesce(p_branch_id, v_old_branch)) then raise exception 'ENQUIRY_ACCESS_DENIED'; end if;
  if p_assigned_member_id is not null and not exists (select 1 from public.institute_members m where m.institute_id = p_institute_id and m.id = p_assigned_member_id and m.status = 'active') then raise exception 'ENQUIRY_ASSIGNEE_INVALID'; end if;
  update public.student_enquiries set
    student_name = coalesce(nullif(btrim(p_student_name), ''), student_name), email = case when p_email is null then email else nullif(btrim(p_email), '') end,
    phone = case when p_phone is null then phone else nullif(btrim(p_phone), '') end, guardian_name = case when p_guardian_name is null then guardian_name else nullif(btrim(p_guardian_name), '') end,
    guardian_phone = case when p_guardian_phone is null then guardian_phone else nullif(btrim(p_guardian_phone), '') end, source = coalesce(p_source, source), source_details = coalesce(p_source_details, source_details),
    branch_id = coalesce(p_branch_id, branch_id), assigned_member_id = case when p_assigned_member_id is null then assigned_member_id else p_assigned_member_id end,
    message = case when p_message is null then message else nullif(btrim(p_message), '') end, status = coalesce(p_status, status), lost_reason = case when p_lost_reason is null then lost_reason else nullif(btrim(p_lost_reason), '') end,
    converted_at = case when p_status = 'converted' and converted_at is null then now() when p_status is not null and p_status <> 'converted' then null else converted_at end
  where institute_id = p_institute_id and id = p_enquiry_id returning * into v_row;
  if p_course_ids is not null then
    delete from public.student_enquiry_courses where institute_id = p_institute_id and enquiry_id = p_enquiry_id;
    foreach v_course in array p_course_ids loop
      if not exists (select 1 from public.academic_courses c where c.institute_id = p_institute_id and c.id = v_course) then raise exception 'ENQUIRY_COURSE_INVALID'; end if;
      insert into public.student_enquiry_courses values (p_institute_id, p_enquiry_id, v_course);
    end loop;
  end if;
  return v_row;
end; $$;

create or replace function public.create_student_enquiry_followup(
  p_institute_id uuid, p_enquiry_id uuid, p_member_id uuid, p_interaction_type text,
  p_notes text default null, p_outcome text default null, p_followup_at timestamptz default null,
  p_completed_at timestamptz default null, p_status text default 'pending'
) returns public.student_enquiry_followups language plpgsql security definer set search_path = '' as $$
declare v_row public.student_enquiry_followups; v_branch uuid;
begin
  select branch_id into v_branch from public.student_enquiries where institute_id = p_institute_id and id = p_enquiry_id;
  if not found then raise exception 'ENQUIRY_NOT_FOUND'; end if;
  if not private.can_manage_student_enquiry(p_institute_id, v_branch) then raise exception 'ENQUIRY_ACCESS_DENIED'; end if;
  if not exists (select 1 from public.institute_members m where m.institute_id = p_institute_id and m.id = p_member_id and m.status = 'active') then raise exception 'ENQUIRY_MEMBER_INVALID'; end if;
  insert into public.student_enquiry_followups(institute_id, enquiry_id, member_id, interaction_type, notes, outcome, followup_at, completed_at, status)
  values (p_institute_id, p_enquiry_id, p_member_id, p_interaction_type, nullif(btrim(p_notes), ''), nullif(btrim(p_outcome), ''), p_followup_at, p_completed_at, p_status) returning * into v_row;
  return v_row;
end; $$;

create or replace function public.update_student_enquiry_followup(
  p_institute_id uuid, p_enquiry_id uuid, p_followup_id uuid, p_interaction_type text default null,
  p_notes text default null, p_outcome text default null, p_followup_at timestamptz default null,
  p_completed_at timestamptz default null, p_status text default null
) returns public.student_enquiry_followups language plpgsql security definer set search_path = '' as $$
declare v_row public.student_enquiry_followups; v_branch uuid;
begin
  select e.branch_id into v_branch from public.student_enquiries e where e.institute_id = p_institute_id and e.id = p_enquiry_id;
  if not private.can_manage_student_enquiry(p_institute_id, v_branch) then raise exception 'ENQUIRY_ACCESS_DENIED'; end if;
  update public.student_enquiry_followups set interaction_type = coalesce(p_interaction_type, interaction_type), notes = case when p_notes is null then notes else nullif(btrim(p_notes), '') end,
    outcome = case when p_outcome is null then outcome else nullif(btrim(p_outcome), '') end, followup_at = coalesce(p_followup_at, followup_at), completed_at = coalesce(p_completed_at, completed_at), status = coalesce(p_status, status)
  where institute_id = p_institute_id and enquiry_id = p_enquiry_id and id = p_followup_id returning * into v_row;
  if not found then raise exception 'FOLLOWUP_NOT_FOUND'; end if;
  return v_row;
end; $$;

revoke all on function public.create_student_enquiry(uuid,text,text,text,text,text,text,jsonb,uuid,uuid,text,uuid[]) from public, anon;
revoke all on function public.update_student_enquiry(uuid,uuid,text,text,text,text,text,text,jsonb,uuid,uuid,text,text,text,uuid[]) from public, anon;
revoke all on function public.create_student_enquiry_followup(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz,text) from public, anon;
revoke all on function public.update_student_enquiry_followup(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz,text) from public, anon;
grant execute on function public.create_student_enquiry(uuid,text,text,text,text,text,text,jsonb,uuid,uuid,text,uuid[]) to authenticated;
grant execute on function public.update_student_enquiry(uuid,uuid,text,text,text,text,text,text,jsonb,uuid,uuid,text,text,text,uuid[]) to authenticated;
grant execute on function public.create_student_enquiry_followup(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz,text) to authenticated;
grant execute on function public.update_student_enquiry_followup(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz,text) to authenticated;

grant execute on function private.can_access_student_enquiry(uuid, uuid)
  to authenticated, service_role;

grant execute on function private.can_manage_student_enquiry(uuid, uuid)
  to authenticated, service_role;