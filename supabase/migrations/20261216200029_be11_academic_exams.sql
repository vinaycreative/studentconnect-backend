-- BE-11 examination management, scheduling, and historical roster snapshots.

insert into public.institute_permissions(key,module,description) values
  ('academic.exams.read','academic','View examinations and scheduled papers within authorized academic scope'),
  ('academic.exams.manage','academic','Manage examinations, participating batches, papers, and lifecycle within authorized academic scope')
on conflict(key) do nothing;

insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id
from public.institute_roles r
join public.institute_permissions p on p.key in ('academic.exams.read','academic.exams.manage')
where r.system_key in ('administrator','professor')
on conflict(role_id,permission_id) do nothing;

insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id
from public.institute_roles r
join public.institute_permissions p on p.key='academic.exams.read'
where r.system_key in ('receptionist','accountant','counselor')
on conflict(role_id,permission_id) do nothing;

create table public.academic_exams (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  name text not null,
  description text,
  exam_type text not null,
  start_date date not null,
  end_date date not null,
  status text not null default 'draft',
  results_published_at timestamptz,
  results_published_by uuid,
  created_by uuid not null,
  scheduled_at timestamptz,
  scheduled_by uuid,
  started_at timestamptz,
  started_by uuid,
  completed_at timestamptz,
  completed_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_academic_exams_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_exams_created_by foreign key(institute_id,created_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_academic_exams_scheduled_by foreign key(institute_id,scheduled_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_academic_exams_started_by foreign key(institute_id,started_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_academic_exams_completed_by foreign key(institute_id,completed_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_academic_exams_cancelled_by foreign key(institute_id,cancelled_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_academic_exams_results_published_by foreign key(institute_id,results_published_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_academic_exams_institute_id_id unique(institute_id,id),
  constraint chk_academic_exams_name_nonempty check(btrim(name)<>'' and name=btrim(name)),
  constraint chk_academic_exams_type check(exam_type in ('unit_test','monthly_test','mock_test','midterm','final','other')),
  constraint chk_academic_exams_dates check(end_date>=start_date),
  constraint chk_academic_exams_status check(status in ('draft','scheduled','in_progress','completed','cancelled')),
  constraint chk_academic_exams_scheduled_pair check((scheduled_at is null)=(scheduled_by is null)),
  constraint chk_academic_exams_started_pair check((started_at is null)=(started_by is null)),
  constraint chk_academic_exams_completed_pair check((completed_at is null)=(completed_by is null)),
  constraint chk_academic_exams_cancelled_pair check((cancelled_at is null)=(cancelled_by is null)),
  constraint chk_academic_exams_published_pair check((results_published_at is null)=(results_published_by is null)),
  constraint chk_academic_exams_lifecycle_fields check(
    (status='draft' and scheduled_at is null and started_at is null and completed_at is null and cancelled_at is null)
    or (status='scheduled' and scheduled_at is not null and started_at is null and completed_at is null and cancelled_at is null)
    or (status='in_progress' and scheduled_at is not null and started_at is not null and completed_at is null and cancelled_at is null)
    or (status='completed' and scheduled_at is not null and started_at is not null and completed_at is not null and cancelled_at is null)
    or (status='cancelled' and cancelled_at is not null and completed_at is null)
  ),
  constraint chk_academic_exams_publication_status check(results_published_at is null or status='completed'),
  constraint chk_academic_exams_cancellation_reason check(cancellation_reason is null or nullif(btrim(cancellation_reason),'') is not null)
);

create table public.academic_exam_subjects (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  exam_id uuid not null,
  subject_id uuid,
  title text not null,
  max_marks numeric(8,2) not null,
  passing_marks numeric(8,2),
  starts_at timestamptz,
  ends_at timestamptz,
  instructions text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_academic_exam_subjects_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_exam_subjects_exam foreign key(institute_id,exam_id) references public.academic_exams(institute_id,id) on delete restrict,
  constraint fk_academic_exam_subjects_subject foreign key(institute_id,subject_id) references public.academic_subjects(institute_id,id) on delete restrict,
  constraint uq_academic_exam_subjects_institute_id_id unique(institute_id,id),
  constraint chk_academic_exam_subjects_title check(btrim(title)<>'' and title=btrim(title)),
  constraint chk_academic_exam_subjects_marks check(max_marks>0 and (passing_marks is null or (passing_marks>=0 and passing_marks<=max_marks))),
  constraint chk_academic_exam_subjects_schedule_pair check((starts_at is null)=(ends_at is null)),
  constraint chk_academic_exam_subjects_time_range check(starts_at is null or ends_at>starts_at),
  constraint chk_academic_exam_subjects_sort_order check(sort_order>=0)
);

create table public.academic_exam_batches (
  institute_id uuid not null,
  exam_id uuid not null,
  batch_id uuid not null,
  constraint pk_academic_exam_batches primary key(exam_id,batch_id),
  constraint uq_academic_exam_batches_institute_exam_batch unique(institute_id,exam_id,batch_id),
  constraint fk_academic_exam_batches_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_exam_batches_exam foreign key(institute_id,exam_id) references public.academic_exams(institute_id,id) on delete restrict,
  constraint fk_academic_exam_batches_batch foreign key(institute_id,batch_id) references public.academic_batches(institute_id,id) on delete restrict
);

create table public.academic_student_exam_results (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  exam_subject_id uuid not null,
  enrollment_id uuid not null,
  batch_assignment_id uuid not null,
  marks_obtained numeric(8,2),
  attendance_status text not null default 'pending',
  remarks text,
  entered_by uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_academic_student_exam_results_institute foreign key(institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_student_exam_results_exam_subject foreign key(institute_id,exam_subject_id) references public.academic_exam_subjects(institute_id,id) on delete restrict,
  constraint fk_academic_student_exam_results_enrollment foreign key(institute_id,enrollment_id) references public.student_enrollments(institute_id,id) on delete restrict,
  constraint fk_academic_student_exam_results_batch_assignment foreign key(institute_id,batch_assignment_id) references public.student_batch_assignments(institute_id,id) on delete restrict,
  constraint fk_academic_student_exam_results_entered_by foreign key(institute_id,entered_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_academic_student_exam_results_reviewed_by foreign key(institute_id,reviewed_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_academic_student_exam_results_institute_id_id unique(institute_id,id),
  constraint uq_academic_student_exam_results_subject_enrollment unique(exam_subject_id,enrollment_id),
  constraint chk_academic_student_exam_results_status check(attendance_status in ('pending','present','absent','excused')),
  constraint chk_academic_student_exam_results_marks check(marks_obtained is null or marks_obtained>=0),
  constraint chk_academic_student_exam_results_pending_marks check(attendance_status='present' or marks_obtained is null),
  constraint chk_academic_student_exam_results_review_pair check((reviewed_by is null)=(reviewed_at is null))
);

create index idx_academic_exams_institute_status_date on public.academic_exams(institute_id,status,start_date,id);
create index idx_academic_exams_institute_type_date on public.academic_exams(institute_id,exam_type,start_date,id);
create index idx_academic_exam_subjects_exam_order on public.academic_exam_subjects(institute_id,exam_id,sort_order,id);
create index idx_academic_exam_subjects_subject on public.academic_exam_subjects(institute_id,subject_id);
create index idx_academic_exam_subjects_starts_at on public.academic_exam_subjects(institute_id,starts_at);
create index idx_academic_exam_batches_institute_exam on public.academic_exam_batches(institute_id,exam_id);
create index idx_academic_exam_batches_institute_batch on public.academic_exam_batches(institute_id,batch_id);
create index idx_academic_student_exam_results_subject on public.academic_student_exam_results(institute_id,exam_subject_id);
create index idx_academic_student_exam_results_enrollment on public.academic_student_exam_results(institute_id,enrollment_id);
create index idx_academic_student_exam_results_batch_assignment on public.academic_student_exam_results(institute_id,batch_assignment_id);
create index idx_academic_student_exam_results_status on public.academic_student_exam_results(institute_id,exam_subject_id,attendance_status);
create index idx_academic_student_exam_results_reviewed on public.academic_student_exam_results(institute_id,reviewed_at);

create trigger trg_academic_exams_updated_at before update on public.academic_exams for each row execute function private.set_updated_at();
create trigger trg_academic_exam_subjects_updated_at before update on public.academic_exam_subjects for each row execute function private.set_updated_at();
create trigger trg_academic_student_exam_results_updated_at before update on public.academic_student_exam_results for each row execute function private.set_updated_at();

create or replace function private.validate_academic_student_exam_result()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_max numeric;
begin
  if not exists(select 1 from public.student_batch_assignments a where a.institute_id=new.institute_id and a.id=new.batch_assignment_id and a.enrollment_id=new.enrollment_id) then
    raise exception 'BATCH_ASSIGNMENT_MISMATCH' using errcode='23514';
  end if;
  select s.max_marks into v_max from public.academic_exam_subjects s where s.institute_id=new.institute_id and s.id=new.exam_subject_id;
  if not found then raise exception 'EXAM_PAPER_NOT_FOUND' using errcode='P0002'; end if;
  if new.marks_obtained is not null and new.marks_obtained>v_max then raise exception 'INVALID_MARKS' using errcode='23514'; end if;
  return new;
end $$;
revoke all on function private.validate_academic_student_exam_result() from public,anon,authenticated;
create trigger trg_academic_student_exam_results_validate before insert or update of exam_subject_id,enrollment_id,batch_assignment_id,marks_obtained on public.academic_student_exam_results for each row execute function private.validate_academic_student_exam_result();

create or replace function private.can_access_academic_exam(p_institute_id uuid,p_exam_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_member uuid; v_professor uuid;
begin
  if not (private.has_institute_permission(p_institute_id,'academic.exams.read') or private.has_institute_permission(p_institute_id,'academic.exams.manage')) then return false; end if;
  select * into v_exam from public.academic_exams e where e.institute_id=p_institute_id and e.id=p_exam_id;
  if not found then return false; end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  if exists(select 1 from public.academic_exam_batches eb join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id and not (private.actor_has_all_branch_access(p_institute_id) or private.has_branch_access(p_institute_id,b.branch_id))) then return false; end if;
  select p.id into v_professor from public.institute_professors p where p.institute_id=p_institute_id and p.member_id=v_member and p.status='active';
  if v_professor is not null and not private.is_institute_owner(p_institute_id) and not exists(
    select 1 from public.institute_member_roles mr join public.institute_roles r on r.institute_id=mr.institute_id and r.id=mr.role_id
    where mr.institute_id=p_institute_id and mr.member_id=v_member and r.system_key='administrator'
  ) then
    if not exists(select 1 from public.academic_exam_batches eb where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id) then return v_exam.created_by=v_member; end if;
    if exists(
      select 1 from public.academic_exam_batches eb join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id
      where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id and not exists(
        select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=eb.institute_id and pa.batch_id=eb.batch_id and pa.professor_id=v_professor and pa.status='active'
          and pa.start_date<=v_exam.end_date and (pa.end_date is null or pa.end_date>=v_exam.start_date)
      )
    ) then return false; end if;
  end if;
  return true;
end $$;

create or replace function private.can_manage_academic_exam(p_institute_id uuid,p_exam_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.has_institute_permission(p_institute_id,'academic.exams.manage') and private.can_access_academic_exam(p_institute_id,p_exam_id)
$$;

revoke all on function private.can_access_academic_exam(uuid,uuid) from public,anon,authenticated;
revoke all on function private.can_manage_academic_exam(uuid,uuid) from public,anon,authenticated;
grant execute on function private.can_access_academic_exam(uuid,uuid) to authenticated;
grant execute on function private.can_manage_academic_exam(uuid,uuid) to authenticated;

alter table public.academic_exams enable row level security;
alter table public.academic_exam_subjects enable row level security;
alter table public.academic_exam_batches enable row level security;
alter table public.academic_student_exam_results enable row level security;
create policy academic_exams_select_authorized on public.academic_exams for select to authenticated using(private.can_access_academic_exam(institute_id,id));
create policy academic_exam_subjects_select_authorized on public.academic_exam_subjects for select to authenticated using(private.can_access_academic_exam(institute_id,exam_id));
create policy academic_exam_batches_select_authorized on public.academic_exam_batches for select to authenticated using(private.can_access_academic_exam(institute_id,exam_id));
create policy academic_student_exam_results_select_authorized on public.academic_student_exam_results for select to authenticated using(exists(select 1 from public.academic_exam_subjects s where s.institute_id=academic_student_exam_results.institute_id and s.id=academic_student_exam_results.exam_subject_id and private.can_access_academic_exam(s.institute_id,s.exam_id)));
revoke all on public.academic_exams,public.academic_exam_subjects,public.academic_exam_batches,public.academic_student_exam_results from anon,authenticated;
grant select on public.academic_exams,public.academic_exam_subjects,public.academic_exam_batches,public.academic_student_exam_results to authenticated;

create or replace function public.manage_academic_exam(p_institute_id uuid,p_action text,p_exam_id uuid default null,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_member uuid; v_exam public.academic_exams%rowtype; v_subject jsonb; v_batch uuid; v_count integer; v_total integer; v_timezone text;
  v_name text; v_description text; v_type text; v_start date; v_end date; v_status text;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  v_member:=private.current_institute_member_id(p_institute_id);
  select i.timezone into v_timezone from public.institutes i where i.id=p_institute_id;
  if v_timezone is null then raise exception 'INSTITUTE_NOT_FOUND' using errcode='P0002'; end if;
  if p_action='create' then
    if exists(select 1 from jsonb_object_keys(p_payload) as keys(key) where key not in ('name','description','exam_type','start_date','end_date')) then raise exception 'EXAM_FIELDS_INVALID' using errcode='22023'; end if;
    v_name:=nullif(btrim(p_payload->>'name'),''); v_type:=p_payload->>'exam_type';
    if v_name is null or char_length(v_name)>200 then raise exception 'EXAM_NAME_INVALID' using errcode='22023'; end if;
    if v_type is null or v_type not in ('unit_test','monthly_test','mock_test','midterm','final','other') then raise exception 'EXAM_TYPE_INVALID' using errcode='22023'; end if;
    if p_payload->>'start_date' is null or p_payload->>'end_date' is null then raise exception 'EXAM_DATE_RANGE_INVALID' using errcode='22023'; end if;
    v_start:=(p_payload->>'start_date')::date; v_end:=(p_payload->>'end_date')::date;
    if v_end<v_start then raise exception 'EXAM_DATE_RANGE_INVALID' using errcode='22023'; end if;
    insert into public.academic_exams(institute_id,name,description,exam_type,start_date,end_date,created_by)
    values(p_institute_id,v_name,nullif(btrim(p_payload->>'description'),''),v_type,v_start,v_end,v_member) returning * into v_exam;
    return jsonb_build_object('exam_id',v_exam.id,'status',v_exam.status);
  end if;

  select * into v_exam from public.academic_exams e where e.institute_id=p_institute_id and e.id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if not private.can_manage_academic_exam(p_institute_id,p_exam_id) then raise exception 'EXAM_SCOPE_DENIED' using errcode='42501'; end if;

  if p_action='update' then
    if v_exam.status<>'draft' then raise exception 'EXAM_IMMUTABLE' using errcode='55000'; end if;
    if p_payload='{}'::jsonb or exists(select 1 from jsonb_object_keys(p_payload) as keys(key) where key not in ('name','description','exam_type','start_date','end_date')) then raise exception 'EXAM_FIELDS_INVALID' using errcode='22023'; end if;
    v_name:=coalesce(nullif(btrim(p_payload->>'name'),''),v_exam.name); v_type:=coalesce(p_payload->>'exam_type',v_exam.exam_type);
    v_start:=coalesce((p_payload->>'start_date')::date,v_exam.start_date); v_end:=coalesce((p_payload->>'end_date')::date,v_exam.end_date);
    if char_length(v_name)>200 then raise exception 'EXAM_NAME_INVALID' using errcode='22023'; end if;
    if v_type not in ('unit_test','monthly_test','mock_test','midterm','final','other') then raise exception 'EXAM_TYPE_INVALID' using errcode='22023'; end if;
    if v_end<v_start then raise exception 'EXAM_DATE_RANGE_INVALID' using errcode='22023'; end if;
    update public.academic_exams set name=v_name,description=case when p_payload ? 'description' then nullif(btrim(p_payload->>'description'),'') else description end,exam_type=v_type,start_date=v_start,end_date=v_end where institute_id=p_institute_id and id=p_exam_id;
    return jsonb_build_object('exam_id',p_exam_id,'status','draft');
  elsif p_action='batches' then
    if v_exam.status<>'draft' then raise exception 'EXAM_IMMUTABLE' using errcode='55000'; end if;
    if exists(select 1 from jsonb_object_keys(p_payload) as keys(key) where key<>'batches') then raise exception 'EXAM_BATCHES_INVALID' using errcode='22023'; end if;
    if coalesce(jsonb_typeof(p_payload->'batches'),'null')<>'array' then raise exception 'EXAM_BATCHES_INVALID' using errcode='22023'; end if;
    if exists(select 1 from jsonb_array_elements_text(p_payload->'batches') b(value) where value !~* '^[0-9a-f-]{36}$') then raise exception 'EXAM_BATCHES_INVALID' using errcode='22023'; end if;
    select count(*),count(distinct value::uuid) into v_total,v_count from jsonb_array_elements_text(p_payload->'batches') b(value);
    if v_count<>v_total then raise exception 'DUPLICATE_EXAM_BATCH' using errcode='23505'; end if;
    delete from public.academic_exam_batches where institute_id=p_institute_id and exam_id=p_exam_id;
    for v_batch in select value::uuid from jsonb_array_elements_text(p_payload->'batches') b(value) loop
      if not exists(
        select 1 from public.academic_batches b join public.academic_courses c on c.institute_id=b.institute_id and c.id=b.course_id
        where b.institute_id=p_institute_id and b.id=v_batch and b.status in ('upcoming','active') and c.status='active'
          and (c.branch_availability_type='all' or exists(select 1 from public.academic_course_branches cb where cb.institute_id=b.institute_id and cb.course_id=b.course_id and cb.branch_id=b.branch_id))
      ) then raise exception 'EXAM_BATCH_INVALID' using errcode='23514'; end if;
      if not (private.actor_has_all_branch_access(p_institute_id) or private.has_branch_access(p_institute_id,(select b.branch_id from public.academic_batches b where b.institute_id=p_institute_id and b.id=v_batch))) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
      if not private.is_institute_owner(p_institute_id) and not exists(select 1 from public.institute_member_roles mr join public.institute_roles r on r.institute_id=mr.institute_id and r.id=mr.role_id where mr.institute_id=p_institute_id and mr.member_id=v_member and r.system_key='administrator') and exists(select 1 from public.institute_professors p where p.institute_id=p_institute_id and p.member_id=v_member and p.status='active') and not exists(
        select 1 from public.academic_professor_batch_assignments pa join public.institute_professors p on p.institute_id=pa.institute_id and p.id=pa.professor_id
        where pa.institute_id=p_institute_id and pa.batch_id=v_batch and p.member_id=v_member and pa.status='active' and pa.start_date<=v_exam.end_date and (pa.end_date is null or pa.end_date>=v_exam.start_date)
      ) then raise exception 'PROFESSOR_BATCH_SCOPE_DENIED' using errcode='42501'; end if;
      insert into public.academic_exam_batches(institute_id,exam_id,batch_id) values(p_institute_id,p_exam_id,v_batch);
    end loop;
    return jsonb_build_object('exam_id',p_exam_id,'batch_count',v_count);
  elsif p_action='papers' then
    if v_exam.status<>'draft' then raise exception 'EXAM_IMMUTABLE' using errcode='55000'; end if;
    if exists(select 1 from jsonb_object_keys(p_payload) as keys(key) where key<>'papers') then raise exception 'EXAM_PAPERS_INVALID' using errcode='22023'; end if;
    if coalesce(jsonb_typeof(p_payload->'papers'),'null')<>'array' then raise exception 'EXAM_PAPERS_INVALID' using errcode='22023'; end if;
    if jsonb_array_length(p_payload->'papers')>100 then raise exception 'EXAM_PAPERS_INVALID' using errcode='22023'; end if;
    delete from public.academic_exam_subjects where institute_id=p_institute_id and exam_id=p_exam_id;
    for v_subject in select value from jsonb_array_elements(p_payload->'papers') loop
      if nullif(btrim(v_subject->>'title'),'') is null or char_length(v_subject->>'title')>200 then raise exception 'EXAM_PAPER_TITLE_INVALID' using errcode='22023'; end if;
      if coalesce((v_subject->>'max_marks')::numeric,0)<=0 or coalesce((v_subject->>'max_marks')::numeric,0)>999999.99 then raise exception 'EXAM_MARKS_INVALID' using errcode='22023'; end if;
      if v_subject ? 'passing_marks' and v_subject->>'passing_marks' is not null and ((v_subject->>'passing_marks')::numeric<0 or (v_subject->>'passing_marks')::numeric>(v_subject->>'max_marks')::numeric) then raise exception 'EXAM_MARKS_INVALID' using errcode='22023'; end if;
      if (v_subject->>'starts_at' is null)<>(v_subject->>'ends_at' is null) then raise exception 'EXAM_PAPER_TIME_REQUIRED' using errcode='22023'; end if;
      if v_subject->>'starts_at' is not null then
        if (v_subject->>'ends_at')::timestamptz <= (v_subject->>'starts_at')::timestamptz then raise exception 'EXAM_PAPER_TIME_INVALID' using errcode='22023'; end if;
        if ((v_subject->>'starts_at')::timestamptz at time zone v_timezone)::date not between v_exam.start_date and v_exam.end_date or ((v_subject->>'ends_at')::timestamptz at time zone v_timezone)::date not between v_exam.start_date and v_exam.end_date then raise exception 'EXAM_PAPER_OUTSIDE_PERIOD' using errcode='22023'; end if;
      end if;
      if v_subject->>'subject_id' is not null and not exists(select 1 from public.academic_subjects s where s.institute_id=p_institute_id and s.id=(v_subject->>'subject_id')::uuid and s.status='active') then raise exception 'EXAM_SUBJECT_INVALID' using errcode='23514'; end if;
      if v_subject->>'subject_id' is not null and exists(
        select 1 from public.academic_exam_batches eb join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id
        where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id and not exists(select 1 from public.academic_course_subjects cs where cs.institute_id=p_institute_id and cs.course_id=b.course_id and cs.subject_id=(v_subject->>'subject_id')::uuid)
      ) then raise exception 'EXAM_SUBJECT_COURSE_MISMATCH' using errcode='23514'; end if;
      insert into public.academic_exam_subjects(institute_id,exam_id,subject_id,title,max_marks,passing_marks,starts_at,ends_at,instructions,sort_order)
      values(p_institute_id,p_exam_id,nullif(v_subject->>'subject_id','')::uuid,btrim(v_subject->>'title'),(v_subject->>'max_marks')::numeric,nullif(v_subject->>'passing_marks','')::numeric,nullif(v_subject->>'starts_at','')::timestamptz,nullif(v_subject->>'ends_at','')::timestamptz,nullif(btrim(v_subject->>'instructions'),''),coalesce((v_subject->>'sort_order')::integer,0));
    end loop;
    return jsonb_build_object('exam_id',p_exam_id,'paper_count',jsonb_array_length(p_payload->'papers'));
  elsif p_action='schedule' then
    if v_exam.status<>'draft' then raise exception 'EXAM_TRANSITION_INVALID' using errcode='55000'; end if;
    if exists(
      select 1 from public.academic_exam_batches eb join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id join public.academic_courses c on c.institute_id=b.institute_id and c.id=b.course_id
      where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id and (b.status not in ('upcoming','active') or c.status<>'active' or (c.branch_availability_type='selected' and not exists(select 1 from public.academic_course_branches cb where cb.institute_id=b.institute_id and cb.course_id=b.course_id and cb.branch_id=b.branch_id)))
    ) then raise exception 'EXAM_BATCH_INVALID' using errcode='23514'; end if;
    if not exists(select 1 from public.academic_exam_batches eb where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id) then raise exception 'EXAM_BATCHES_REQUIRED' using errcode='23514'; end if;
    if not exists(select 1 from public.academic_exam_subjects s where s.institute_id=p_institute_id and s.exam_id=p_exam_id) then raise exception 'EXAM_PAPERS_REQUIRED' using errcode='23514'; end if;
    if exists(select 1 from public.academic_exam_subjects s where s.institute_id=p_institute_id and s.exam_id=p_exam_id and (s.starts_at is null or s.ends_at is null)) then raise exception 'EXAM_PAPER_TIME_REQUIRED' using errcode='23514'; end if;
    if exists(
      select 1 from public.academic_exam_subjects s join public.academic_exam_batches eb on eb.institute_id=s.institute_id and eb.exam_id=s.exam_id join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id
      where s.institute_id=p_institute_id and s.exam_id=p_exam_id and s.subject_id is not null and not exists(select 1 from public.academic_course_subjects cs where cs.institute_id=p_institute_id and cs.course_id=b.course_id and cs.subject_id=s.subject_id)
    ) then raise exception 'EXAM_SUBJECT_COURSE_MISMATCH' using errcode='23514'; end if;
    if exists(select 1 from public.academic_exam_subjects s join public.academic_subjects a on a.institute_id=s.institute_id and a.id=s.subject_id where s.institute_id=p_institute_id and s.exam_id=p_exam_id and s.subject_id is not null and a.status<>'active') then raise exception 'EXAM_SUBJECT_INVALID' using errcode='23514'; end if;
    insert into public.academic_student_exam_results(institute_id,exam_subject_id,enrollment_id,batch_assignment_id)
    select p_institute_id,s.id,eligible.enrollment_id,eligible.assignment_id
    from public.academic_exam_subjects s
    cross join lateral (
      select distinct on (e.id) e.id as enrollment_id,a.id as assignment_id
      from public.academic_exam_batches eb
      join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id
      join public.student_batch_assignments a on a.institute_id=eb.institute_id and a.batch_id=b.id
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id
        and e.course_id=b.course_id
        and e.status in ('active','on_hold')
        and a.start_date<=((s.starts_at at time zone v_timezone)::date) and (a.end_date is null or a.end_date>=((s.starts_at at time zone v_timezone)::date))
      order by e.id,a.start_date desc,a.id
    ) eligible
    where s.institute_id=p_institute_id and s.exam_id=p_exam_id
    on conflict(exam_subject_id,enrollment_id) do nothing;
    update public.academic_exams set status='scheduled',scheduled_at=now(),scheduled_by=v_member where institute_id=p_institute_id and id=p_exam_id returning * into v_exam;
    return jsonb_build_object('exam_id',p_exam_id,'status',v_exam.status,'scheduled_at',v_exam.scheduled_at,'eligible_students', (select count(distinct r.enrollment_id) from public.academic_student_exam_results r join public.academic_exam_subjects s on s.institute_id=r.institute_id and s.id=r.exam_subject_id where r.institute_id=p_institute_id and s.exam_id=p_exam_id));
  elsif p_action in ('start','complete','cancel') then
    if p_action='start' then v_status:='in_progress'; if v_exam.status<>'scheduled' then raise exception 'EXAM_TRANSITION_INVALID' using errcode='55000'; end if;
      update public.academic_exams set status=v_status,started_at=now(),started_by=v_member where institute_id=p_institute_id and id=p_exam_id;
    elsif p_action='complete' then v_status:='completed'; if v_exam.status<>'in_progress' then raise exception 'EXAM_TRANSITION_INVALID' using errcode='55000'; end if;
      update public.academic_exams set status=v_status,completed_at=now(),completed_by=v_member where institute_id=p_institute_id and id=p_exam_id;
    else
      if v_exam.status not in ('draft','scheduled','in_progress') then raise exception 'EXAM_TRANSITION_INVALID' using errcode='55000'; end if;
      update public.academic_exams set status='cancelled',cancelled_at=now(),cancelled_by=v_member,cancellation_reason=nullif(btrim(p_payload->>'reason'),'') where institute_id=p_institute_id and id=p_exam_id;
    end if;
    return jsonb_build_object('exam_id',p_exam_id,'status',(select e.status from public.academic_exams e where e.institute_id=p_institute_id and e.id=p_exam_id));
  else raise exception 'EXAM_ACTION_INVALID' using errcode='22023';
  end if;
end $$;

create or replace function public.list_academic_exam_eligibility(p_institute_id uuid,p_exam_id uuid,p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_timezone text; v_rows jsonb; v_total bigint;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.can_access_academic_exam(p_institute_id,p_exam_id) then raise exception 'EXAM_SCOPE_DENIED' using errcode='42501'; end if;
  if p_limit<1 or p_limit>100 or p_offset<0 then raise exception 'PAGINATION_INVALID' using errcode='22023'; end if;
  select * into v_exam from public.academic_exams e where e.institute_id=p_institute_id and e.id=p_exam_id;
  select i.timezone into v_timezone from public.institutes i where i.id=p_institute_id;
  if v_exam.status='draft' then
    with eligible as (
      select distinct on(s.id,e.id) s.id as exam_subject_id,e.id as enrollment_id,a.id as batch_assignment_id,b.id as batch_id,e.student_id,e.enrollment_code,st.first_name,st.last_name
      from public.academic_exam_subjects s join public.academic_exam_batches eb on eb.institute_id=s.institute_id and eb.exam_id=s.exam_id
      join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id
      join public.student_batch_assignments a on a.institute_id=eb.institute_id and a.batch_id=b.id
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      join public.students st on st.institute_id=e.institute_id and st.id=e.student_id
      where s.institute_id=p_institute_id and s.exam_id=p_exam_id and s.starts_at is not null
        and e.course_id=b.course_id
        and e.status in ('active','on_hold')
        and a.start_date<=(s.starts_at at time zone v_timezone)::date and (a.end_date is null or a.end_date>=(s.starts_at at time zone v_timezone)::date)
      order by s.id,e.id,a.start_date desc,a.id
    ) select (select count(*) from eligible),coalesce((select jsonb_agg(to_jsonb(page) order by page.last_name,page.first_name,page.enrollment_code,page.exam_subject_id) from (select * from eligible order by last_name,first_name,enrollment_code,exam_subject_id limit p_limit offset p_offset) page),'[]'::jsonb) into v_total,v_rows;
  else
    with roster as (
      select r.exam_subject_id,r.enrollment_id,r.batch_assignment_id,a.batch_id,e.student_id,e.enrollment_code,st.first_name,st.last_name,r.attendance_status
      from public.academic_student_exam_results r join public.academic_exam_subjects s on s.institute_id=r.institute_id and s.id=r.exam_subject_id
      join public.student_enrollments e on e.institute_id=r.institute_id and e.id=r.enrollment_id
      join public.students st on st.institute_id=e.institute_id and st.id=e.student_id
      join public.student_batch_assignments a on a.institute_id=r.institute_id and a.id=r.batch_assignment_id
      where r.institute_id=p_institute_id and s.exam_id=p_exam_id
    ) select (select count(*) from roster),coalesce((select jsonb_agg(to_jsonb(page) order by page.last_name,page.first_name,page.enrollment_code,page.exam_subject_id) from (select * from roster order by last_name,first_name,enrollment_code,exam_subject_id limit p_limit offset p_offset) page),'[]'::jsonb) into v_total,v_rows;
  end if;
  return jsonb_build_object('students',v_rows,'total',v_total,'limit',p_limit,'offset',p_offset,'snapshot',v_exam.status<>'draft');
end $$;

revoke all on function public.manage_academic_exam(uuid,text,uuid,jsonb) from public,anon;
revoke all on function public.list_academic_exam_eligibility(uuid,uuid,integer,integer) from public,anon;
grant execute on function public.manage_academic_exam(uuid,text,uuid,jsonb) to authenticated;
grant execute on function public.list_academic_exam_eligibility(uuid,uuid,integer,integer) to authenticated;

comment on table public.academic_exams is 'BE-11 shared examinations for participating academic batches; lifecycle and type values resolved by DEC-2026-041.';
comment on table public.academic_exam_subjects is 'Scheduled examination papers. Results and grading are managed in BE-12.';
comment on table public.academic_student_exam_results is 'BE-11 creates pending roster rows atomically at schedule time; marks and result publication belong to BE-12.';
