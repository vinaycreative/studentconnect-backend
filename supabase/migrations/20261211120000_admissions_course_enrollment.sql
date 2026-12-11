-- Milestone 02 / BE-03: atomic admissions, enrollments, admission-time finance and optional batch assignment.

insert into public.institute_permissions (key, module, description)
values
  ('student.enrollments.read', 'student', 'View student enrollments and admission history in authorized scope'),
  ('student.enrollments.manage', 'student', 'Create admissions and manage course enrollments')
on conflict (key) do nothing;

-- Keep newly created institute role catalogs aligned with the existing role initializer.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in ('student.enrollments.read', 'student.enrollments.manage')
on conflict (role_id, permission_id) do nothing;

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
  select (select id from inserted where system_key = 'administrator'), coalesce(jsonb_agg(to_jsonb(inserted) order by name), '[]'::jsonb)
  into v_admin, v_roles from inserted;
  if v_admin is not null then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, v_admin, id from public.institute_permissions on conflict (role_id, permission_id) do nothing;
  end if;
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id from public.institute_roles r cross join public.institute_permissions p
  where r.institute_id=p_institute_id and r.system_key in ('receptionist','counselor')
    and p.key in ('institute.read','branches.read','academic.sessions.read','academic.courses.read','academic.subjects.read','academic.batches.read','academic.classrooms.read','academic.professor_assignments.read','student.enquiries.read','student.enquiries.manage','student.profiles.read','student.profiles.manage','student.documents.read','student.documents.manage','student.enrollments.read','student.enrollments.manage')
  on conflict (role_id, permission_id) do nothing;
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id from public.institute_roles r cross join public.institute_permissions p
  where r.institute_id=p_institute_id and r.system_key in ('accountant','professor')
    and p.key in ('institute.read','branches.read','academic.sessions.read','academic.courses.read','academic.subjects.read','academic.batches.read','academic.classrooms.read','academic.professor_assignments.read','student.enquiries.read','student.profiles.read','student.documents.read','student.enrollments.read')
  on conflict (role_id, permission_id) do nothing;
  return v_roles;
end; $$;
revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key in ('receptionist', 'counselor')
  and p.key in ('student.enrollments.read', 'student.enrollments.manage')
on conflict (role_id, permission_id) do nothing;
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key in ('accountant', 'professor')
  and p.key = 'student.enrollments.read'
on conflict (role_id, permission_id) do nothing;

