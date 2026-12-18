-- Daily academic attendance is applied within the reception mutation transaction.
-- A student with several effective batches has no unambiguous daily scope and is skipped.
create or replace function private.mark_daily_attendance_from_reception(
  p_institute_id uuid,
  p_student_id uuid,
  p_attendance_date date,
  p_actor_member_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch_ids uuid[];
  v_batch_id uuid;
  v_session public.academic_attendance_sessions%rowtype;
  v_assignment public.student_batch_assignments%rowtype;
  v_record public.academic_student_attendance%rowtype;
  v_record_exists boolean;
  v_marked integer := 0;
  v_unchanged integer := 0;
  v_existing_manual integer := 0;
begin
  select array_agg(x.batch_id order by x.batch_id) into v_batch_ids
  from (
    select distinct a.batch_id
    from public.student_batch_assignments a
    join public.student_enrollments e
      on e.institute_id = a.institute_id and e.id = a.enrollment_id
    where a.institute_id = p_institute_id and e.student_id = p_student_id
      and a.start_date <= p_attendance_date
      and (a.end_date is null or a.end_date >= p_attendance_date)
      and coalesce(e.start_date, e.admission_date) <= p_attendance_date
  ) x;

  if coalesce(cardinality(v_batch_ids), 0) = 0 then
    return jsonb_build_object(
      'outcome', 'skipped', 'reason', 'no_effective_batch',
      'attendance_date', p_attendance_date, 'batch_id', null,
      'attendance_session_id', null, 'marked_count', 0, 'unchanged_count', 0
    );
  end if;
  if cardinality(v_batch_ids) > 1 then
    return jsonb_build_object(
      'outcome', 'skipped', 'reason', 'multiple_effective_batches',
      'attendance_date', p_attendance_date, 'batch_id', null,
      'attendance_session_id', null, 'marked_count', 0, 'unchanged_count', 0
    );
  end if;
  v_batch_id := v_batch_ids[1];

  insert into public.academic_attendance_sessions(
    institute_id, batch_id, lecture_id, attendance_date, attendance_type, status, marked_by
  ) values (
    p_institute_id, v_batch_id, null, p_attendance_date, 'daily', 'draft', p_actor_member_id
  ) on conflict (institute_id, batch_id, attendance_date) where attendance_type = 'daily' do nothing;

  select * into v_session from public.academic_attendance_sessions s
  where s.institute_id = p_institute_id and s.batch_id = v_batch_id
    and s.attendance_date = p_attendance_date and s.attendance_type = 'daily'
  for update;
  if not found then raise exception 'RECEPTION_DAILY_ATTENDANCE_SESSION_FAILED'; end if;
  if v_session.status <> 'draft' then
    return jsonb_build_object(
      'outcome', 'skipped',
      'reason', case when v_session.status = 'finalized' then 'finalized_session' else 'session_not_draft' end,
      'attendance_date', p_attendance_date, 'batch_id', v_batch_id,
      'attendance_session_id', v_session.id, 'marked_count', 0, 'unchanged_count', 0
    );
  end if;

  for v_assignment in
    select a.*
    from public.student_batch_assignments a
    join public.student_enrollments e
      on e.institute_id = a.institute_id and e.id = a.enrollment_id
    where a.institute_id = p_institute_id and e.student_id = p_student_id
      and a.batch_id = v_batch_id
      and a.start_date <= p_attendance_date
      and (a.end_date is null or a.end_date >= p_attendance_date)
      and coalesce(e.start_date, e.admission_date) <= p_attendance_date
    order by e.id, a.id
    for update of e, a
  loop
    select * into v_record from public.academic_student_attendance a
    where a.institute_id = p_institute_id and a.attendance_session_id = v_session.id
      and a.batch_assignment_id = v_assignment.id
    for update;
    v_record_exists := found;
    if v_record_exists then
      v_unchanged := v_unchanged + 1;
      if v_record.status <> 'present' then v_existing_manual := v_existing_manual + 1; end if;
      continue;
    end if;

    insert into public.academic_student_attendance(
      institute_id, attendance_session_id, batch_assignment_id, status, remarks, marked_by
    ) values (
      p_institute_id, v_session.id, v_assignment.id, 'present', null, p_actor_member_id
    ) returning * into v_record;
    v_marked := v_marked + 1;
    insert into public.academic_attendance_events(
      institute_id, attendance_session_id, attendance_record_id, actor_member_id,
      event_type, before_state, after_state
    ) values (
      p_institute_id, v_session.id, v_record.id, p_actor_member_id,
      'student_marked', '{}'::jsonb, to_jsonb(v_record)
    );
  end loop;

  return jsonb_build_object(
    'outcome', case when v_marked > 0 then 'marked' else 'already_marked' end,
    'reason', case when v_existing_manual > 0 then 'existing_manual_marks' else null end,
    'attendance_date', p_attendance_date, 'batch_id', v_batch_id,
    'attendance_session_id', v_session.id,
    'marked_count', v_marked, 'unchanged_count', v_unchanged
  );
end;
$$;
revoke all on function private.mark_daily_attendance_from_reception(uuid, uuid, date, uuid) from public, anon, authenticated;

-- Keep the original visit transaction intact and wrap its result so the new
-- daily attendance write participates in the same PostgreSQL transaction.
alter function public.manage_institute_attendance_visit(uuid, text, jsonb)
  rename to manage_institute_attendance_visit_pre_daily;
revoke all on function public.manage_institute_attendance_visit_pre_daily(uuid, text, jsonb)
  from public, anon, authenticated;

create function public.manage_institute_attendance_visit(
  p_institute_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_visit jsonb;
  v_daily_attendance jsonb;
  v_student public.students%rowtype;
  v_branch public.institute_branches%rowtype;
  v_student_id uuid;
  v_branch_id uuid;
  v_attendance_date date;
  v_member_id uuid;
begin
  v_visit := public.manage_institute_attendance_visit_pre_daily(p_institute_id, p_action, p_payload);
  if p_action not in ('check_in', 'manual') then return v_visit; end if;

  begin
    v_student_id := (v_visit->>'student_id')::uuid;
    v_branch_id := (v_visit->>'branch_id')::uuid;
    v_attendance_date := (v_visit->>'attendance_date')::date;
  exception when others then
    raise exception 'ATTENDANCE_VISIT_RESULT_INVALID';
  end;
  v_member_id := private.current_institute_member_id(p_institute_id);
  select * into v_student from public.students s
  where s.institute_id = p_institute_id and s.id = v_student_id;
  select * into v_branch from public.institute_branches b
  where b.institute_id = p_institute_id and b.id = v_branch_id;

  v_daily_attendance := private.mark_daily_attendance_from_reception(
    p_institute_id, v_student_id, v_attendance_date, v_member_id
  );
  return jsonb_build_object(
    'visit', v_visit,
    'student', jsonb_build_object(
      'id', v_student.id, 'student_code', v_student.student_code,
      'name', concat_ws(' ', v_student.first_name, v_student.last_name), 'photo_url', v_student.photo_url
    ),
    'branch', jsonb_build_object('id', v_branch.id, 'code', v_branch.code, 'name', v_branch.name),
    'daily_attendance', v_daily_attendance
  );
end;
$$;
revoke all on function public.manage_institute_attendance_visit(uuid, text, jsonb) from public, anon;
grant execute on function public.manage_institute_attendance_visit(uuid, text, jsonb) to authenticated;
