-- BE-08: extend the existing academic attendance model to daily batch sessions.
-- No new attendance tables are introduced.

create or replace function private.professor_has_daily_attendance_scope(
  p_institute_id uuid, p_batch_id uuid, p_attendance_date date
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.institute_professors p
    join public.academic_professor_batch_assignments a
      on a.institute_id = p.institute_id and a.professor_id = p.id
    where p.institute_id = p_institute_id and a.batch_id = p_batch_id
      and p.member_id = (select private.current_institute_member_id(p_institute_id))
      and a.status in ('active', 'completed')
      and a.start_date <= p_attendance_date and (a.end_date is null or a.end_date >= p_attendance_date)
  );
$$;
revoke all on function private.professor_has_daily_attendance_scope(uuid, uuid, date) from public, anon;
grant execute on function private.professor_has_daily_attendance_scope(uuid, uuid, date) to authenticated;

create or replace function private.assert_academic_daily_attendance_access(
  p_institute_id uuid, p_batch_id uuid, p_attendance_date date, p_permission text, p_write boolean
) returns public.academic_batches
language plpgsql security definer set search_path = '' as $$
declare v_batch public.academic_batches;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not private.has_institute_permission(p_institute_id, p_permission) then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  select * into v_batch from public.academic_batches b
  where b.institute_id = p_institute_id and b.id = p_batch_id;
  if not found then raise exception 'ATTENDANCE_BATCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if not private.has_branch_access(p_institute_id, v_batch.branch_id) then
    raise exception 'ATTENDANCE_BRANCH_ACCESS_DENIED' using errcode = '42501';
  end if;
  if private.is_academic_professor_member(p_institute_id)
    and not private.has_institute_permission(p_institute_id, 'academic.attendance.correct')
    and not private.professor_has_daily_attendance_scope(p_institute_id, p_batch_id, p_attendance_date) then
    raise exception 'ATTENDANCE_PROFESSOR_ASSIGNMENT_REQUIRED' using errcode = '42501';
  end if;
  if p_write then
    if not exists (select 1 from public.institutes i where i.id = p_institute_id and i.status = 'active') then
      raise exception 'ATTENDANCE_INSTITUTE_INACTIVE' using errcode = '42501';
    end if;
    perform private.assert_institute_subscription_active(p_institute_id);
    perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
    perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);
  end if;
  return v_batch;
end;
$$;
revoke all on function private.assert_academic_daily_attendance_access(uuid, uuid, date, text, boolean) from public, anon, authenticated;

create or replace function private.can_access_academic_attendance_session(
  p_institute_id uuid, p_session_id uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.academic_attendance_sessions s
    join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
    where s.institute_id = p_institute_id and s.id = p_session_id
      and private.has_branch_access(s.institute_id, b.branch_id)
      and (
        private.has_institute_permission(s.institute_id, 'academic.attendance.correct')
        or (private.has_institute_permission(s.institute_id, 'academic.attendance.read')
          and (not private.is_academic_professor_member(s.institute_id)
            or (s.attendance_type = 'lecture' and private.professor_has_lecture_attendance_scope(s.institute_id, s.lecture_id, s.attendance_date))
            or (s.attendance_type = 'daily' and private.professor_has_daily_attendance_scope(s.institute_id, s.batch_id, s.attendance_date))))
        or (private.has_institute_permission(s.institute_id, 'academic.attendance.manage')
          and (not private.is_academic_professor_member(s.institute_id)
            or (s.attendance_type = 'lecture' and private.professor_has_lecture_attendance_scope(s.institute_id, s.lecture_id, s.attendance_date))
            or (s.attendance_type = 'daily' and private.professor_has_daily_attendance_scope(s.institute_id, s.batch_id, s.attendance_date))))
      )
  );
$$;
revoke all on function private.can_access_academic_attendance_session(uuid, uuid) from public, anon;
grant execute on function private.can_access_academic_attendance_session(uuid, uuid) to authenticated;

