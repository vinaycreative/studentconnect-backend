-- BE-10 Academic assignments, audience targets, submissions and evaluation.
-- Writes are limited to authenticated transactional RPCs; student self-service
-- and binary storage are not enabled by this migration.

insert into public.institute_permissions (key,module,description) values
  ('academic.assignments.read','academic','View assignments and submissions within authorized academic scope'),
  ('academic.assignments.manage','academic','Manage assignments, submissions and evaluations within authorized academic scope')
on conflict (key) do nothing;

insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r join public.institute_permissions p on p.key in ('academic.assignments.read','academic.assignments.manage')
where r.system_key in ('administrator','professor') on conflict do nothing;
insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r join public.institute_permissions p on p.key='academic.assignments.read'
where r.system_key in ('receptionist','accountant','counselor') on conflict do nothing;

alter function private.initialize_institute_roles(uuid) rename to initialize_institute_roles_be10_base;
create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  v_result := private.initialize_institute_roles_be10_base(p_institute_id);
  insert into public.institute_role_permissions(institute_id,role_id,permission_id)
  select p_institute_id,r.id,p.id from public.institute_roles r join public.institute_permissions p on
    (r.system_key in ('administrator','professor') and p.key in ('academic.assignments.read','academic.assignments.manage'))
    or (r.system_key in ('receptionist','accountant','counselor') and p.key='academic.assignments.read')
  where r.institute_id=p_institute_id on conflict do nothing;
  return v_result;
end;
$$;
revoke all on function private.initialize_institute_roles(uuid) from public,anon,authenticated;
revoke all on function private.initialize_institute_roles_be10_base(uuid) from public,anon,authenticated;

