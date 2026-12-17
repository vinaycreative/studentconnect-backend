-- BE-10 follow-up: enforce post-publication invariants and expose CRM student listing.
alter table public.academic_assignments drop constraint chk_academic_assignments_published;
alter table public.academic_assignments add constraint chk_academic_assignments_published check(status in ('draft','cancelled') or published_at is not null);
create or replace function private.can_access_academic_assignment(p_institute_id uuid,p_assignment_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_member uuid; v_professor uuid;
begin
  if p_institute_id not in (select private.user_institute_ids()) then return false; end if;
  if not (private.has_institute_permission(p_institute_id,'academic.assignments.read') or private.has_institute_permission(p_institute_id,'academic.assignments.manage')) then return false; end if;
  if private.actor_has_all_branch_access(p_institute_id) then return true; end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  select id into v_professor from public.institute_professors where institute_id=p_institute_id and member_id=v_member and status='active';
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
  if v_professor is null then return; end if;
  v_date:=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date;
  if p_batch_id is not null then
    select branch_id into v_branch from public.academic_batches where institute_id=p_institute_id and id=p_batch_id;
    if not found or not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
    if not exists(select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=p_institute_id and pa.professor_id=v_professor and pa.batch_id=p_batch_id and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id)) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501'; end if;
  elsif p_assignment_id is not null and not exists(
    select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and t.batch_id is not null
      and exists(select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=t.institute_id and pa.batch_id=t.batch_id and pa.professor_id=v_professor and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id))
  ) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501';
  end if;
end; $$;
revoke all on function private.assert_academic_assignment_write_scope(uuid,uuid,uuid,uuid) from public,anon,authenticated;
create or replace function public.manage_academic_assignment(p_institute_id uuid,p_action text,p_assignment_id uuid default null,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.academic_assignments%rowtype; v_member uuid; v_targets jsonb; v_target jsonb; v_batch uuid; v_enrollment uuid; v_branch uuid; v_subject uuid; v_mode text;
begin
  if p_institute_id not in(select private.user_institute_ids()) or not private.has_institute_permission(p_institute_id,'academic.assignments.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id); perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  v_member:=private.current_institute_member_id(p_institute_id);
  if p_action not in('create','update','targets','publish','close','cancel','archive') then raise exception 'INVALID_ACTION' using errcode='22023'; end if;
  if p_action='create' then
    if exists(select 1 from jsonb_object_keys(p_payload) k where k not in('title','description','attachments','submission_mode','subject_id','max_marks','due_at')) then raise exception 'INVALID_FIELDS' using errcode='22023'; end if;
    if nullif(btrim(p_payload->>'title'),'') is null or p_payload->>'submission_mode' not in('online','offline','either') then raise exception 'INVALID_ASSIGNMENT' using errcode='23514'; end if;
    v_subject:=nullif(p_payload->>'subject_id','')::uuid;
    if jsonb_typeof(coalesce(p_payload->'attachments','[]'::jsonb))<>'array' or exists(select 1 from jsonb_array_elements(coalesce(p_payload->'attachments','[]'::jsonb)) x where not exists(select 1 from public.shared_files f where f.institute_id=p_institute_id and f.id=nullif(x->>'file_id','')::uuid and f.visibility='private' and f.status='available')) then raise exception 'FILE_NOT_AVAILABLE' using errcode='23514'; end if;
    insert into public.academic_assignments(institute_id,subject_id,title,description,attachments,submission_mode,max_marks,due_at,created_by)
    values(p_institute_id,v_subject,btrim(p_payload->>'title'),nullif(btrim(p_payload->>'description'),''),coalesce(p_payload->'attachments','[]'::jsonb),p_payload->>'submission_mode',nullif(p_payload->>'max_marks','')::numeric,nullif(p_payload->>'due_at','')::timestamptz,v_member) returning * into v_row;
  else
    select * into v_row from public.academic_assignments where institute_id=p_institute_id and id=p_assignment_id for update;
    if not found then raise exception 'ACADEMIC_ASSIGNMENT_NOT_FOUND' using errcode='P0002'; end if;
    if p_action='update' then
      if v_row.status<>'draft' then raise exception 'ASSIGNMENT_MUST_BE_DRAFT' using errcode='23514'; end if;
      if p_payload='{}'::jsonb or exists(select 1 from jsonb_object_keys(p_payload) k where k not in('title','description','attachments','submission_mode','subject_id','max_marks','due_at')) then raise exception 'INVALID_FIELDS' using errcode='22023'; end if;
      perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_row.subject_id);
      if jsonb_typeof(coalesce(p_payload->'attachments',v_row.attachments))<>'array' or exists(select 1 from jsonb_array_elements(coalesce(p_payload->'attachments',v_row.attachments)) x where not exists(select 1 from public.shared_files f where f.institute_id=p_institute_id and f.id=nullif(x->>'file_id','')::uuid and f.visibility='private' and f.status='available')) then raise exception 'FILE_NOT_AVAILABLE' using errcode='23514'; end if;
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
          select e.branch_id into v_branch from public.student_enrollments e where e.institute_id=p_institute_id and e.id=v_enrollment;
          if not found then raise exception 'ENROLLMENT_NOT_FOUND' using errcode='P0002'; end if;
          if not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
          if not exists(select 1 from public.student_enrollments e where e.institute_id=p_institute_id and e.id=v_enrollment and e.status in('active','on_hold')) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode='23514'; end if;
          if v_row.status='published' and exists(select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and t.enrollment_id=v_enrollment) then continue; end if;
        end if;
        insert into public.academic_assignment_targets(institute_id,assignment_id,batch_id,enrollment_id) values(p_institute_id,p_assignment_id,v_batch,v_enrollment) on conflict do nothing;
      end loop;
    elsif p_action='publish' then
      if v_row.status<>'draft' then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      if not exists(select 1 from public.academic_assignment_targets where institute_id=p_institute_id and assignment_id=p_assignment_id) then raise exception 'ASSIGNMENT_TARGET_REQUIRED' using errcode='23514'; end if;
      perform private.assert_academic_assignment_write_scope(p_institute_id,p_assignment_id,null,v_row.subject_id);
      update public.academic_assignments set status='published',published_at=now() where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    elsif p_action='close' then
      if v_row.status<>'published' then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      update public.academic_assignments set status='closed' where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    elsif p_action='cancel' then
      if v_row.status<>'published' then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      update public.academic_assignments set status='cancelled' where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    elsif p_action='archive' then
      if v_row.status not in('closed','cancelled') then raise exception 'INVALID_ASSIGNMENT_TRANSITION' using errcode='23514'; end if;
      update public.academic_assignments set status='archived' where institute_id=p_institute_id and id=p_assignment_id returning * into v_row;
    end if;
  end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) into v_targets from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=v_row.id;
  return jsonb_build_object('assignment',to_jsonb(v_row),'targets',v_targets);