create or replace function public.manage_academic_lecture_attendance(
  p_institute_id uuid, p_action text, p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_lecture public.academic_lectures;
  v_session public.academic_attendance_sessions;
  v_assignment public.student_batch_assignments;
  v_enrollment public.student_enrollments;
  v_record public.academic_student_attendance;
  v_before jsonb;
  v_reason text;
  v_lecture_id uuid;
  v_session_id uuid;
  v_batch_id uuid;
  v_assignment_id uuid;
  v_record_id uuid;
  v_status text;
  v_remarks text;
  v_date date;
  v_tz text;
  v_records jsonb;
  v_item jsonb;
  v_result jsonb;
  v_insert_count integer;
  v_permission text;
  v_count integer;
begin
  if p_action not in ('create_session', 'create_daily_session', 'mark_one', 'mark_bulk', 'finalize', 'reopen', 'correct') then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_member is null then raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501'; end if;
  v_permission := case when p_action in ('reopen', 'correct') then 'academic.attendance.correct' else 'academic.attendance.manage' end;

  if p_action = 'create_daily_session' then
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
      where k <> all(array['batch_id','attendance_date'])) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    begin
      v_batch_id := (p_payload->>'batch_id')::uuid;
      v_date := (p_payload->>'attendance_date')::date;
    exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
    if v_date is null or to_char(v_date, 'YYYY-MM-DD') <> p_payload->>'attendance_date' then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    perform private.assert_academic_daily_attendance_access(p_institute_id, v_batch_id, v_date, v_permission, true);
    select i.timezone into v_tz from public.institutes i where i.id = p_institute_id;
    if v_date > (now() at time zone v_tz)::date then
      raise exception 'ATTENDANCE_FUTURE_DATE' using errcode = '22023';
    end if;
    insert into public.academic_attendance_sessions(
      institute_id, batch_id, lecture_id, attendance_date, attendance_type, status, marked_by
    ) values (p_institute_id, v_batch_id, null, v_date, 'daily', 'draft', v_member)
    on conflict (institute_id, batch_id, attendance_date) where attendance_type = 'daily' do nothing;
    get diagnostics v_insert_count = row_count;
    select * into v_session from public.academic_attendance_sessions s
    where s.institute_id = p_institute_id and s.batch_id = v_batch_id
      and s.attendance_date = v_date and s.attendance_type = 'daily';
    if not found then raise exception 'ATTENDANCE_SESSION_CREATE_FAILED'; end if;
    if v_insert_count = 1 then
      insert into public.academic_attendance_events(institute_id, attendance_session_id, actor_member_id, event_type, after_state)
      values (p_institute_id, v_session.id, v_member, 'session_created', to_jsonb(v_session));
    end if;
    return jsonb_build_object('session', to_jsonb(v_session), 'created', v_insert_count = 1);
  end if;

  if p_action = 'create_session' then
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
      where k <> all(array['lecture_id'])) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    begin v_lecture_id := (p_payload->>'lecture_id')::uuid;
    exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
    v_lecture := private.assert_academic_attendance_access(p_institute_id, v_lecture_id, v_permission, true);
    select i.timezone into v_tz from public.institutes i where i.id = p_institute_id;
    v_date := (v_lecture.starts_at at time zone v_tz)::date;
    if v_lecture.status = 'cancelled' then raise exception 'ATTENDANCE_LECTURE_CANCELLED' using errcode = '23514'; end if;
    insert into public.academic_attendance_sessions(
      institute_id, batch_id, lecture_id, attendance_date, attendance_type, status, marked_by
    ) values (p_institute_id, v_lecture.batch_id, v_lecture.id, v_date, 'lecture', 'draft', v_member)
    on conflict (institute_id, lecture_id) where attendance_type = 'lecture' do nothing;
    get diagnostics v_insert_count = row_count;
    select * into v_session from public.academic_attendance_sessions s
    where s.institute_id = p_institute_id and s.lecture_id = v_lecture_id and s.attendance_type = 'lecture';
    if not found then raise exception 'ATTENDANCE_SESSION_CREATE_FAILED'; end if;
    if v_insert_count = 1 then
      insert into public.academic_attendance_events(institute_id, attendance_session_id, actor_member_id, event_type, after_state)
      values (p_institute_id, v_session.id, v_member, 'session_created', to_jsonb(v_session));
    end if;
    return jsonb_build_object('session', to_jsonb(v_session));
  end if;

  begin
    v_session_id := (p_payload->>'attendance_session_id')::uuid;
  exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
  select * into v_session from public.academic_attendance_sessions s
  where s.institute_id = p_institute_id and s.id = v_session_id;
  if not found then raise exception 'ATTENDANCE_SESSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_session.attendance_type = 'lecture' then
    v_lecture_id := v_session.lecture_id;
    v_lecture := private.assert_academic_attendance_access(p_institute_id, v_lecture_id, v_permission, true);
    select * into v_lecture from public.academic_lectures l
    where l.institute_id = p_institute_id and l.id = v_lecture_id for update;
  else
    perform private.assert_academic_daily_attendance_access(p_institute_id, v_session.batch_id, v_session.attendance_date, v_permission, true);
  end if;
  select * into v_session from public.academic_attendance_sessions s
  where s.institute_id = p_institute_id and s.id = v_session_id for update;
  if not found then raise exception 'ATTENDANCE_SESSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_session.status = 'cancelled' then raise exception 'ATTENDANCE_SESSION_CANCELLED' using errcode = '23514'; end if;

  if p_action in ('mark_one', 'mark_bulk') then
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
      where k <> all(case when p_action = 'mark_one'
        then array['attendance_session_id','batch_assignment_id','status','remarks']
        else array['attendance_session_id','records'] end)) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if v_session.status <> 'draft' then raise exception 'ATTENDANCE_SESSION_NOT_DRAFT' using errcode = '23514'; end if;
    if v_session.attendance_type = 'lecture' and v_lecture.status not in ('in_progress', 'completed') then
      raise exception 'ATTENDANCE_LECTURE_NOT_MARKABLE' using errcode = '23514';
    end if;
    if p_action = 'mark_one' then
      v_records := jsonb_build_array(jsonb_build_object(
        'batch_assignment_id', p_payload->>'batch_assignment_id',
        'status', p_payload->>'status', 'remarks', p_payload->>'remarks'
      ));
    else
      v_records := p_payload->'records';
      if jsonb_typeof(v_records) <> 'array' or jsonb_array_length(v_records) < 1 or jsonb_array_length(v_records) > 500 then
        raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
      end if;
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_records) x
      where (x->>'attendance_session_id') is not null
        or (x ? 'lecture_id') or (x ? 'institute_id')
    ) then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end if;
    if p_action = 'mark_bulk' and exists (
      select 1 from jsonb_array_elements(v_records) x
      group by x->>'batch_assignment_id' having count(*) > 1
    ) then raise exception 'ATTENDANCE_DUPLICATE_BULK_ROW' using errcode = '22023'; end if;
    for v_item in select x from jsonb_array_elements(v_records) x order by x->>'batch_assignment_id'
    loop
      begin
        v_assignment_id := (v_item->>'batch_assignment_id')::uuid;
        v_status := v_item->>'status';
      exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
      if v_status not in ('present', 'absent', 'late', 'excused')
         or exists (select 1 from jsonb_object_keys(v_item) k
           where k <> all(array['batch_assignment_id','status','remarks'])) then
        raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
      end if;
      v_remarks := nullif(btrim(v_item->>'remarks'), '');
      if v_remarks is not null and char_length(v_remarks) > 1000 then raise exception 'ATTENDANCE_INVALID_PAYLOAD'; end if;
      select * into v_assignment from public.student_batch_assignments a
      where a.institute_id = p_institute_id and a.id = v_assignment_id;
      if not found or v_assignment.batch_id <> v_session.batch_id
         or v_assignment.start_date > v_session.attendance_date
         or (v_assignment.end_date is not null and v_assignment.end_date < v_session.attendance_date) then
        raise exception 'ATTENDANCE_ASSIGNMENT_INELIGIBLE' using errcode = '23514';
      end if;
      select * into v_enrollment from public.student_enrollments e
      where e.institute_id = p_institute_id and e.id = v_assignment.enrollment_id;
      if not found or coalesce(v_enrollment.start_date, v_enrollment.admission_date) > v_session.attendance_date then
        raise exception 'ATTENDANCE_ASSIGNMENT_INELIGIBLE' using errcode = '23514';
      end if;
      if exists (select 1 from public.academic_student_attendance a
        join public.student_batch_assignments old_assignment
          on old_assignment.institute_id = a.institute_id and old_assignment.id = a.batch_assignment_id
        where a.institute_id = p_institute_id and a.attendance_session_id = v_session.id
          and a.batch_assignment_id <> v_assignment.id and old_assignment.enrollment_id = v_assignment.enrollment_id) then
        raise exception 'ATTENDANCE_DUPLICATE_ENROLLMENT' using errcode = '23505';
      end if;
      select * into v_record from public.academic_student_attendance a
      where a.institute_id = p_institute_id and a.attendance_session_id = v_session.id
        and a.batch_assignment_id = v_assignment.id for update;
      v_before := case when found then to_jsonb(v_record) else '{}'::jsonb end;
      insert into public.academic_student_attendance(
        institute_id, attendance_session_id, batch_assignment_id, status, remarks, marked_by
      ) values (p_institute_id, v_session.id, v_assignment.id, v_status, v_remarks, v_member)
      on conflict (attendance_session_id, batch_assignment_id) do update set
        status = excluded.status, remarks = excluded.remarks, marked_by = excluded.marked_by,
        marked_at = now(), updated_at = now()
      returning * into v_record;
      if v_before = '{}'::jsonb or v_before->>'status' is distinct from v_status
         or v_before->>'remarks' is distinct from v_remarks then
        insert into public.academic_attendance_events(
          institute_id, attendance_session_id, attendance_record_id, actor_member_id,
          event_type, before_state, after_state
        ) values (
          p_institute_id, v_session.id, v_record.id, v_member,
          case when v_before = '{}'::jsonb then 'student_marked' else 'student_updated' end,
          v_before, to_jsonb(v_record)
        );
      end if;
      v_result := coalesce(v_result, '[]'::jsonb) || jsonb_build_array(to_jsonb(v_record));
    end loop;
    return jsonb_build_object('records', v_result);
  end if;

  if p_action = 'finalize' then
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
      where k <> all(array['attendance_session_id'])) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if v_session.status <> 'draft' or (v_session.attendance_type = 'lecture' and v_lecture.status not in ('in_progress', 'completed')) then
      raise exception 'ATTENDANCE_SESSION_NOT_FINALIZABLE' using errcode = '23514';
    end if;
    perform e.id, a.id from public.student_batch_assignments a
    join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
    where a.institute_id = p_institute_id and a.batch_id = v_session.batch_id
      and a.start_date <= v_session.attendance_date and (a.end_date is null or a.end_date >= v_session.attendance_date)
      and coalesce(e.start_date, e.admission_date) <= v_session.attendance_date
    order by e.id, a.id for update of e, a;
    select count(*) into v_count from public.student_batch_assignments a
    join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
    where a.institute_id = p_institute_id and a.batch_id = v_session.batch_id
      and a.start_date <= v_session.attendance_date and (a.end_date is null or a.end_date >= v_session.attendance_date)
      and coalesce(e.start_date, e.admission_date) <= v_session.attendance_date;
    if v_count <> (select count(*) from public.academic_student_attendance a
      where a.institute_id = p_institute_id and a.attendance_session_id = v_session.id)
      or exists (
        select 1 from public.academic_student_attendance sa
        join public.student_batch_assignments ba on ba.institute_id = sa.institute_id and ba.id = sa.batch_assignment_id
        join public.student_enrollments e on e.institute_id = ba.institute_id and e.id = ba.enrollment_id
        where sa.institute_id = p_institute_id and sa.attendance_session_id = v_session.id
          and (ba.batch_id <> v_session.batch_id or ba.start_date > v_session.attendance_date
            or (ba.end_date is not null and ba.end_date < v_session.attendance_date)
            or coalesce(e.start_date, e.admission_date) > v_session.attendance_date)
      ) then
      raise exception 'ATTENDANCE_UNMARKED_ROSTER' using errcode = '23514';
    end if;
    v_before := to_jsonb(v_session);
    update public.academic_attendance_sessions set
      status = 'finalized', finalized_by = v_member, finalized_at = now(), updated_at = now()
    where institute_id = p_institute_id and id = v_session.id returning * into v_session;
    insert into public.academic_attendance_events(
      institute_id, attendance_session_id, actor_member_id, event_type, before_state, after_state
    ) values (p_institute_id, v_session.id, v_member, 'finalized', v_before, to_jsonb(v_session));
    return jsonb_build_object('session', to_jsonb(v_session));
  end if;

  if p_action = 'reopen' then
    v_reason := nullif(btrim(p_payload->>'reason'), '');
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
        where k <> all(array['attendance_session_id','reason']))
       or v_session.status <> 'finalized' or v_reason is null or char_length(v_reason) > 1000 then
      raise exception 'ATTENDANCE_REOPEN_NOT_ALLOWED' using errcode = '23514';
    end if;
    v_before := to_jsonb(v_session);
    update public.academic_attendance_sessions set
      status = 'draft', finalized_by = null, finalized_at = null, updated_at = now()
    where institute_id = p_institute_id and id = v_session.id returning * into v_session;
    insert into public.academic_attendance_events(
      institute_id, attendance_session_id, actor_member_id, event_type, reason, before_state, after_state
    ) values (p_institute_id, v_session.id, v_member, 'reopened', v_reason, v_before, to_jsonb(v_session));
    return jsonb_build_object('session', to_jsonb(v_session));
  end if;

  if p_action = 'correct' then
    begin v_record_id := (p_payload->>'record_id')::uuid;
    exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
    v_reason := nullif(btrim(p_payload->>'reason'), '');
    v_status := p_payload->>'status';
    if v_session.status <> 'finalized' or v_record_id is null or v_reason is null
       or char_length(v_reason) > 1000 or v_status not in ('present','absent','late','excused')
       or char_length(coalesce(p_payload->>'remarks', '')) > 1000
       or exists (select 1 from jsonb_object_keys(p_payload) k
         where k <> all(array['attendance_session_id','record_id','status','remarks','reason'])) then
      raise exception 'ATTENDANCE_CORRECTION_INVALID' using errcode = '22023';
    end if;
    select * into v_record from public.academic_student_attendance a
    where a.institute_id = p_institute_id and a.attendance_session_id = v_session.id and a.id = v_record_id for update;
    if not found then raise exception 'ATTENDANCE_RECORD_NOT_FOUND' using errcode = 'P0002'; end if;
    v_before := to_jsonb(v_record);
    update public.academic_student_attendance set status = v_status,
      remarks = nullif(btrim(p_payload->>'remarks'), ''), marked_by = v_member,
      marked_at = now(), updated_at = now()
    where institute_id = p_institute_id and id = v_record.id returning * into v_record;
    insert into public.academic_attendance_events(
      institute_id, attendance_session_id, attendance_record_id, actor_member_id,
      event_type, reason, before_state, after_state
    ) values (p_institute_id, v_session.id, v_record.id, v_member, 'student_corrected', v_reason, v_before, to_jsonb(v_record));
    return jsonb_build_object('record', to_jsonb(v_record));
  end if;

  raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
