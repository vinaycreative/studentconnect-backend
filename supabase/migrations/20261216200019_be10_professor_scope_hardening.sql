-- BE-10 follow-up: tighten professor read/write scope to effective teaching assignments.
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
  if v_professor is null then return; end if;
  v_date:=(now() at time zone (select i.timezone from public.institutes i where i.id=p_institute_id))::date;
  if p_batch_id is not null then
    select branch_id into v_branch from public.academic_batches where institute_id=p_institute_id and id=p_batch_id;
    if not found or not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
    if not exists(select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=p_institute_id and pa.professor_id=v_professor and pa.batch_id=p_batch_id and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id)) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501'; end if;
  elsif p_assignment_id is not null and exists(
    select 1 from public.academic_assignment_targets t where t.institute_id=p_institute_id and t.assignment_id=p_assignment_id and not (
      (t.batch_id is not null and exists(select 1 from public.academic_professor_batch_assignments pa where pa.institute_id=t.institute_id and pa.batch_id=t.batch_id and pa.professor_id=v_professor and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id)))
      or (t.enrollment_id is not null and exists(select 1 from public.student_batch_assignments ba join public.academic_professor_batch_assignments pa on pa.institute_id=ba.institute_id and pa.batch_id=ba.batch_id where ba.institute_id=t.institute_id and ba.enrollment_id=t.enrollment_id and ba.start_date<=v_date and (ba.end_date is null or ba.end_date>=v_date) and pa.professor_id=v_professor and pa.status='active' and pa.start_date<=v_date and (pa.end_date is null or pa.end_date>=v_date) and (pa.subject_id is null or p_subject_id is null or pa.subject_id=p_subject_id)))
    )
  ) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501';
  end if;
end; $$;
revoke all on function private.assert_academic_assignment_write_scope(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.can_access_academic_assignment(uuid,uuid) to authenticated;