create table public.student_enrollments (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  student_id uuid not null,
  course_id uuid not null,
  branch_id uuid not null,
  session_id uuid,
  enquiry_id uuid,
  enrollment_code text not null,
  admission_date date not null default current_date,
  start_date date,
  expected_end_date date,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  status text not null default 'active',
  notes text,
  admitted_by uuid not null,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_student_enrollments_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_enrollments_student foreign key (institute_id, student_id) references public.students(institute_id, id) on delete restrict,
  constraint fk_student_enrollments_course foreign key (institute_id, course_id) references public.academic_courses(institute_id, id) on delete restrict,
  constraint fk_student_enrollments_branch foreign key (institute_id, branch_id) references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_student_enrollments_session foreign key (institute_id, session_id) references public.academic_sessions(institute_id, id) on delete restrict,
  constraint fk_student_enrollments_enquiry foreign key (institute_id, enquiry_id) references public.student_enquiries(institute_id, id) on delete restrict,
  constraint fk_student_enrollments_admitted_by foreign key (institute_id, admitted_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_enrollments_tenant_id unique (institute_id, id),
  constraint uq_student_enrollments_code unique (institute_id, enrollment_code),
  constraint uq_student_enrollments_idempotency unique (institute_id, idempotency_key),
  constraint chk_student_enrollments_status check (status in ('active','on_hold','completed','cancelled')),
  constraint chk_student_enrollments_dates check (expected_end_date is null or start_date is null or expected_end_date >= start_date),
  constraint chk_student_enrollments_completed check (status <> 'completed' or completed_at is not null),
  constraint chk_student_enrollments_cancelled check (status <> 'cancelled' or (cancelled_at is not null and nullif(btrim(cancellation_reason),'') is not null))
);

create table public.student_fee_agreements (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  enrollment_id uuid not null,
  currency text not null,
  base_amount numeric(14,2) not null,
  discount_type text,
  discount_value numeric(14,2) not null default 0,
  discount_amount numeric(14,2) not null default 0,
  scholarship_amount numeric(14,2) not null default 0,
  additional_charges jsonb not null default '[]'::jsonb,
  agreed_amount numeric(14,2) not null,
  discount_reason text,
  notes text,
  agreed_by uuid not null,
  agreed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_student_fee_agreements_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_fee_agreements_enrollment foreign key (institute_id, enrollment_id) references public.student_enrollments(institute_id, id) on delete restrict,
  constraint fk_student_fee_agreements_agreed_by foreign key (institute_id, agreed_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_fee_agreements_enrollment unique (institute_id, enrollment_id),
  constraint uq_student_fee_agreements_tenant_id unique (institute_id, id),
  constraint chk_student_fee_agreements_amounts check (base_amount >= 0 and discount_value >= 0 and discount_amount >= 0 and scholarship_amount >= 0 and agreed_amount >= 0),
  constraint chk_student_fee_agreements_discount check (discount_type is null or discount_type in ('fixed','percentage')),
  constraint chk_student_fee_agreements_charges check (jsonb_typeof(additional_charges) = 'array')
);

create table public.student_fee_installments (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  fee_agreement_id uuid not null,
  installment_number integer not null,
  name text,
  amount numeric(14,2) not null,
  due_date date not null,
  superseded_at timestamptz,
  superseded_by uuid,
  reschedule_reason text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_student_fee_installments_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_fee_installments_agreement foreign key (institute_id, fee_agreement_id) references public.student_fee_agreements(institute_id, id) on delete restrict,
  constraint fk_student_fee_installments_created_by foreign key (institute_id, created_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_fee_installments_tenant_id unique (institute_id, id),
  constraint chk_student_fee_installments_number check (installment_number > 0),
  constraint chk_student_fee_installments_amount check (amount > 0)
);

create table public.student_batch_assignments (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  enrollment_id uuid not null,
  batch_id uuid not null,
  roll_number text,
  start_date date not null,
  end_date date,
  change_reason text,
  assigned_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_student_batch_assignments_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_batch_assignments_enrollment foreign key (institute_id, enrollment_id) references public.student_enrollments(institute_id, id) on delete restrict,
  constraint fk_student_batch_assignments_batch foreign key (institute_id, batch_id) references public.academic_batches(institute_id, id) on delete restrict,
  constraint fk_student_batch_assignments_assigned_by foreign key (institute_id, assigned_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_batch_assignments_tenant_id unique (institute_id, id),
  constraint chk_student_batch_assignments_dates check (end_date is null or end_date >= start_date)
);

create index idx_student_enrollments_student_status on public.student_enrollments(institute_id, student_id, status);
create index idx_student_enrollments_branch_status on public.student_enrollments(institute_id, branch_id, status);
create index idx_student_enrollments_course_status on public.student_enrollments(institute_id, course_id, status);
create index idx_student_enrollments_enquiry on public.student_enrollments(institute_id, enquiry_id);
create index idx_student_fee_installments_agreement on public.student_fee_installments(institute_id, fee_agreement_id, due_date);
create unique index uq_student_fee_installments_effective_number on public.student_fee_installments(fee_agreement_id, installment_number) where superseded_at is null;
create index idx_student_batch_assignments_batch_dates on public.student_batch_assignments(institute_id, batch_id, start_date, end_date);
create index idx_student_batch_assignments_enrollment_dates on public.student_batch_assignments(institute_id, enrollment_id, start_date, end_date);

create trigger trg_student_enrollments_updated_at before update on public.student_enrollments for each row execute function private.set_updated_at();
create trigger trg_student_fee_agreements_updated_at before update on public.student_fee_agreements for each row execute function private.set_updated_at();
create trigger trg_student_fee_installments_updated_at before update on public.student_fee_installments for each row execute function private.set_updated_at();
create trigger trg_student_batch_assignments_updated_at before update on public.student_batch_assignments for each row execute function private.set_updated_at();

create or replace function private.can_access_student_enrollment(p_institute_id uuid, p_branch_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (private.has_institute_permission(p_institute_id,'student.enrollments.read') or private.has_institute_permission(p_institute_id,'student.enrollments.manage'))
    and (private.actor_has_all_branch_access(p_institute_id) or private.has_branch_access(p_institute_id,p_branch_id));
$$;
create or replace function private.can_manage_student_enrollment(p_institute_id uuid, p_branch_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_institute_permission(p_institute_id,'student.enrollments.manage')
    and (private.actor_has_all_branch_access(p_institute_id) or private.has_branch_access(p_institute_id,p_branch_id));
$$;
revoke all on function private.can_access_student_enrollment(uuid,uuid) from public, anon, authenticated;
revoke all on function private.can_manage_student_enrollment(uuid,uuid) from public, anon, authenticated;

alter table public.student_enrollments enable row level security;
alter table public.student_fee_agreements enable row level security;
alter table public.student_fee_installments enable row level security;
alter table public.student_batch_assignments enable row level security;
create policy student_enrollments_select on public.student_enrollments for select to authenticated using (private.can_access_student_enrollment(institute_id,branch_id));
create policy student_enrollments_insert on public.student_enrollments for insert to authenticated with check (private.can_manage_student_enrollment(institute_id,branch_id));
create policy student_enrollments_update on public.student_enrollments for update to authenticated using (private.can_manage_student_enrollment(institute_id,branch_id)) with check (private.can_manage_student_enrollment(institute_id,branch_id));
create policy student_fee_agreements_select on public.student_fee_agreements for select to authenticated using (exists (select 1 from public.student_enrollments e where e.institute_id = student_fee_agreements.institute_id and e.id = student_fee_agreements.enrollment_id and private.can_access_student_enrollment(e.institute_id,e.branch_id)));
create policy student_fee_installments_select on public.student_fee_installments for select to authenticated using (exists (select 1 from public.student_fee_agreements a join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id where a.institute_id=student_fee_installments.institute_id and a.id=student_fee_installments.fee_agreement_id and private.can_access_student_enrollment(e.institute_id,e.branch_id)));
create policy student_batch_assignments_select on public.student_batch_assignments for select to authenticated using (private.can_access_student_enrollment(institute_id,(select branch_id from public.student_enrollments e where e.institute_id=student_batch_assignments.institute_id and e.id=student_batch_assignments.enrollment_id)));
grant select on public.student_enrollments, public.student_fee_agreements, public.student_fee_installments, public.student_batch_assignments to authenticated;
revoke insert, update, delete on public.student_enrollments, public.student_fee_agreements, public.student_fee_installments, public.student_batch_assignments from authenticated;

create or replace function public.create_student_admission(
  p_institute_id uuid, p_course_id uuid, p_branch_id uuid, p_session_id uuid default null,
  p_enquiry_id uuid default null, p_student_id uuid default null, p_student jsonb default '{}'::jsonb,
  p_admission_date date default current_date, p_start_date date default null, p_expected_end_date date default null,
  p_notes text default null, p_idempotency_key text default null, p_discount_type text default null,
  p_discount_value numeric default 0, p_scholarship_amount numeric default 0, p_additional_charges jsonb default '[]'::jsonb,
  p_installments jsonb default null, p_batch_id uuid default null, p_roll_number text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id); v_student uuid; v_enrollment public.student_enrollments;
  v_course public.academic_courses; v_branch public.institute_branches; v_enquiry public.student_enquiries; v_batch public.academic_batches;
  v_base numeric(14,2); v_discount numeric(14,2); v_charges numeric(14,2); v_agreed numeric(14,2); v_currency text;
  v_existing public.student_enrollments; v_item jsonb; v_sum numeric(14,2) := 0; v_num integer := 0; v_start date := coalesce(p_start_date,p_admission_date);
begin
  if not private.can_manage_student_enrollment(p_institute_id,p_branch_id) then raise exception 'STUDENT_ACCESS_DENIED'; end if;
  if p_idempotency_key is null or btrim(p_idempotency_key) = '' then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;
  select * into v_existing from public.student_enrollments where institute_id=p_institute_id and idempotency_key=btrim(p_idempotency_key) for update;
  if found then
    if v_existing.course_id <> p_course_id or v_existing.branch_id <> p_branch_id or v_existing.enquiry_id is distinct from p_enquiry_id or (p_student_id is not null and v_existing.student_id <> p_student_id) then raise exception 'IDEMPOTENCY_KEY_REUSE'; end if;
    return jsonb_build_object('enrollment',to_jsonb(v_existing),'replayed',true);
  end if;
  select * into v_course from public.academic_courses where institute_id=p_institute_id and id=p_course_id for share;
  if not found then raise exception 'COURSE_NOT_FOUND'; end if;
  if v_course.status <> 'active' then raise exception 'COURSE_NOT_ACTIVE'; end if;
  select * into v_branch from public.institute_branches where institute_id=p_institute_id and id=p_branch_id for share;
  if not found then raise exception 'BRANCH_NOT_FOUND'; end if;
  if v_branch.status <> 'active' then raise exception 'BRANCH_NOT_ACTIVE'; end if;
  if v_course.branch_availability_type='selected' and not exists(select 1 from public.academic_course_branches cb where cb.institute_id=p_institute_id and cb.course_id=p_course_id and cb.branch_id=p_branch_id) then raise exception 'COURSE_NOT_AVAILABLE_AT_BRANCH'; end if;
  if p_session_id is not null and not exists(select 1 from public.academic_sessions s where s.institute_id=p_institute_id and s.id=p_session_id and s.status in ('upcoming','active')) then raise exception 'SESSION_NOT_ASSIGNABLE'; end if;
  if p_expected_end_date is not null and p_expected_end_date < v_start then raise exception 'INVALID_ENROLLMENT_DATES'; end if;
  if p_enquiry_id is not null then
    select * into v_enquiry from public.student_enquiries where institute_id=p_institute_id and id=p_enquiry_id for update;
    if not found then raise exception 'ENQUIRY_NOT_FOUND'; end if;
  end if;
  if p_student_id is not null then
    select id into v_student from public.students where institute_id=p_institute_id and id=p_student_id for update;
    if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
  elsif p_enquiry_id is not null then
    v_student := v_enquiry.student_id;
  end if;
  if v_student is null then
    if nullif(btrim(p_student->>'first_name'),'') is null and p_enquiry_id is not null then
      p_student := jsonb_build_object('first_name',v_enquiry.student_name,'email',v_enquiry.email,'phone',v_enquiry.phone,'guardian_details',case when v_enquiry.guardian_name is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('name',v_enquiry.guardian_name,'relationship','guardian','phone',v_enquiry.guardian_phone,'is_primary',true)) end);
    end if;
    if nullif(btrim(p_student->>'first_name'),'') is null then raise exception 'STUDENT_PROFILE_REQUIRED'; end if;
    if exists(select 1 from public.students s where s.institute_id=p_institute_id and s.status <> 'archived' and lower(s.first_name)=lower(btrim(p_student->>'first_name')) and nullif(p_student->>'date_of_birth','') is not null and s.date_of_birth=(p_student->>'date_of_birth')::date and ((nullif(p_student->>'phone','') is not null and s.phone=btrim(p_student->>'phone')) or (nullif(p_student->>'email','') is not null and lower(s.email)=lower(btrim(p_student->>'email'))))) then raise exception 'STUDENT_DUPLICATE_SUSPECTED'; end if;
    insert into public.students(institute_id,student_code,first_name,last_name,date_of_birth,gender,email,phone,guardian_details,education_details,notification_preferences,notes,created_by)
    values(p_institute_id,'STU-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),btrim(p_student->>'first_name'),nullif(btrim(p_student->>'last_name'),''),nullif(p_student->>'date_of_birth','')::date,nullif(p_student->>'gender',''),nullif(lower(btrim(p_student->>'email')),''),nullif(btrim(p_student->>'phone'),''),coalesce(p_student->'guardian_details','[]'::jsonb),coalesce(p_student->'education_details','{}'::jsonb),coalesce(p_student->'notification_preferences','{}'::jsonb),nullif(btrim(p_student->>'notes'),''),v_member) returning id into v_student;
  end if;
  if exists(select 1 from public.student_enrollments e where e.institute_id=p_institute_id and e.student_id=v_student and e.course_id=p_course_id and e.branch_id=p_branch_id and e.status in ('active','on_hold') and (e.session_id=p_session_id or e.session_id is null or p_session_id is null)) then raise exception 'DUPLICATE_ACTIVE_ENROLLMENT'; end if;
  if p_enquiry_id is not null then
    if v_enquiry.student_id is not null and v_enquiry.student_id <> v_student then raise exception 'ENQUIRY_STUDENT_MISMATCH'; end if;
    if not exists(select 1 from public.student_enquiry_courses where institute_id=p_institute_id and enquiry_id=p_enquiry_id and course_id=p_course_id) then raise exception 'COURSE_NOT_IN_ENQUIRY'; end if;
  end if;
  if p_batch_id is not null then
    select * into v_batch from public.academic_batches where institute_id=p_institute_id and id=p_batch_id for update;
    if not found then raise exception 'BATCH_NOT_FOUND'; end if;
    if v_batch.course_id<>p_course_id or v_batch.branch_id<>p_branch_id then raise exception 'BATCH_INCOMPATIBLE'; end if;
    if v_batch.status not in ('upcoming','active') then raise exception 'BATCH_NOT_ASSIGNABLE'; end if;
    if v_batch.capacity is not null and (select count(*) from public.student_batch_assignments a where a.institute_id=p_institute_id and a.batch_id=p_batch_id and a.start_date <= v_start and (a.end_date is null or a.end_date >= v_start)) >= v_batch.capacity then raise exception 'BATCH_CAPACITY_EXCEEDED'; end if;
    if p_roll_number is not null and exists(select 1 from public.student_batch_assignments a where a.institute_id=p_institute_id and a.batch_id=p_batch_id and a.roll_number=btrim(p_roll_number) and a.start_date <= v_start and (a.end_date is null or a.end_date >= v_start)) then raise exception 'BATCH_ROLL_NUMBER_CONFLICT'; end if;
  end if;
  v_base := coalesce((select fee_override from public.academic_course_branches where institute_id=p_institute_id and course_id=p_course_id and branch_id=p_branch_id),v_course.base_fee);
  v_discount := case when p_discount_type='percentage' then round(v_base * greatest(0,least(100,p_discount_value))/100,2) when p_discount_type='fixed' then round(p_discount_value,2) else 0 end;
  if p_discount_type='percentage' and (p_discount_value < 0 or p_discount_value > 100) then raise exception 'INVALID_DISCOUNT'; end if;
  if v_discount > v_base then raise exception 'INVALID_DISCOUNT'; end if;
  v_charges := coalesce((select sum(coalesce((x->>'amount')::numeric,0)) from jsonb_array_elements(coalesce(p_additional_charges,'[]'::jsonb)) x),0);
  if p_scholarship_amount < 0 then raise exception 'INVALID_SCHOLARSHIP'; end if;
  v_agreed := round(v_base-v_discount-p_scholarship_amount+v_charges,2); if v_agreed < 0 then raise exception 'NEGATIVE_AGREEMENT'; end if;
  select currency into v_currency from public.institutes where id=p_institute_id;
  insert into public.student_enrollments(institute_id,student_id,course_id,branch_id,session_id,enquiry_id,enrollment_code,admission_date,start_date,expected_end_date,notes,admitted_by,idempotency_key)
  values(p_institute_id,v_student,p_course_id,p_branch_id,p_session_id,p_enquiry_id,'ENR-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),p_admission_date,p_start_date,p_expected_end_date,nullif(btrim(p_notes),''),v_member,btrim(p_idempotency_key)) returning * into v_enrollment;
  insert into public.student_fee_agreements(institute_id,enrollment_id,currency,base_amount,discount_type,discount_value,discount_amount,scholarship_amount,additional_charges,agreed_amount,agreed_by)
  values(p_institute_id,v_enrollment.id,v_currency,v_base,p_discount_type,coalesce(p_discount_value,0),v_discount,p_scholarship_amount,coalesce(p_additional_charges,'[]'::jsonb),v_agreed,v_member);
  if v_agreed > 0 then
    if p_installments is null then p_installments := jsonb_build_array(jsonb_build_object('amount',v_agreed,'due_date',p_admission_date,'name','Full payment')); end if;
    for v_item in select * from jsonb_array_elements(p_installments) loop
      v_num := v_num+1; if coalesce((v_item->>'amount')::numeric,0) <= 0 or (v_item->>'due_date') is null then raise exception 'INVALID_INSTALLMENT'; end if;
      v_sum := v_sum + round((v_item->>'amount')::numeric,2);
      insert into public.student_fee_installments(institute_id,fee_agreement_id,installment_number,name,amount,due_date,created_by) values(p_institute_id,(select id from public.student_fee_agreements where institute_id=p_institute_id and enrollment_id=v_enrollment.id),v_num,nullif(v_item->>'name',''),round((v_item->>'amount')::numeric,2),(v_item->>'due_date')::date,v_member);
    end loop;
    if round(v_sum,2) <> v_agreed then raise exception 'INSTALLMENTS_DO_NOT_RECONCILE'; end if;
  end if;
  if p_batch_id is not null then insert into public.student_batch_assignments(institute_id,enrollment_id,batch_id,roll_number,start_date,change_reason,assigned_by) values(p_institute_id,v_enrollment.id,p_batch_id,nullif(btrim(p_roll_number),''),v_start,'Initial admission',v_member); end if;
  if p_enquiry_id is not null then update public.student_enquiries set student_id=v_student,status='converted',converted_at=coalesce(converted_at,now()) where institute_id=p_institute_id and id=p_enquiry_id; end if;
  return jsonb_build_object('enrollment',to_jsonb(v_enrollment),'student_id',v_student,'fee_agreement_id',(select id from public.student_fee_agreements where institute_id=p_institute_id and enrollment_id=v_enrollment.id),'replayed',false);
exception when unique_violation then
  if sqlerrm like '%uq_student_enrollments_idempotency%' then select * into v_existing from public.student_enrollments where institute_id=p_institute_id and idempotency_key=btrim(p_idempotency_key); if v_existing.course_id <> p_course_id or v_existing.branch_id <> p_branch_id or v_existing.enquiry_id is distinct from p_enquiry_id or (p_student_id is not null and v_existing.student_id <> p_student_id) then raise exception 'IDEMPOTENCY_KEY_REUSE'; end if; return jsonb_build_object('enrollment',to_jsonb(v_existing),'replayed',true); end if; raise;
end; $$;
revoke all on function public.create_student_admission(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,date,date,date,text,text,text,numeric,numeric,jsonb,jsonb,uuid,text) from public,anon;
grant execute on function public.create_student_admission(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,date,date,date,text,text,text,numeric,numeric,jsonb,jsonb,uuid,text) to authenticated;

grant select on public.student_enrollments, public.student_fee_agreements, public.student_fee_installments, public.student_batch_assignments to service_role;