end;
$$;
revoke all on function public.manage_academic_lecture_attendance(uuid, text, jsonb) from public, anon;
grant execute on function public.manage_academic_lecture_attendance(uuid, text, jsonb) to authenticated;

create or replace function public.list_academic_attendance_roster(
  p_institute_id uuid, p_attendance_session_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_session public.academic_attendance_sessions; v_lecture public.academic_lectures; v_rows jsonb;
begin
  select * into v_session from public.academic_attendance_sessions s
  where s.institute_id = p_institute_id and s.id = p_attendance_session_id;
  if not found or not private.can_access_academic_attendance_session(p_institute_id, p_attendance_session_id) then
    raise exception 'ATTENDANCE_SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_lecture from public.academic_lectures l
  where l.institute_id = p_institute_id and l.id = v_session.lecture_id;
  select coalesce(jsonb_agg(jsonb_build_object(
    'batch_assignment_id', a.id, 'enrollment_id', e.id, 'student_id', s.id,
    'student_code', s.student_code, 'first_name', s.first_name, 'last_name', s.last_name,
    'photo_url', s.photo_url, 'roll_number', a.roll_number,
    'attendance', case when sa.id is null then null else jsonb_build_object(
      'id', sa.id, 'status', sa.status, 'remarks', sa.remarks, 'marked_by', sa.marked_by,
      'marked_at', sa.marked_at, 'updated_at', sa.updated_at
    ) end
  ) order by a.roll_number nulls last, s.first_name, s.last_name, s.id), '[]'::jsonb)
  into v_rows
  from public.student_batch_assignments a
  join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
  join public.students s on s.institute_id = e.institute_id and s.id = e.student_id
  left join public.academic_student_attendance sa
    on sa.institute_id = v_session.institute_id and sa.attendance_session_id = v_session.id and sa.batch_assignment_id = a.id
  where a.institute_id = p_institute_id and a.batch_id = v_session.batch_id
    and a.start_date <= v_session.attendance_date and (a.end_date is null or a.end_date >= v_session.attendance_date)
    and coalesce(e.start_date, e.admission_date) <= v_session.attendance_date
    and (not private.is_academic_professor_member(p_institute_id)
      or (v_session.attendance_type = 'lecture'
        and private.professor_has_lecture_attendance_scope(p_institute_id, v_lecture.id, v_session.attendance_date))
      or (v_session.attendance_type = 'daily'
        and private.professor_has_daily_attendance_scope(p_institute_id, v_session.batch_id, v_session.attendance_date)));
  return jsonb_build_object('session', to_jsonb(v_session), 'roster', v_rows, 'total', jsonb_array_length(v_rows));
end;
$$;
revoke all on function public.list_academic_attendance_roster(uuid, uuid) from public, anon;
grant execute on function public.list_academic_attendance_roster(uuid, uuid) to authenticated;

create or replace function public.list_academic_attendance_sessions_v2(
  p_institute_id uuid, p_batch_id uuid default null, p_subject_id uuid default null,
  p_from_date date default null, p_to_date date default null, p_status text default null,
  p_limit integer default 50, p_offset integer default 0, p_attendance_type text default null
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
  if p_limit < 1 or p_limit > 100 or p_offset < 0
     or (p_attendance_type is not null and p_attendance_type not in ('daily','lecture')) then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select count(*) into v_total
  from public.academic_attendance_sessions s
  join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  left join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
  where s.institute_id = p_institute_id
    and (p_attendance_type is null or s.attendance_type = p_attendance_type)
    and (p_batch_id is null or s.batch_id = p_batch_id)
    and (p_subject_id is null or l.subject_id = p_subject_id)
    and (p_from_date is null or s.attendance_date >= p_from_date)
    and (p_to_date is null or s.attendance_date <= p_to_date)
    and (p_status is null or s.status = p_status)
    and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
    and private.can_access_academic_attendance_session(p_institute_id, s.id);
  select coalesce(jsonb_agg(jsonb_build_object('session', q.session_json, 'lecture', q.lecture_json,
    'batch', jsonb_build_object('id', q.batch_id, 'name', q.batch_name))
    order by q.attendance_date desc, q.lecture_starts_at desc nulls last, q.session_id), '[]'::jsonb) into v_items
  from (
    select to_jsonb(s) session_json, to_jsonb(l) lecture_json, b.id batch_id, b.name batch_name,
      s.attendance_date, l.starts_at lecture_starts_at, s.id session_id
    from public.academic_attendance_sessions s
    join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
    left join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
    where s.institute_id = p_institute_id
      and (p_attendance_type is null or s.attendance_type = p_attendance_type)
      and (p_batch_id is null or s.batch_id = p_batch_id)
      and (p_subject_id is null or l.subject_id = p_subject_id)
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
      and (p_status is null or s.status = p_status)
      and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
      and private.can_access_academic_attendance_session(p_institute_id, s.id)
    order by s.attendance_date desc, l.starts_at desc nulls last, s.id
    limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('sessions', v_items, 'total', v_total);
end;
$$;
revoke all on function public.list_academic_attendance_sessions_v2(uuid, uuid, uuid, date, date, text, integer, integer, text) from public, anon;
grant execute on function public.list_academic_attendance_sessions_v2(uuid, uuid, uuid, date, date, text, integer, integer, text) to authenticated;

create or replace function public.get_student_academic_attendance_history(
  p_institute_id uuid, p_student_id uuid, p_attendance_type text default 'lecture',
  p_from_date date default null, p_to_date date default null, p_limit integer default 50, p_offset integer default 0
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
  if p_attendance_type not in ('daily','lecture') or p_limit < 1 or p_limit > 100 or p_offset < 0 then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select count(*) into v_total
  from public.academic_student_attendance a
  join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
  join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
  join public.student_enrollments e on e.institute_id = ba.institute_id and e.id = ba.enrollment_id
  join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
  where a.institute_id = p_institute_id and e.student_id = p_student_id
    and s.attendance_type = p_attendance_type and s.status = 'finalized'
    and (p_from_date is null or s.attendance_date >= p_from_date)
    and (p_to_date is null or s.attendance_date <= p_to_date)
    and private.has_branch_access(p_institute_id, b.branch_id)
    and private.can_access_academic_attendance_session(p_institute_id, s.id);
  select coalesce(jsonb_agg(jsonb_build_object(
    'attendance', q.attendance_json, 'session', q.session_json, 'lecture', q.lecture_json,
    'batch_assignment', q.assignment_json, 'batch', jsonb_build_object('id', q.batch_id, 'name', q.batch_name),
    'subject', case when q.subject_id is null then null else jsonb_build_object('id', q.subject_id, 'name', q.subject_name) end
  ) order by q.attendance_date desc, q.lecture_starts_at desc nulls last, q.attendance_id), '[]'::jsonb) into v_items
  from (
    select to_jsonb(a) attendance_json, to_jsonb(s) session_json, to_jsonb(l) lecture_json,
      to_jsonb(ba) assignment_json, b.id batch_id, b.name batch_name, l.subject_id, sub.name subject_name,
      s.attendance_date, l.starts_at lecture_starts_at, a.id attendance_id
    from public.academic_student_attendance a
    join public.academic_attendance_sessions s on s.institute_id = a.institute_id and s.id = a.attendance_session_id
    join public.student_batch_assignments ba on ba.institute_id = a.institute_id and ba.id = a.batch_assignment_id
    join public.student_enrollments e on e.institute_id = ba.institute_id and e.id = ba.enrollment_id
    join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
    left join public.academic_lectures l on l.institute_id = s.institute_id and l.id = s.lecture_id
    left join public.academic_subjects sub on sub.institute_id = l.institute_id and sub.id = l.subject_id
    where a.institute_id = p_institute_id and e.student_id = p_student_id
      and s.attendance_type = p_attendance_type and s.status = 'finalized'
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
      and private.has_branch_access(p_institute_id, b.branch_id)
      and private.can_access_academic_attendance_session(p_institute_id, s.id)
    order by s.attendance_date desc, l.starts_at desc nulls last, a.id
    limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('attendance', v_items, 'total', v_total);
end;
$$;
revoke all on function public.get_student_academic_attendance_history(uuid, uuid, text, date, date, integer, integer) from public, anon;
grant execute on function public.get_student_academic_attendance_history(uuid, uuid, text, date, date, integer, integer) to authenticated;

create or replace function public.get_academic_daily_attendance_summary(
  p_institute_id uuid, p_batch_id uuid default null,
  p_from_date date default null, p_to_date date default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not (private.has_institute_permission(p_institute_id, 'academic.attendance.read')
       or private.has_institute_permission(p_institute_id, 'academic.attendance.manage')
       or private.has_institute_permission(p_institute_id, 'academic.attendance.correct')) then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  with eligible as (
    select s.id session_id, s.batch_id
    from public.academic_attendance_sessions s
    join public.academic_batches b on b.institute_id = s.institute_id and b.id = s.batch_id
    where s.institute_id = p_institute_id and s.attendance_type = 'daily' and s.status = 'finalized'
      and (p_batch_id is null or s.batch_id = p_batch_id)
      and (p_from_date is null or s.attendance_date >= p_from_date)
      and (p_to_date is null or s.attendance_date <= p_to_date)
      and b.branch_id in (select private.authorized_branch_ids(p_institute_id))
      and private.can_access_academic_attendance_session(p_institute_id, s.id)
  ), counts as (
    select count(a.id) filter (where a.status = 'present') present_count,
      count(a.id) filter (where a.status = 'late') late_count,
      count(a.id) filter (where a.status = 'absent') absent_count,
      count(a.id) filter (where a.status = 'excused') excused_count
    from eligible e left join public.academic_student_attendance a
      on a.institute_id = p_institute_id and a.attendance_session_id = e.session_id
  )
  select jsonb_build_object(
    'attendance_type', 'daily', 'sessions', (select count(*) from eligible),
    'present', coalesce(present_count, 0), 'late', coalesce(late_count, 0),
    'absent', coalesce(absent_count, 0), 'excused', coalesce(excused_count, 0),
    'attended', coalesce(present_count + late_count, 0),
    'eligible_marks', coalesce(present_count + late_count + absent_count, 0),
    'attendance_percentage', case when coalesce(present_count + late_count + absent_count, 0) = 0 then null
      else round(100.0 * (present_count + late_count) / (present_count + late_count + absent_count), 2) end
  ) into v_result from counts;
  return v_result;
end;
$$;
revoke all on function public.get_academic_daily_attendance_summary(uuid, uuid, date, date) from public, anon;
grant execute on function public.get_academic_daily_attendance_summary(uuid, uuid, date, date) to authenticated;
