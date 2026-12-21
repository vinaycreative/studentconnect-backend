-- PostgreSQL does not define min(uuid); select the sole distinct frozen roster
-- batch assignment and reject ambiguous enrollment-to-paper snapshots.
create or replace function public.start_student_competitive_exam_attempt(
  p_institute_id uuid, p_exam_id uuid, p_student_id uuid, p_enrollment_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_exam public.academic_exams%rowtype;
  v_enrollment public.student_enrollments%rowtype;
  v_assignment_id uuid;
  v_assignment_count integer;
  v_attempt public.academic_exam_attempts%rowtype;
  v_question_order uuid[];
  v_option_order jsonb := '{}'::jsonb;
  v_question record;
  v_options uuid[];
  v_now timestamptz := clock_timestamp();
  v_deadline timestamptz;
  v_count integer;
  v_number integer;
begin
  select * into v_exam from public.academic_exams e
  where e.institute_id = p_institute_id and e.id = p_exam_id for update;
  if not found or v_exam.delivery_mode <> 'online' or v_exam.purpose <> 'competitive'
    or v_exam.status = 'draft' then raise exception 'COMPETITIVE_EXAM_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_exam.status = 'cancelled' then raise exception 'EXAM_CANCELLED' using errcode = '55000'; end if;
  if v_exam.status not in ('scheduled', 'in_progress') then raise exception 'EXAM_NOT_AVAILABLE' using errcode = '55000'; end if;
  if v_exam.availability_starts_at is null or v_exam.availability_ends_at is null
    or v_now < v_exam.availability_starts_at or v_now >= v_exam.availability_ends_at then
    raise exception 'EXAM_NOT_AVAILABLE' using errcode = '55000';
  end if;
  select * into v_enrollment from public.student_enrollments e
  where e.institute_id = p_institute_id and e.id = p_enrollment_id and e.student_id = p_student_id
    and e.status in ('active', 'on_hold') for update;
  if not found then raise exception 'EXAM_ENROLLMENT_NOT_ELIGIBLE' using errcode = '42501'; end if;
  select (array_agg(distinct r.batch_assignment_id))[1], count(distinct r.batch_assignment_id)::integer
    into v_assignment_id, v_assignment_count
  from public.academic_student_exam_results r
  join public.academic_exam_subjects p on p.institute_id = r.institute_id and p.id = r.exam_subject_id
  where r.institute_id = p_institute_id and p.exam_id = p_exam_id and r.enrollment_id = p_enrollment_id;
  if v_assignment_id is null or v_assignment_count <> 1 or exists (
    select 1 from public.academic_student_exam_results r
    join public.academic_exam_subjects p on p.institute_id = r.institute_id and p.id = r.exam_subject_id
    where r.institute_id = p_institute_id and p.exam_id = p_exam_id and r.enrollment_id = p_enrollment_id
      and (r.attendance_status <> 'pending' or r.marks_obtained is not null)
  ) then raise exception 'EXAM_ENROLLMENT_NOT_ELIGIBLE' using errcode = '42501'; end if;
  if exists (select 1 from public.academic_exam_attempts a where a.institute_id = p_institute_id
      and a.exam_id = p_exam_id and a.enrollment_id = p_enrollment_id and a.status = 'in_progress') then
    select * into v_attempt from public.academic_exam_attempts a where a.institute_id = p_institute_id
      and a.exam_id = p_exam_id and a.enrollment_id = p_enrollment_id and a.status = 'in_progress' for update;
    if v_attempt.deadline_at is not null and v_attempt.deadline_at <= v_now then
      perform private.finalize_competitive_attempt(p_institute_id, v_attempt.id, p_student_id, true);
    else
      return jsonb_build_object('attempt_id', v_attempt.id, 'status', v_attempt.status, 'replayed', true);
    end if;
  end if;
  select count(*)::integer, coalesce(max(a.attempt_number), 0)::integer into v_count, v_number
  from public.academic_exam_attempts a where a.institute_id = p_institute_id
    and a.exam_id = p_exam_id and a.enrollment_id = p_enrollment_id and a.status <> 'invalidated';
  if v_exam.max_attempts > 0 and v_count >= v_exam.max_attempts then
    raise exception 'EXAM_ATTEMPT_LIMIT_REACHED' using errcode = '55000';
  end if;
  select array_agg(s.id order by case when v_exam.shuffle_questions then random() else s.question_order end)
    into v_question_order
  from public.academic_exam_question_snapshots s
  where s.institute_id = p_institute_id and s.exam_id = p_exam_id;
  if coalesce(cardinality(v_question_order), 0) = 0 then raise exception 'EXAM_QUESTIONS_REQUIRED' using errcode = '23514'; end if;
  for v_question in select s.id, s.options from public.academic_exam_question_snapshots s
    where s.institute_id = p_institute_id and s.exam_id = p_exam_id loop
    if v_exam.shuffle_options then
      select array_agg((item->>'id')::uuid order by random()) into v_options from jsonb_array_elements(v_question.options) item;
    else
      select array_agg((item->>'id')::uuid) into v_options from jsonb_array_elements(v_question.options) item;
    end if;
    v_option_order := v_option_order || jsonb_build_object(v_question.id::text, to_jsonb(coalesce(v_options, '{}'::uuid[])));
  end loop;
  v_deadline := least(v_now + make_interval(mins => coalesce(v_exam.duration_minutes,
      greatest(1, ceil(extract(epoch from (v_exam.availability_ends_at - v_now)) / 60)::integer))),
    v_exam.availability_ends_at);
  insert into public.academic_exam_attempts(institute_id, exam_id, enrollment_id, student_id,
      batch_assignment_id, attempt_number, status, started_at, deadline_at, question_order, option_order, total_questions)
  values (p_institute_id, p_exam_id, p_enrollment_id, p_student_id, v_assignment_id, v_number + 1,
      'in_progress', v_now, v_deadline, v_question_order, v_option_order, cardinality(v_question_order))
  returning * into v_attempt;
  return jsonb_build_object('attempt_id', v_attempt.id, 'status', v_attempt.status, 'replayed', false);
end;
$$;

revoke all on function public.start_student_competitive_exam_attempt(uuid,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.start_student_competitive_exam_attempt(uuid,uuid,uuid,uuid) to service_role;
