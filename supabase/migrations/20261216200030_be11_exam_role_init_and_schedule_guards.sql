-- BE-11 follow-up hardening:
-- 1. Ensure newly registered institutes receive default academic.exams.* role grants.
-- 2. Re-validate paper schedules against the exam date range in institute timezone at schedule time.
-- 3. Reject explicit blank/null required fields on update and malformed subject_id values in papers.

alter function private.initialize_institute_roles(uuid)
  rename to initialize_institute_roles_be11_base;

create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  v_result := private.initialize_institute_roles_be11_base(p_institute_id);

  insert into public.institute_role_permissions(institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
  from public.institute_roles r
  join public.institute_permissions p on
    (r.system_key in ('administrator', 'professor') and p.key in ('academic.exams.read', 'academic.exams.manage'))
    or (r.system_key in ('receptionist', 'accountant', 'counselor') and p.key = 'academic.exams.read')
  where r.institute_id = p_institute_id
  on conflict (role_id, permission_id) do nothing;

  return v_result;
end;
$$;

revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
revoke all on function private.initialize_institute_roles_be11_base(uuid) from public, anon, authenticated;
grant execute on function private.initialize_institute_roles(uuid) to service_role;

create or replace function public.manage_academic_exam(
  p_institute_id uuid,
  p_action text,
  p_exam_id uuid default null,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_exam public.academic_exams%rowtype;
  v_subject jsonb;
  v_subject_id uuid;
  v_batch uuid;
  v_count integer;
  v_total integer;
  v_timezone text;
  v_name text;
  v_type text;
  v_start date;
  v_end date;
  v_status text;
  v_sort_order integer;
begin
  if p_institute_id not in (select private.user_institute_ids()) then
    raise exception 'INSTITUTE_ACCESS_DENIED' using errcode = '42501';
  end if;
  if not private.has_institute_permission(p_institute_id, 'academic.exams.manage') then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  v_member := private.current_institute_member_id(p_institute_id);
  select i.timezone into v_timezone from public.institutes i where i.id = p_institute_id;
  if v_timezone is null then
    raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_action = 'create' then
    if exists (
      select 1 from jsonb_object_keys(p_payload) as keys(key)
      where key not in ('name', 'description', 'exam_type', 'start_date', 'end_date')
    ) then
      raise exception 'EXAM_FIELDS_INVALID' using errcode = '22023';
    end if;
    v_name := nullif(btrim(p_payload->>'name'), '');
    v_type := p_payload->>'exam_type';
    if v_name is null or char_length(v_name) > 200 then
      raise exception 'EXAM_NAME_INVALID' using errcode = '22023';
    end if;
    if v_type is null or v_type not in ('unit_test', 'monthly_test', 'mock_test', 'midterm', 'final', 'other') then
      raise exception 'EXAM_TYPE_INVALID' using errcode = '22023';
    end if;
    if p_payload->>'start_date' is null or p_payload->>'end_date' is null then
      raise exception 'EXAM_DATE_RANGE_INVALID' using errcode = '22023';
    end if;
    v_start := (p_payload->>'start_date')::date;
    v_end := (p_payload->>'end_date')::date;
    if v_end < v_start then
      raise exception 'EXAM_DATE_RANGE_INVALID' using errcode = '22023';
    end if;

    insert into public.academic_exams(institute_id, name, description, exam_type, start_date, end_date, created_by)
    values (p_institute_id, v_name, nullif(btrim(p_payload->>'description'), ''), v_type, v_start, v_end, v_member)
    returning * into v_exam;

    return jsonb_build_object('exam_id', v_exam.id, 'status', v_exam.status);
  end if;

  select * into v_exam
  from public.academic_exams e
  where e.institute_id = p_institute_id and e.id = p_exam_id
  for update;

  if not found then
    raise exception 'EXAM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not private.can_manage_academic_exam(p_institute_id, p_exam_id) then
    raise exception 'EXAM_SCOPE_DENIED' using errcode = '42501';
  end if;

  if p_action = 'update' then
    if v_exam.status <> 'draft' then
      raise exception 'EXAM_IMMUTABLE' using errcode = '55000';
    end if;
    if p_payload = '{}'::jsonb or exists (
      select 1 from jsonb_object_keys(p_payload) as keys(key)
      where key not in ('name', 'description', 'exam_type', 'start_date', 'end_date')
    ) then
      raise exception 'EXAM_FIELDS_INVALID' using errcode = '22023';
    end if;

    if p_payload ? 'name' then
      v_name := nullif(btrim(p_payload->>'name'), '');
      if v_name is null or char_length(v_name) > 200 then
        raise exception 'EXAM_NAME_INVALID' using errcode = '22023';
      end if;
    else
      v_name := v_exam.name;
    end if;

    if p_payload ? 'exam_type' then
      v_type := p_payload->>'exam_type';
      if v_type is null or v_type not in ('unit_test', 'monthly_test', 'mock_test', 'midterm', 'final', 'other') then
        raise exception 'EXAM_TYPE_INVALID' using errcode = '22023';
      end if;
    else
      v_type := v_exam.exam_type;
    end if;

    if p_payload ? 'start_date' then
      if p_payload->>'start_date' is null then
        raise exception 'EXAM_DATE_RANGE_INVALID' using errcode = '22023';
      end if;
      v_start := (p_payload->>'start_date')::date;
    else
      v_start := v_exam.start_date;
    end if;

    if p_payload ? 'end_date' then
      if p_payload->>'end_date' is null then
        raise exception 'EXAM_DATE_RANGE_INVALID' using errcode = '22023';
      end if;
      v_end := (p_payload->>'end_date')::date;
    else
      v_end := v_exam.end_date;
    end if;

    if v_end < v_start then
      raise exception 'EXAM_DATE_RANGE_INVALID' using errcode = '22023';
    end if;

    update public.academic_exams
    set
      name = v_name,
      description = case when p_payload ? 'description' then nullif(btrim(p_payload->>'description'), '') else description end,
      exam_type = v_type,
      start_date = v_start,
      end_date = v_end
    where institute_id = p_institute_id and id = p_exam_id;

    return jsonb_build_object('exam_id', p_exam_id, 'status', 'draft');

  elsif p_action = 'batches' then
    if v_exam.status <> 'draft' then
      raise exception 'EXAM_IMMUTABLE' using errcode = '55000';
    end if;
    if exists (select 1 from jsonb_object_keys(p_payload) as keys(key) where key <> 'batches') then
      raise exception 'EXAM_BATCHES_INVALID' using errcode = '22023';
    end if;
    if coalesce(jsonb_typeof(p_payload->'batches'), 'null') <> 'array' then
      raise exception 'EXAM_BATCHES_INVALID' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements_text(p_payload->'batches') b(value)
      where value !~* '^[0-9a-f-]{36}$'
    ) then
      raise exception 'EXAM_BATCHES_INVALID' using errcode = '22023';
    end if;

    select count(*), count(distinct value::uuid)
    into v_total, v_count
    from jsonb_array_elements_text(p_payload->'batches') b(value);

    if v_count <> v_total then
      raise exception 'DUPLICATE_EXAM_BATCH' using errcode = '23505';
    end if;

    delete from public.academic_exam_batches
    where institute_id = p_institute_id and exam_id = p_exam_id;

    for v_batch in
      select value::uuid from jsonb_array_elements_text(p_payload->'batches') b(value)
    loop
      if not exists (
        select 1
        from public.academic_batches b
        join public.academic_courses c on c.institute_id = b.institute_id and c.id = b.course_id
        where b.institute_id = p_institute_id
          and b.id = v_batch
          and b.status in ('upcoming', 'active')
          and c.status = 'active'
          and (
            c.branch_availability_type = 'all'
            or exists (
              select 1 from public.academic_course_branches cb
              where cb.institute_id = b.institute_id and cb.course_id = b.course_id and cb.branch_id = b.branch_id
            )
          )
      ) then
        raise exception 'EXAM_BATCH_INVALID' using errcode = '23514';
      end if;

      if not (
        private.actor_has_all_branch_access(p_institute_id)
        or private.has_branch_access(
          p_institute_id,
          (select b.branch_id from public.academic_batches b where b.institute_id = p_institute_id and b.id = v_batch)
        )
      ) then
        raise exception 'BRANCH_ACCESS_DENIED' using errcode = '42501';
      end if;

      if not private.is_institute_owner(p_institute_id)
        and not exists (
          select 1
          from public.institute_member_roles mr
          join public.institute_roles r on r.institute_id = mr.institute_id and r.id = mr.role_id
          where mr.institute_id = p_institute_id and mr.member_id = v_member and r.system_key = 'administrator'
        )
        and exists (
          select 1 from public.institute_professors p
          where p.institute_id = p_institute_id and p.member_id = v_member and p.status = 'active'
        )
        and not exists (
          select 1
          from public.academic_professor_batch_assignments pa
          join public.institute_professors p on p.institute_id = pa.institute_id and p.id = pa.professor_id
          where pa.institute_id = p_institute_id
            and pa.batch_id = v_batch
            and p.member_id = v_member
            and pa.status = 'active'
            and pa.start_date <= v_exam.end_date
            and (pa.end_date is null or pa.end_date >= v_exam.start_date)
        )
      then
        raise exception 'PROFESSOR_BATCH_SCOPE_DENIED' using errcode = '42501';
      end if;

      insert into public.academic_exam_batches(institute_id, exam_id, batch_id)
      values (p_institute_id, p_exam_id, v_batch);
    end loop;

    return jsonb_build_object('exam_id', p_exam_id, 'batch_count', v_count);

  elsif p_action = 'papers' then
    if v_exam.status <> 'draft' then
      raise exception 'EXAM_IMMUTABLE' using errcode = '55000';
    end if;
    if exists (select 1 from jsonb_object_keys(p_payload) as keys(key) where key <> 'papers') then
      raise exception 'EXAM_PAPERS_INVALID' using errcode = '22023';
    end if;
    if coalesce(jsonb_typeof(p_payload->'papers'), 'null') <> 'array' then
      raise exception 'EXAM_PAPERS_INVALID' using errcode = '22023';
    end if;
    if jsonb_array_length(p_payload->'papers') > 100 then
      raise exception 'EXAM_PAPERS_INVALID' using errcode = '22023';
    end if;

    delete from public.academic_exam_subjects
    where institute_id = p_institute_id and exam_id = p_exam_id;

    for v_subject in select value from jsonb_array_elements(p_payload->'papers') loop
      if nullif(btrim(v_subject->>'title'), '') is null or char_length(btrim(v_subject->>'title')) > 200 then
        raise exception 'EXAM_PAPER_TITLE_INVALID' using errcode = '22023';
      end if;
      if coalesce((v_subject->>'max_marks')::numeric, 0) <= 0 or coalesce((v_subject->>'max_marks')::numeric, 0) > 999999.99 then
        raise exception 'EXAM_MARKS_INVALID' using errcode = '22023';
      end if;
      if v_subject ? 'passing_marks'
        and v_subject->>'passing_marks' is not null
        and ((v_subject->>'passing_marks')::numeric < 0 or (v_subject->>'passing_marks')::numeric > (v_subject->>'max_marks')::numeric)
      then
        raise exception 'EXAM_MARKS_INVALID' using errcode = '22023';
      end if;
      if (v_subject->>'starts_at' is null) <> (v_subject->>'ends_at' is null) then
        raise exception 'EXAM_PAPER_TIME_REQUIRED' using errcode = '22023';
      end if;
      if v_subject->>'starts_at' is not null then
        if (v_subject->>'ends_at')::timestamptz <= (v_subject->>'starts_at')::timestamptz then
          raise exception 'EXAM_PAPER_TIME_INVALID' using errcode = '22023';
        end if;
        if ((v_subject->>'starts_at')::timestamptz at time zone v_timezone)::date not between v_exam.start_date and v_exam.end_date
          or ((v_subject->>'ends_at')::timestamptz at time zone v_timezone)::date not between v_exam.start_date and v_exam.end_date
        then
          raise exception 'EXAM_PAPER_OUTSIDE_PERIOD' using errcode = '22023';
        end if;
      end if;

      v_subject_id := null;
      if v_subject ? 'subject_id' and v_subject->>'subject_id' is not null then
        if v_subject->>'subject_id' !~* '^[0-9a-f-]{36}$' then
          raise exception 'EXAM_SUBJECT_INVALID' using errcode = '22023';
        end if;
        v_subject_id := (v_subject->>'subject_id')::uuid;
        if not exists (
          select 1 from public.academic_subjects s
          where s.institute_id = p_institute_id and s.id = v_subject_id and s.status = 'active'
        ) then
          raise exception 'EXAM_SUBJECT_INVALID' using errcode = '23514';
        end if;
        if exists (
          select 1
          from public.academic_exam_batches eb
          join public.academic_batches b on b.institute_id = eb.institute_id and b.id = eb.batch_id
          where eb.institute_id = p_institute_id
            and eb.exam_id = p_exam_id
            and not exists (
              select 1 from public.academic_course_subjects cs
              where cs.institute_id = p_institute_id and cs.course_id = b.course_id and cs.subject_id = v_subject_id
            )
        ) then
          raise exception 'EXAM_SUBJECT_COURSE_MISMATCH' using errcode = '23514';
        end if;
      end if;

      v_sort_order := coalesce((v_subject->>'sort_order')::integer, 0);
      if v_sort_order < 0 then
        raise exception 'INVALID_SORT_ORDER' using errcode = '22023';
      end if;

      insert into public.academic_exam_subjects(
        institute_id, exam_id, subject_id, title, max_marks, passing_marks, starts_at, ends_at, instructions, sort_order
      )
      values (
        p_institute_id,
        p_exam_id,
        v_subject_id,
        btrim(v_subject->>'title'),
        (v_subject->>'max_marks')::numeric,
        nullif(v_subject->>'passing_marks', '')::numeric,
        nullif(v_subject->>'starts_at', '')::timestamptz,
        nullif(v_subject->>'ends_at', '')::timestamptz,
        nullif(btrim(v_subject->>'instructions'), ''),
        v_sort_order
      );
    end loop;

    return jsonb_build_object('exam_id', p_exam_id, 'paper_count', jsonb_array_length(p_payload->'papers'));

  elsif p_action = 'schedule' then
    if v_exam.status <> 'draft' then
      raise exception 'EXAM_TRANSITION_INVALID' using errcode = '55000';
    end if;
    if exists (
      select 1
      from public.academic_exam_batches eb
      join public.academic_batches b on b.institute_id = eb.institute_id and b.id = eb.batch_id
      join public.academic_courses c on c.institute_id = b.institute_id and c.id = b.course_id
      where eb.institute_id = p_institute_id
        and eb.exam_id = p_exam_id
        and (
          b.status not in ('upcoming', 'active')
          or c.status <> 'active'
          or (
            c.branch_availability_type = 'selected'
            and not exists (
              select 1 from public.academic_course_branches cb
              where cb.institute_id = b.institute_id and cb.course_id = b.course_id and cb.branch_id = b.branch_id
            )
          )
        )
    ) then
      raise exception 'EXAM_BATCH_INVALID' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.academic_exam_batches eb
      where eb.institute_id = p_institute_id and eb.exam_id = p_exam_id
    ) then
      raise exception 'EXAM_BATCHES_REQUIRED' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.academic_exam_subjects s
      where s.institute_id = p_institute_id and s.exam_id = p_exam_id
    ) then
      raise exception 'EXAM_PAPERS_REQUIRED' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.academic_exam_subjects s
      where s.institute_id = p_institute_id and s.exam_id = p_exam_id and (s.starts_at is null or s.ends_at is null)
    ) then
      raise exception 'EXAM_PAPER_TIME_REQUIRED' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.academic_exam_subjects s
      where s.institute_id = p_institute_id
        and s.exam_id = p_exam_id
        and (
          (s.starts_at at time zone v_timezone)::date not between v_exam.start_date and v_exam.end_date
          or (s.ends_at at time zone v_timezone)::date not between v_exam.start_date and v_exam.end_date
        )
    ) then
      raise exception 'EXAM_PAPER_OUTSIDE_PERIOD' using errcode = '23514';
    end if;
    if exists (
      select 1
      from public.academic_exam_subjects s
      join public.academic_exam_batches eb on eb.institute_id = s.institute_id and eb.exam_id = s.exam_id
      join public.academic_batches b on b.institute_id = eb.institute_id and b.id = eb.batch_id
      where s.institute_id = p_institute_id
        and s.exam_id = p_exam_id
        and s.subject_id is not null
        and not exists (
          select 1 from public.academic_course_subjects cs
          where cs.institute_id = p_institute_id and cs.course_id = b.course_id and cs.subject_id = s.subject_id
        )
    ) then
      raise exception 'EXAM_SUBJECT_COURSE_MISMATCH' using errcode = '23514';
    end if;
    if exists (
      select 1
      from public.academic_exam_subjects s
      join public.academic_subjects a on a.institute_id = s.institute_id and a.id = s.subject_id
      where s.institute_id = p_institute_id and s.exam_id = p_exam_id and s.subject_id is not null and a.status <> 'active'
    ) then
      raise exception 'EXAM_SUBJECT_INVALID' using errcode = '23514';
    end if;

    insert into public.academic_student_exam_results(institute_id, exam_subject_id, enrollment_id, batch_assignment_id)
    select p_institute_id, s.id, eligible.enrollment_id, eligible.assignment_id
    from public.academic_exam_subjects s
    cross join lateral (
      select distinct on (e.id) e.id as enrollment_id, a.id as assignment_id
      from public.academic_exam_batches eb
      join public.academic_batches b on b.institute_id = eb.institute_id and b.id = eb.batch_id
      join public.student_batch_assignments a on a.institute_id = eb.institute_id and a.batch_id = b.id
      join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
      where eb.institute_id = p_institute_id
        and eb.exam_id = p_exam_id
        and e.course_id = b.course_id
        and e.status in ('active', 'on_hold')
        and a.start_date <= ((s.starts_at at time zone v_timezone)::date)
        and (a.end_date is null or a.end_date >= ((s.starts_at at time zone v_timezone)::date))
      order by e.id, a.start_date desc, a.id
    ) eligible
    where s.institute_id = p_institute_id and s.exam_id = p_exam_id
    on conflict (exam_subject_id, enrollment_id) do nothing;

    update public.academic_exams
    set status = 'scheduled', scheduled_at = now(), scheduled_by = v_member
    where institute_id = p_institute_id and id = p_exam_id
    returning * into v_exam;

    return jsonb_build_object(
      'exam_id', p_exam_id,
      'status', v_exam.status,
      'scheduled_at', v_exam.scheduled_at,
      'eligible_students', (
        select count(distinct r.enrollment_id)
        from public.academic_student_exam_results r
        join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
        where r.institute_id = p_institute_id and s.exam_id = p_exam_id
      )
    );

  elsif p_action in ('start', 'complete', 'cancel') then
    if p_action = 'start' then
      v_status := 'in_progress';
      if v_exam.status <> 'scheduled' then
        raise exception 'EXAM_TRANSITION_INVALID' using errcode = '55000';
      end if;
      update public.academic_exams
      set status = v_status, started_at = now(), started_by = v_member
      where institute_id = p_institute_id and id = p_exam_id;
    elsif p_action = 'complete' then
      v_status := 'completed';
      if v_exam.status <> 'in_progress' then
        raise exception 'EXAM_TRANSITION_INVALID' using errcode = '55000';
      end if;
      update public.academic_exams
      set status = v_status, completed_at = now(), completed_by = v_member
      where institute_id = p_institute_id and id = p_exam_id;
    else
      if v_exam.status not in ('draft', 'scheduled', 'in_progress') then
        raise exception 'EXAM_TRANSITION_INVALID' using errcode = '55000';
      end if;
      update public.academic_exams
      set
        status = 'cancelled',
        cancelled_at = now(),
        cancelled_by = v_member,
        cancellation_reason = nullif(btrim(p_payload->>'reason'), '')
      where institute_id = p_institute_id and id = p_exam_id;
    end if;

    return jsonb_build_object(
      'exam_id', p_exam_id,
      'status', (select e.status from public.academic_exams e where e.institute_id = p_institute_id and e.id = p_exam_id)
    );
  else
    raise exception 'EXAM_ACTION_INVALID' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.manage_academic_exam(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.manage_academic_exam(uuid, text, uuid, jsonb) to authenticated;