create table public.academic_assignments (
  id uuid primary key default gen_random_uuid(), institute_id uuid not null, subject_id uuid,
  title text not null, description text, attachments jsonb not null default '[]'::jsonb,
  submission_mode text not null, max_marks numeric(8,2), due_at timestamptz,
  status text not null default 'draft', published_at timestamptz, created_by uuid not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint fk_academic_assignments_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_assignments_subject foreign key(institute_id,subject_id) references public.academic_subjects(institute_id,id) on delete restrict,
  constraint fk_academic_assignments_creator foreign key(institute_id,created_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_academic_assignments_tenant_id unique(institute_id,id),
  constraint chk_academic_assignments_title check(char_length(btrim(title)) between 1 and 200),
  constraint chk_academic_assignments_mode check(submission_mode in ('online','offline','either')),
  constraint chk_academic_assignments_marks check(max_marks is null or max_marks>0),
  constraint chk_academic_assignments_status check(status in ('draft','published','closed','cancelled','archived')),
  constraint chk_academic_assignments_published check(status in ('draft','cancelled') or published_at is not null),
  constraint chk_academic_assignments_attachments check(jsonb_typeof(attachments)='array')
);

create table public.academic_assignment_targets (
  id uuid primary key default gen_random_uuid(), institute_id uuid not null, assignment_id uuid not null,
  batch_id uuid, enrollment_id uuid,
  constraint fk_academic_assignment_targets_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_assignment_targets_assignment foreign key(institute_id,assignment_id) references public.academic_assignments(institute_id,id) on delete restrict,
  constraint fk_academic_assignment_targets_batch foreign key(institute_id,batch_id) references public.academic_batches(institute_id,id) on delete restrict,
  constraint fk_academic_assignment_targets_enrollment foreign key(institute_id,enrollment_id) references public.student_enrollments(institute_id,id) on delete restrict,
  constraint uq_academic_assignment_targets_tenant_id unique(institute_id,id),
  constraint chk_academic_assignment_targets_kind check(num_nonnulls(batch_id,enrollment_id)=1)
);
create unique index uq_academic_assignment_targets_batch on public.academic_assignment_targets(assignment_id,batch_id) where batch_id is not null;
create unique index uq_academic_assignment_targets_enrollment on public.academic_assignment_targets(assignment_id,enrollment_id) where enrollment_id is not null;

create table public.academic_student_assignment_submissions (
  id uuid primary key default gen_random_uuid(), institute_id uuid not null, assignment_id uuid not null,
  enrollment_id uuid not null, batch_assignment_id uuid, submission_text text, attachments jsonb not null default '[]'::jsonb,
  submission_type text not null, status text not null default 'submitted', submitted_at timestamptz not null default now(),
  marks_obtained numeric(8,2), feedback text, evaluated_by uuid, evaluated_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint fk_academic_student_assignment_submissions_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_student_assignment_submissions_assignment foreign key(institute_id,assignment_id) references public.academic_assignments(institute_id,id) on delete restrict,
  constraint fk_academic_student_assignment_submissions_enrollment foreign key(institute_id,enrollment_id) references public.student_enrollments(institute_id,id) on delete restrict,
  constraint fk_academic_student_assignment_submissions_batch_assignment foreign key(institute_id,batch_assignment_id) references public.student_batch_assignments(institute_id,id) on delete restrict,
  constraint fk_academic_student_assignment_submissions_evaluator foreign key(institute_id,evaluated_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_academic_student_assignment_submissions_tenant_id unique(institute_id,id),
  constraint uq_academic_student_assignment_submissions_assignment_enrollment unique(assignment_id,enrollment_id),
  constraint chk_academic_student_assignment_submissions_type check(submission_type in ('online','offline')),
  constraint chk_academic_student_assignment_submissions_status check(status in ('submitted','evaluated','returned')),
  constraint chk_academic_student_assignment_submissions_content check(jsonb_typeof(attachments)='array'),
  constraint chk_academic_student_assignment_submissions_evaluation check((status='submitted' and evaluated_by is null and evaluated_at is null and marks_obtained is null and feedback is null) or (status in ('evaluated','returned') and evaluated_by is not null and evaluated_at is not null)),
  constraint chk_academic_student_assignment_submissions_marks check(marks_obtained is null or marks_obtained>=0)
);

create index idx_academic_assignments_institute_status_due on public.academic_assignments(institute_id,status,due_at);
create index idx_academic_assignments_institute_subject on public.academic_assignments(institute_id,subject_id);
create index idx_academic_assignments_institute_creator on public.academic_assignments(institute_id,created_by);
create index idx_academic_assignments_institute_published on public.academic_assignments(institute_id,published_at);
create index idx_academic_assignment_targets_institute_assignment on public.academic_assignment_targets(institute_id,assignment_id);
create index idx_academic_assignment_targets_institute_batch on public.academic_assignment_targets(institute_id,batch_id) where batch_id is not null;
create index idx_academic_assignment_targets_institute_enrollment on public.academic_assignment_targets(institute_id,enrollment_id) where enrollment_id is not null;
create index idx_academic_student_assignment_submissions_institute_assignment_status on public.academic_student_assignment_submissions(institute_id,assignment_id,status);
create index idx_academic_student_assignment_submissions_institute_enrollment on public.academic_student_assignment_submissions(institute_id,enrollment_id);
create index idx_academic_student_assignment_submissions_institute_batch_assignment on public.academic_student_assignment_submissions(institute_id,batch_assignment_id);
create index idx_academic_student_assignment_submissions_institute_submitted on public.academic_student_assignment_submissions(institute_id,submitted_at);
create index idx_academic_student_assignment_submissions_institute_evaluator on public.academic_student_assignment_submissions(institute_id,evaluated_by);
create trigger trg_academic_assignments_updated_at before update on public.academic_assignments for each row execute function private.set_updated_at();
create trigger trg_academic_student_assignment_submissions_updated_at before update on public.academic_student_assignment_submissions for each row execute function private.set_updated_at();

create or replace function private.can_access_academic_assignment(p_institute_id uuid,p_assignment_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_member uuid; v_professor uuid;
begin
  if p_institute_id not in (select private.user_institute_ids()) then return false; end if;
  if not (private.has_institute_permission(p_institute_id,'academic.assignments.read') or private.has_institute_permission(p_institute_id,'academic.assignments.manage')) then return false; end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  if exists(select 1 from public.academic_assignments a where a.institute_id=p_institute_id and a.id=p_assignment_id and a.status='draft' and a.created_by=v_member and private.has_institute_permission(p_institute_id,'academic.assignments.manage')) then return true; end if;
  select id into v_professor from public.institute_professors where institute_id=p_institute_id and member_id=v_member and status='active';
  if v_professor is not null then
    return exists(select 1 from public.academic_assignments a join public.academic_assignment_targets t on t.institute_id=a.institute_id and t.assignment_id=a.id
      where a.institute_id=p_institute_id and a.id=p_assignment_id and (
        (t.batch_id is not null and exists(select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=t.institute_id and pa.batch_id=t.batch_id and pa.professor_id=v_professor and pa.status='active'
          and pa.start_date<=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date
          and (pa.end_date is null or pa.end_date>=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date)
          and (pa.subject_id is null or a.subject_id is null or pa.subject_id=a.subject_id)))
        or (t.enrollment_id is not null and exists(select 1 from public.student_batch_assignments ba join public.academic_professor_batch_assignments pa on pa.institute_id=ba.institute_id and pa.batch_id=ba.batch_id
          where ba.institute_id=t.institute_id and ba.enrollment_id=t.enrollment_id and ba.start_date<=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date
            and (ba.end_date is null or ba.end_date>=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date) and pa.professor_id=v_professor and pa.status='active'
            and pa.start_date<=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (pa.end_date is null or pa.end_date>=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date)
            and (pa.subject_id is null or a.subject_id is null or pa.subject_id=a.subject_id)))
      ));
  end if;
  if private.actor_has_all_branch_access(p_institute_id) then return true; end if;
  return exists(
    select 1 from public.academic_assignments a join public.academic_assignment_targets t on t.institute_id=a.institute_id and t.assignment_id=a.id
    left join public.academic_batches b on b.institute_id=t.institute_id and b.id=t.batch_id
    left join public.student_enrollments e on e.institute_id=t.institute_id and e.id=t.enrollment_id
    where a.institute_id=p_institute_id and a.id=p_assignment_id and
      ((t.batch_id is not null and private.has_branch_access(p_institute_id,b.branch_id)) or
       (t.enrollment_id is not null and private.has_branch_access(p_institute_id,e.branch_id)) or
       (v_professor is not null and t.batch_id is not null and exists(select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=t.institute_id and pa.batch_id=t.batch_id and pa.professor_id=v_professor and pa.status='active' and pa.start_date<=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (pa.end_date is null or pa.end_date>=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date) and (pa.subject_id is null or a.subject_id is null or pa.subject_id=a.subject_id))))
  );
end; $$;
revoke all on function private.can_access_academic_assignment(uuid,uuid) from public,anon,authenticated;

create or replace function private.assert_academic_assignment_write_scope(p_institute_id uuid,p_assignment_id uuid,p_batch_id uuid default null,p_subject_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_member uuid;v_professor uuid;v_branch uuid;v_date date;
begin
  v_member:=private.current_institute_member_id(p_institute_id);
  select id into v_professor from public.institute_professors where institute_id=p_institute_id and member_id=v_member and status='active';
  v_date:=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date;
  if v_professor is null then
    if p_batch_id is not null then
      select branch_id into v_branch from public.academic_batches where institute_id=p_institute_id and id=p_batch_id;
      if not found or not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
    elsif p_assignment_id is not null and exists(
      select 1 from public.academic_assignment_targets t left join public.academic_batches b on b.institute_id=t.institute_id and b.id=t.batch_id left join public.student_enrollments e on e.institute_id=t.institute_id and e.id=t.enrollment_id
      where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and not ((t.batch_id is not null and private.has_branch_access(p_institute_id,b.branch_id)) or (t.enrollment_id is not null and private.has_branch_access(p_institute_id,e.branch_id)))
    ) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
    return;
  end if;
  if p_batch_id is not null then
    select branch_id into v_branch from public.academic_batches where institute_id=p_institute_id and id=p_batch_id;
    if not found or not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
    if not exists(select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=p_institute_id and pa.professor_id=v_professor and pa.batch_id=p_batch_id and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id)) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501'; end if;
  elsif p_assignment_id is not null and exists(
    select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and not (
      (t.batch_id is not null and exists(select 1 from public.academic_professor_batch_assignments pa join public.academic_batches b on b.institute_id=pa.institute_id and b.id=pa.batch_id where pa.institute_id=t.institute_id and pa.batch_id=t.batch_id and pa.professor_id=v_professor and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id) and private.has_branch_access(p_institute_id,b.branch_id)))
      or (t.enrollment_id is not null and exists(select 1 from public.student_batch_assignments ba join public.academic_professor_batch_assignments pa on pa.institute_id=ba.institute_id and pa.batch_id=ba.batch_id join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id where ba.institute_id=t.institute_id and ba.enrollment_id=t.enrollment_id and ba.start_date<=v_date and (ba.end_date is null or ba.end_date>=v_date) and pa.professor_id=v_professor and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id) and private.has_branch_access(p_institute_id,e.branch_id)))
    )
  ) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501';
  end if;
end; $$;
revoke all on function private.assert_academic_assignment_write_scope(uuid,uuid,uuid,uuid) from public,anon,authenticated;

create or replace function private.assert_academic_assignment_files(p_institute_id uuid,p_attachments jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(coalesce(p_attachments,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_attachments,'[]'::jsonb))>20 then raise exception 'INVALID_ATTACHMENTS' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(coalesce(p_attachments,'[]'::jsonb)) a where jsonb_typeof(a)<>'object' or (select array_agg(k order by k) from jsonb_object_keys(a) k)<>array['file_id','name']::text[] or nullif(btrim(a->>'name'),'') is null or char_length(a->>'name')>200 or not exists(select 1 from public.shared_files f where f.institute_id=p_institute_id and f.id=nullif(a->>'file_id','')::uuid and f.visibility='private' and f.status='available')) then raise exception 'FILE_NOT_AVAILABLE' using errcode='23514'; end if;
end; $$;
revoke all on function private.assert_academic_assignment_files(uuid,jsonb) from public,anon,authenticated;

alter table public.academic_assignments enable row level security;
alter table public.academic_assignment_targets enable row level security;
alter table public.academic_student_assignment_submissions enable row level security;
create policy academic_assignments_select_authorized on public.academic_assignments for select to authenticated using(private.can_access_academic_assignment(institute_id,id));
create policy academic_assignment_targets_select_authorized on public.academic_assignment_targets for select to authenticated using(private.can_access_academic_assignment(institute_id,assignment_id));
create policy academic_assignment_submissions_select_authorized on public.academic_student_assignment_submissions for select to authenticated using(private.can_access_academic_assignment(institute_id,assignment_id));
grant select on public.academic_assignments,public.academic_assignment_targets,public.academic_student_assignment_submissions to authenticated,service_role;
revoke insert,update,delete on public.academic_assignments,public.academic_assignment_targets,public.academic_student_assignment_submissions from authenticated;

-- Authenticated RPC centralizes writes and transactionality. Each operation uses
-- row locks and tenant composite keys, so retries cannot duplicate logical rows.
create or replace function public.manage_academic_assignment(p_institute_id uuid,p_action text,p_assignment_id uuid default null,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.academic_assignments%rowtype; v_member uuid; v_targets jsonb; v_target jsonb; v_batch uuid; v_enrollment uuid; v_branch uuid; v_subject uuid; v_course uuid;
begin
  if p_institute_id not in(select private.user_institute_ids()) or not private.has_institute_permission(p_institute_id,'academic.assignments.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id); perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  v_member:=private.current_institute_member_id(p_institute_id);
  if p_action not in('create','update','targets','publish','close','cancel','archive') then raise exception 'INVALID_ACTION' using errcode='22023'; end if;
  if p_action='create' then
    if exists(select 1 from jsonb_object_keys(p_payload) k where k not in('title','description','attachments','submission_mode','subject_id','max_marks','due_at')) then raise exception 'INVALID_FIELDS' using errcode='22023'; end if;
    if nullif(btrim(p_payload->>'title'),'') is null or p_payload->>'submission_mode' not in('online','offline','either') then raise exception 'INVALID_ASSIGNMENT' using errcode='23514'; end if;
    v_subject:=nullif(p_payload->>'subject_id','')::uuid;
    perform private.assert_academic_assignment_files(p_institute_id,coalesce(p_payload->'attachments','[]'::jsonb));
    insert into public.academic_assignments(institute_id,subject_id,title,description,attachments,submission_mode,max_marks,due_at,created_by)
    values(p_institute_id,v_subject,btrim(p_payload->>'title'),nullif(btrim(p_payload->>'description'),''),coalesce(p_payload->'attachments','[]'::jsonb),p_payload->>'submission_mode',nullif(p_payload->>'max_marks','')::numeric,nullif(p_payload->>'due_at','')::timestamptz,v_member) returning * into v_row;
  else
    select * into v_row from public.academic_assignments where institute_id=p_institute_id and id=p_assignment_id for update;
    if not found then raise exception 'ACADEMIC_ASSIGNMENT_NOT_FOUND' using errcode='P0002'; end if;
    if p_action='update' then
      if v_row.status<>'draft' then raise exception 'ASSIGNMENT_MUST_BE_DRAFT' using errcode='23514'; end if;
      if p_payload='{}'::jsonb or exists(select 1 from jsonb_object_keys(p_payload) k where k not in('title','description','attachments','submission_mode','subject_id','max_marks','due_at')) then raise exception 'INVALID_FIELDS' using errcode='22023'; end if;
      perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_row.subject_id);
      v_subject:=case when p_payload?'subject_id' then nullif(p_payload->>'subject_id','')::uuid else v_row.subject_id end;
      if v_subject is not null and exists(
        select 1 from public.academic_assignment_targets t left join public.academic_batches b on b.institute_id=t.institute_id and b.id=t.batch_id left join public.student_enrollments e on e.institute_id=t.institute_id and e.id=t.enrollment_id
        where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and not exists(select 1 from public.academic_course_subjects cs where cs.institute_id=p_institute_id and cs.course_id=coalesce(b.course_id,e.course_id) and cs.subject_id=v_subject)
      ) then raise exception 'SUBJECT_TARGET_MISMATCH' using errcode='23514'; end if;
      perform private.assert_academic_assignment_files(p_institute_id,coalesce(p_payload->'attachments',v_row.attachments));
      update public.academic_assignments set title=coalesce(nullif(btrim(p_payload->>'title'),''),title),description=case when p_payload?'description' then nullif(btrim(p_payload->>'description'),'') else description end,
        attachments=coalesce(p_payload->'attachments',attachments),submission_mode=coalesce(p_payload->>'submission_mode',submission_mode),subject_id=case when p_payload?'subject_id' then nullif(p_payload->>'subject_id','')::uuid else subject_id end,
        max_marks=case when p_payload?'max_marks' then nullif(p_payload->>'max_marks','')::numeric else max_marks end,due_at=case when p_payload?'due_at' then nullif(p_payload->>'due_at','')::timestamptz else due_at end
      where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    elsif p_action='targets' then
      if jsonb_typeof(p_payload->'targets')<>'array' then raise exception 'INVALID_TARGETS' using errcode='22023'; end if;
      if v_row.status not in('draft','published') then raise exception 'ASSIGNMENT_TARGETS_LOCKED' using errcode='23514'; end if;
      if v_row.status='draft' then delete from public.academic_assignment_targets where institute_id=p_institute_id and assignment_id=p_assignment_id; end if;
      for v_target in select value from jsonb_array_elements(p_payload->'targets') loop
        v_batch:=nullif(v_target->>'batch_id','')::uuid; v_enrollment:=nullif(v_target->>'enrollment_id','')::uuid;
        if num_nonnulls(v_batch,v_enrollment)<>1 then raise exception 'INVALID_TARGET' using errcode='22023'; end if;
        if v_batch is not null then
          if v_row.status='published' then raise exception 'PUBLISHED_BATCH_TARGETS_LOCKED' using errcode='23514'; end if;
          select b.branch_id,b.course_id into v_branch,v_subject from public.academic_batches b where b.institute_id=p_institute_id and b.id=v_batch and b.status in('upcoming','active');
          if not found then raise exception 'BATCH_NOT_FOUND' using errcode='P0002'; end if;
          if not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
          perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,v_batch,v_row.subject_id);
          if v_row.subject_id is not null and not exists(select 1 from public.academic_course_subjects cs where cs.institute_id=p_institute_id and cs.course_id=v_subject and cs.subject_id=v_row.subject_id) then raise exception 'SUBJECT_TARGET_MISMATCH' using errcode='23514'; end if;
        else
          select e.branch_id,e.course_id into v_branch,v_course from public.student_enrollments e where e.institute_id=p_institute_id and e.id=v_enrollment;
          if not found then raise exception 'ENROLLMENT_NOT_FOUND' using errcode='P0002'; end if;
          if not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
          if not exists(select 1 from public.student_enrollments e where e.institute_id=p_institute_id and e.id=v_enrollment and e.status in('active','on_hold')) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode='23514'; end if;
          if v_row.subject_id is not null and not exists(select 1 from public.academic_course_subjects cs where cs.institute_id=p_institute_id and cs.course_id=v_course and cs.subject_id=v_row.subject_id) then raise exception 'SUBJECT_TARGET_MISMATCH' using errcode='23514'; end if;
          if exists(select 1 from public.institute_professors p where p.institute_id=p_institute_id and p.member_id=v_member and p.status='active') and not exists(
            select 1 from public.student_batch_assignments ba join public.academic_professor_batch_assignments pa on pa.institute_id=ba.institute_id and pa.batch_id=ba.batch_id
            where ba.institute_id=p_institute_id and ba.enrollment_id=v_enrollment and ba.start_date<=((now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date) and (ba.end_date is null or ba.end_date>=((now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date))
              and pa.professor_id=(select p.id from public.institute_professors p where p.institute_id=p_institute_id and p.member_id=v_member and p.status='active') and pa.status='active' and pa.start_date<=((now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date) and (pa.end_date is null or pa.end_date>=((now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date)) and (pa.subject_id is null or v_row.subject_id is null or pa.subject_id=v_row.subject_id)
          ) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501'; end if;
          if v_row.status='published' and exists(select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and t.enrollment_id=v_enrollment) then continue; end if;
        end if;
        insert into public.academic_assignment_targets(institute_id,assignment_id,batch_id,enrollment_id) values(p_institute_id,p_assignment_id,v_batch,v_enrollment) on conflict do nothing;
      end loop;
    elsif p_action='publish' then
      if v_row.status<>'draft' then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      if not exists(select 1 from public.academic_assignment_targets where institute_id=p_institute_id and assignment_id=p_assignment_id) then raise exception 'ASSIGNMENT_TARGET_REQUIRED' using errcode='23514'; end if;
      perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_row.subject_id);
      if exists(select 1 from public.academic_assignment_targets t left join public.academic_batches b on b.institute_id=t.institute_id and b.id=t.batch_id left join public.institute_branches br on br.institute_id=b.institute_id and br.id=b.branch_id left join public.student_enrollments e on e.institute_id=t.institute_id and e.id=t.enrollment_id where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and ((t.batch_id is not null and (b.status not in('upcoming','active') or br.status<>'active')) or (t.enrollment_id is not null and e.status not in('active','on_hold')))) then raise exception 'ASSIGNMENT_TARGET_NOT_ELIGIBLE' using errcode='23514'; end if;
      update public.academic_assignments set status='published',published_at=now() where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    elsif p_action='close' then
      if v_row.status<>'published' then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_row.subject_id);
      update public.academic_assignments set status='closed' where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    elsif p_action='cancel' then
      if v_row.status<>'published' then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_row.subject_id);
      update public.academic_assignments set status='cancelled' where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    elsif p_action='archive' then
      if v_row.status not in('closed','cancelled') then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_row.subject_id);
      update public.academic_assignments set status='archived' where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    end if;
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) into v_targets from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=v_row.id;
  return jsonb_build_object('assignment',to_jsonb(v_row),'targets',v_targets);