end; $$;
revoke all on function public.manage_academic_assignment(uuid,text,uuid,jsonb) from public,anon;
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
    if v_assignment.due_at is not null and now()>v_assignment.due_at then null; end if; -- late work remains accepted until explicit close.
    if not exists(select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and
      (t.enrollment_id=p_enrollment_id or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=t.institute_id and ba.batch_id=t.batch_id and ba.enrollment_id=p_enrollment_id and ba.start_date<=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (ba.end_date is null or ba.end_date>=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date))))) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode='42501'; end if;
    select id into v_batch_assignment from public.student_batch_assignments where institute_id=p_institute_id and enrollment_id=p_enrollment_id and start_date<=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (end_date is null or end_date>=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date) order by start_date desc limit 1;
    v_type:=p_payload->>'submission_type';
    if v_type not in('online','offline') or (v_assignment.submission_mode='online' and v_type<>'online') or (v_assignment.submission_mode='offline' and v_type<>'offline') then raise exception 'SUBMISSION_MODE_MISMATCH' using errcode='23514'; end if;
    if v_type='online' and nullif(btrim(p_payload->>'submission_text'),'') is null and coalesce(p_payload->'attachments','[]'::jsonb)='[]'::jsonb then raise exception 'SUBMISSION_CONTENT_REQUIRED' using errcode='23514'; end if;
    if jsonb_typeof(coalesce(p_payload->'attachments','[]'::jsonb))<>'array' or exists(select 1 from jsonb_array_elements(coalesce(p_payload->'attachments','[]'::jsonb)) x where not exists(select 1 from public.shared_files f where f.institute_id=p_institute_id and f.id=nullif(x->>'file_id','')::uuid and f.visibility='private' and f.status='available')) then raise exception 'FILE_NOT_AVAILABLE' using errcode='23514'; end if;
    insert into public.academic_student_assignment_submissions(institute_id,assignment_id,enrollment_id,batch_assignment_id,submission_text,attachments,submission_type)
    values(p_institute_id,p_assignment_id,p_enrollment_id,v_batch_assignment,nullif(btrim(p_payload->>'submission_text'),''),coalesce(p_payload->'attachments','[]'::jsonb),v_type)
    on conflict(assignment_id,enrollment_id) do update set submission_text=excluded.submission_text,attachments=excluded.attachments,submission_type=excluded.submission_type,batch_assignment_id=excluded.batch_assignment_id,submitted_at=now(),status='submitted',marks_obtained=null,feedback=null,evaluated_by=null,evaluated_at=null
    where public.academic_student_assignment_submissions.status='returned'
    returning * into v_row;
    if not found then raise exception 'SUBMISSION_ALREADY_EXISTS' using errcode='23505'; end if;
  elsif p_action='offline' then
    if v_assignment.status not in('published','closed') or v_assignment.submission_mode='online' then raise exception 'SUBMISSION_MODE_MISMATCH' using errcode='23514'; end if;
    if not exists(select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and (t.enrollment_id=p_enrollment_id or exists(select 1 from public.student_batch_assignments ba where ba.institute_id=t.institute_id and ba.batch_id=t.batch_id and ba.enrollment_id=p_enrollment_id and ba.start_date<=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date and (ba.end_date is null or ba.end_date>=(v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date)))) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode='42501'; end if;
    if nullif(p_payload->>'batch_assignment_id','') is not null and not exists(select 1 from public.student_batch_assignments ba where ba.institute_id=p_institute_id and ba.id=(p_payload->>'batch_assignment_id')::uuid and ba.enrollment_id=p_enrollment_id) then raise exception 'BATCH_ASSIGNMENT_MISMATCH' using errcode='23514'; end if;
    insert into public.academic_student_assignment_submissions(institute_id,assignment_id,enrollment_id,batch_assignment_id,submission_text,submission_type)
    values(p_institute_id,p_assignment_id,p_enrollment_id,nullif(p_payload->>'batch_assignment_id','')::uuid,nullif(btrim(p_payload->>'submission_text'),''),'offline')
    on conflict(assignment_id,enrollment_id) do update set submission_text=excluded.submission_text,submitted_at=now(),status='submitted',marks_obtained=null,feedback=null,evaluated_by=null,evaluated_at=null
    where public.academic_student_assignment_submissions.status='returned' returning * into v_row;
    if not found then raise exception 'SUBMISSION_ALREADY_EXISTS' using errcode='23505'; end if;
  elsif p_action='evaluate' then
    select * into v_row from public.academic_student_assignment_submissions where institute_id=p_institute_id and id=p_submission_id and assignment_id=p_assignment_id for update;
    if not found then raise exception 'SUBMISSION_NOT_FOUND' using errcode='P0002'; end if;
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
create or replace function public.list_student_academic_assignments(p_institute_id uuid,p_student_id uuid,p_limit integer default 50,p_offset integer default 0,p_status text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb; v_total integer; v_timezone text;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  if not (private.has_institute_permission(p_institute_id,'academic.assignments.read') or private.has_institute_permission(p_institute_id,'academic.assignments.manage')) or not (private.has_institute_permission(p_institute_id,'student.enrollments.read') or private.has_institute_permission(p_institute_id,'student.enrollments.manage')) then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  if p_limit<1 or p_limit>100 or p_offset<0 then raise exception 'INVALID_PAGINATION' using errcode='22023'; end if;
  select timezone into v_timezone from public.institutes where id=p_institute_id;
  if not exists(select 1 from public.students where institute_id=p_institute_id and id=p_student_id) then raise exception 'STUDENT_NOT_FOUND' using errcode='P0002'; end if;
  with eligible as (
    select distinct a.id from public.academic_assignments a
    join public.academic_assignment_targets t on t.institute_id=a.institute_id and t.assignment_id=a.id
    join public.student_enrollments e on e.institute_id=t.institute_id and e.student_id=p_student_id
    where a.institute_id=p_institute_id and a.status in('published','closed') and (p_status is null or a.status=p_status)
      and ((t.enrollment_id=e.id) or (t.batch_id is not null and exists(
        select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id
          and ba.start_date <= (a.published_at at time zone v_timezone)::date and (ba.end_date is null or ba.end_date >= (a.published_at at time zone v_timezone)::date)
      )))
  ), counted as (select count(*)::integer n from eligible), page as (
    select a.* from public.academic_assignments a join eligible e on e.id=a.id order by a.published_at desc,a.id limit p_limit offset p_offset
  )
  select coalesce(jsonb_agg(jsonb_build_object('assignment',to_jsonb(page),'targets',coalesce((select jsonb_agg(to_jsonb(t)) from public.academic_assignment_targets t where t.institute_id=page.institute_id and t.assignment_id=page.id),'[]'::jsonb))),'[]'::jsonb), (select n from counted)
    into v_rows,v_total from page;
  return jsonb_build_object('assignments',v_rows,'total',v_total);
end; $$;
revoke all on function public.list_student_academic_assignments(uuid,uuid,integer,integer,text) from public,anon;
grant execute on function public.list_student_academic_assignments(uuid,uuid,integer,integer,text) to authenticated;
