-- BE-07: repair attendance projections and preserve effective-dated history
-- while allowing valid batch transfer and enrollment completion boundaries.

create or replace function public.list_academic_attendance_sessions(
  p_institute_id uuid, p_batch_id uuid default null, p_subject_id uuid default null,
  p_from_date date default null, p_to_date date default null, p_status text default null,
  p_limit integer default 50, p_offset integer default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_items jsonb; v_total bigint;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not (private.has_institute_permission(p_institute_id, 'academic.attendance.read')
       or private.has_institute_permission(p_institute_id, 'academic.attendance.manage')
       or private.has_institute_permission(p_institute_id, 'academic.attendance.correct')) then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  if p_limit < 1 or p_limit > 100 or p_offset < 0 then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select count(*) into v_total
  from public.academic_attendance_sessions s
  join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  left join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
  where s.institute_id = p_institute_id and s.attendance_type = 'lecture'
    and (p_batch_id is null or s.batch_id = p_batch_id)
    and (p_subject_id is null or l.subject_id = p_subject_id)
    and (p_from_date is null or s.attendance_date >= p_from_date)
    and (p_to_date is null or s.attendance_date <= p_to_date)
    and (p_status is null or s.status = p_status)
    and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
    and private.can_access_academic_attendance_session(p_institute_id, s.id);

  select coalesce(jsonb_agg(
    jsonb_build_object('session', q.session_json, 'lecture', q.lecture_json)
    order by q.attendance_date desc, q.starts_at desc, q.session_id
  ), '[]'::jsonb) into v_items
  from (
    select to_jsonb(s) as session_json, to_jsonb(l) as lecture_json,
      s.attendance_date, l.starts_at, s.id as session_id
    from public.academic_attendance_sessions s
    join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
    left join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
    where s.institute_id = p_institute_id and s.attendance_type = 'lecture'
      and (p_batch_id is null or s.batch_id = p_batch_id)
      and (p_subject_id is null or l.subject_id = p_subject_id)
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
      and (p_status is null or s.status = p_status)
      and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
      and private.can_access_academic_attendance_session(p_institute_id, s.id)
    order by s.attendance_date desc, l.starts_at desc, s.id
    limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('sessions', v_items, 'total', v_total);
end;
$$;
revoke all on function public.list_academic_attendance_sessions(uuid, uuid, uuid, date, date, text, integer, integer) from public, anon;
grant execute on function public.list_academic_attendance_sessions(uuid, uuid, uuid, date, date, text, integer, integer) to authenticated;

create or replace function public.get_student_lecture_attendance_history(
  p_institute_id uuid, p_student_id uuid, p_from_date date default null,
  p_to_date date default null, p_limit integer default 50, p_offset integer default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_items jsonb; v_total bigint;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not (private.has_institute_permission(p_institute_id, 'academic.attendance.read')
       or private.has_institute_permission(p_institute_id, 'academic.attendance.manage')
       or private.has_institute_permission(p_institute_id, 'academic.attendance.correct')) then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  if p_limit < 1 or p_limit > 100 or p_offset < 0 then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  select count(*) into v_total
  from public.academic_student_attendance a
  join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
  join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
  join public.student_enrollments e on e.institute_id = ba.institute_id and e.id = ba.enrollment_id
  join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  where a.institute_id = p_institute_id and e.student_id = p_student_id
    and s.attendance_type = 'lecture' and s.status = 'finalized'
    and (p_from_date is null or s.attendance_date >= p_from_date)
    and (p_to_date is null or s.attendance_date <= p_to_date)
    and private.has_branch_access(p_institute_id, b.branch_id)
    and private.can_access_academic_attendance_session(p_institute_id, s.id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'attendance', q.attendance_json, 'session', q.session_json, 'lecture', q.lecture_json,
    'batch_assignment', q.assignment_json,
    'batch', jsonb_build_object('id', q.batch_id, 'name', q.batch_name),
    'subject', case when q.subject_id is null then null
      else jsonb_build_object('id', q.subject_id, 'name', q.subject_name) end
  ) order by q.attendance_date desc, q.starts_at desc, q.record_id), '[]'::jsonb)
  into v_items
  from (
    select to_jsonb(a) as attendance_json, to_jsonb(s) as session_json,
      to_jsonb(l) as lecture_json, to_jsonb(ba) as assignment_json,
      b.id as batch_id, b.name as batch_name, l.subject_id, sub.name as subject_name,
      s.attendance_date, l.starts_at, a.id as record_id
    from public.academic_student_attendance a
    join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
    join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
    join public.student_enrollments e on e.institute_id = ba.institute_id and e.id = ba.enrollment_id
    join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
    join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
    left join public.academic_subjects sub on sub.institute_id = l.institute_id and sub.id = l.subject_id
    where a.institute_id = p_institute_id and e.student_id = p_student_id
      and s.attendance_type = 'lecture' and s.status = 'finalized'
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
      and private.has_branch_access(p_institute_id, b.branch_id)
      and private.can_access_academic_attendance_session(p_institute_id, s.id)
    order by s.attendance_date desc, l.starts_at desc, a.id
    limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('attendance', v_items, 'total', v_total);
end;
$$;
revoke all on function public.get_student_lecture_attendance_history(uuid, uuid, date, date, integer, integer) from public, anon;
grant execute on function public.get_student_lecture_attendance_history(uuid, uuid, date, date, integer, integer) to authenticated;

create or replace function private.protect_finalized_attendance_assignments()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1
    from public.academic_student_attendance a
    join public.academic_attendance_sessions s
      on s.institute_id = a.institute_id and s.id = a.attendance_session_id
    where a.institute_id = old.institute_id and a.batch_assignment_id = old.id
      and s.status = 'finalized'
      and (
        new.batch_id is distinct from old.batch_id
        or new.enrollment_id is distinct from old.enrollment_id
        or s.batch_id is distinct from new.batch_id
        or s.attendance_date < new.start_date
        or (new.end_date is not null and s.attendance_date > new.end_date)
      )
  ) then
    raise exception 'ATTENDANCE_FINALIZED_ASSIGNMENT_IMMUTABLE' using errcode = '23514';
  end if;
  return new;
end;
$$;