end; $$;
revoke all on function public.manage_academic_assignment(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.manage_academic_assignment(uuid,text,uuid,jsonb) to authenticated;

create or replace function public.manage_academic_assignment_submission(p_institute_id uuid,p_action text,p_assignment_id uuid,p_enrollment_id uuid default null,p_submission_id uuid default null,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_assignment public.academic_assignments%rowtype; v_row public.academic_student_assignment_submissions%rowtype; v_member uuid; v_batch_assignment uuid; v_type text; v_marks numeric;
begin
  if p_institute_id not in(select private.user_institute_ids()) or not private.has_institute_permission(p_institute_id,'academic.assignments.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id); perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  v_member:=private.current_institute_member_id(p_institute_id);
  select * into v_assignment from public.academic_assignments where institute_id=p_institute_id and id=p_assignment_id for update;
  if not found then raise exception 'ACADEMIC_ASSIGNMENT_NOT_FOUND' using errcode='P0002'; end if;
  if p_action='submit' then
    if v_assignment.status<>'published' then raise exception 'ASSIGNMENT_NOT_OPEN' using errcode='23514'; end if;
    perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_assignment.subject_id);
    if v_assignment.due_at is not null and now()>v_assignment.due_at then null; end if; -- late work remains accepted until explicit close.
    if not exists(select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and
      (t.enrollment_id=p_enrollment_id or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=t.institute_id and ba.batch_id=t.batch_id and ba.enrollment_id=p_enrollment_id and ba.start_date<=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (ba.end_date is null or ba.end_date>=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date))))) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode='42501'; end if;
    select id into v_batch_assignment from public.student_batch_assignments where institute_id=p_institute_id and enrollment_id=p_enrollment_id and start_date<=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (end_date is null or end_date>=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date) order by start_date desc limit 1;
    v_type:=p_payload->>'submission_type';
    if v_type not in('online','offline') or (v_assignment.submission_mode='online' and v_type<>'online') or (v_assignment.submission_mode='offline' and v_type<>'offline') then raise exception 'SUBMISSION_MODE_MISMATCH' using errcode='23514'; end if;
    if v_type='online' and nullif(btrim(p_payload->>'submission_text'),'') is null and coalesce(p_payload->'attachments','[]'::jsonb)='[]'::jsonb then raise exception 'SUBMISSION_CONTENT_REQUIRED' using errcode='23514'; end if;
    perform private.assert_academic_assignment_files(p_institute_id,coalesce(p_payload->'attachments','[]'::jsonb));
    insert into public.academic_student_assignment_submissions(institute_id,assignment_id,enrollment_id,batch_assignment_id,submission_text,attachments,submission_type)
    values(p_institute_id,p_assignment_id,p_enrollment_id,v_batch_assignment,nullif(btrim(p_payload->>'submission_text'),''),coalesce(p_payload->'attachments','[]'::jsonb),v_type)
    on conflict(assignment_id,enrollment_id) do update set submission_text=excluded.submission_text,attachments=excluded.attachments,submission_type=excluded.submission_type,batch_assignment_id=excluded.batch_assignment_id,submitted_at=now(),status='submitted',marks_obtained=null,feedback=null,evaluated_by=null,evaluated_at=null
    where public.academic_student_assignment_submissions.status='returned'
    returning * into v_row;
    if not found then raise exception 'SUBMISSION_ALREADY_EXISTS' using errcode='23505'; end if;
  elsif p_action='offline' then
    if v_assignment.status<>'published' or v_assignment.submission_mode='online' then raise exception 'SUBMISSION_MODE_MISMATCH' using errcode='23514'; end if;
    perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_assignment.subject_id);
    if not exists(select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and (t.enrollment_id=p_enrollment_id or exists(select 1 from public.student_batch_assignments ba where ba.institute_id=t.institute_id and ba.batch_id=t.batch_id and ba.enrollment_id=p_enrollment_id and ba.start_date<=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (ba.end_date is null or ba.end_date>=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date)))) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode='42501'; end if;
    if nullif(p_payload->>'batch_assignment_id','') is not null and not exists(select 1 from public.student_batch_assignments ba where ba.institute_id=p_institute_id and ba.id=(p_payload->>'batch_assignment_id')::uuid and ba.enrollment_id=p_enrollment_id and ba.batch_id in(select t.batch_id from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and t.batch_id is not null) and ba.start_date<=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (ba.end_date is null or ba.end_date>=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date)) then raise exception 'BATCH_ASSIGNMENT_MISMATCH' using errcode='23514'; end if;
    insert into public.academic_student_assignment_submissions(institute_id,assignment_id,enrollment_id,batch_assignment_id,submission_text,submission_type)
    values(p_institute_id,p_assignment_id,p_enrollment_id,nullif(p_payload->>'batch_assignment_id','')::uuid,nullif(btrim(p_payload->>'submission_text'),''),'offline')
    on conflict(assignment_id,enrollment_id) do update set submission_text=excluded.submission_text,submitted_at=now(),status='submitted',marks_obtained=null,feedback=null,evaluated_by=null,evaluated_at=null
    where public.academic_student_assignment_submissions.status='returned' returning * into v_row;
    if not found then raise exception 'SUBMISSION_ALREADY_EXISTS' using errcode='23505'; end if;
  elsif p_action='evaluate' then
    select * into v_row from public.academic_student_assignment_submissions where institute_id=p_institute_id and id=p_submission_id and assignment_id=p_assignment_id for update;
    if not found then raise exception 'SUBMISSION_NOT_FOUND' using errcode='P0002'; end if;
    perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_assignment.subject_id);
    if v_row.batch_assignment_id is not null then perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,(select batch_id from public.student_batch_assignments where institute_id=p_institute_id and id=v_row.batch_assignment_id),v_assignment.subject_id); end if;
    v_marks:=nullif(p_payload->>'marks_obtained','')::numeric;
    if v_marks is not null and (v_assignment.max_marks is null or v_marks<0 or v_marks>v_assignment.max_marks) then raise exception 'INVALID_MARKS' using errcode='23514'; end if;
    if v_assignment.max_marks is null and v_marks is not null then raise exception 'UNGRADED_ASSIGNMENT' using errcode='23514'; end if;
    update public.academic_student_assignment_submissions set marks_obtained=v_marks,feedback=nullif(btrim(p_payload->>'feedback'),''),status=case when coalesce((p_payload->>'return_to_student')::boolean,false) then 'returned' else 'evaluated' end,evaluated_by=v_member,evaluated_at=now()
    where institute_id=p_institute_id and id=p_submission_id returning * into v_row;
  else raise exception 'INVALID_ACTION' using errcode='22023'; end if;
  return jsonb_build_object('submission',to_jsonb(v_row),'late',v_assignment.due_at is not null and v_row.submitted_at>v_assignment.due_at);
end; $$;
revoke all on function public.manage_academic_assignment_submission(uuid,text,uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.manage_academic_assignment_submission(uuid,text,uuid,uuid,uuid,jsonb) to authenticated;
