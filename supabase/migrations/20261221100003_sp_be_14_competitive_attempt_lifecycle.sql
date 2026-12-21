-- SP-BE-14: student competitive attempt lifecycle, automatic finalization,
-- and idempotent integration with the existing official examination results.

create extension if not exists pg_cron with schema pg_catalog;

-- Preserve authenticated own-row reads, but make all writes go through the
-- service-role RPC boundary after student context authorization.
revoke insert, update, delete on public.academic_exam_attempts,
  public.academic_exam_attempt_answers from anon, authenticated;
grant select on public.academic_exam_attempts,
  public.academic_exam_attempt_answers to authenticated;

alter table public.academic_student_exam_results
  add column source_attempt_id uuid;
alter table public.academic_student_exam_results
  add constraint fk_exam_result_source_attempt
  foreign key (institute_id, source_attempt_id)
  references public.academic_exam_attempts(institute_id, id) on delete restrict;
create unique index uq_exam_result_source_attempt_paper
  on public.academic_student_exam_results(source_attempt_id, exam_subject_id)
  where source_attempt_id is not null;

alter table public.academic_student_exam_results
  drop constraint chk_academic_student_exam_results_marks;
alter table public.academic_student_exam_results
  add constraint chk_academic_student_exam_results_marks
  check (marks_obtained is null or marks_obtained <= 999999.99);

alter table public.academic_exam_result_events
  alter column actor_member_id drop not null;
alter table public.academic_exam_result_events
  drop constraint chk_academic_exam_result_events_type;
alter table public.academic_exam_result_events
  add constraint chk_academic_exam_result_events_type
  check (event_type in ('marks_entered', 'reviewed', 'corrected', 'published', 'attempt_evaluated'));
alter table public.academic_exam_result_events
  add constraint chk_academic_exam_result_events_actor
  check ((event_type = 'attempt_evaluated' and actor_member_id is null)
    or (event_type <> 'attempt_evaluated' and actor_member_id is not null));

create or replace function private.finalize_competitive_attempt(
  p_institute_id uuid,
  p_attempt_id uuid,
  p_student_id uuid,
  p_expired boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_attempt public.academic_exam_attempts%rowtype;
  v_exam public.academic_exams%rowtype;
  v_question public.academic_exam_question_snapshots%rowtype;
  v_answer public.academic_exam_attempt_answers%rowtype;
  v_result public.academic_student_exam_results%rowtype;
  v_correct boolean;
  v_status text;
  v_awarded numeric(10,2);
  v_total numeric(10,2) := 0;
  v_maximum numeric(10,2) := 0;
  v_positive numeric(10,2) := 0;
  v_negative numeric(10,2) := 0;
  v_attempted integer := 0;
  v_correct_count integer := 0;
  v_incorrect_count integer := 0;
  v_unanswered integer := 0;
  v_paper_total numeric(10,2);
  v_before jsonb;
  v_after jsonb;
  v_expired boolean := p_expired;
begin
  select * into v_attempt from public.academic_exam_attempts a
  where a.institute_id = p_institute_id and a.id = p_attempt_id
    and (p_student_id is null or a.student_id = p_student_id)
  for update;
  if not found then raise exception 'ATTEMPT_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.status = 'invalidated' then raise exception 'ATTEMPT_INVALIDATED' using errcode = '55000'; end if;
  if v_attempt.status in ('evaluated', 'expired') and v_attempt.evaluated_at is not null then
    return jsonb_build_object('attempt_id', v_attempt.id, 'status', v_attempt.status,
      'obtained_marks', v_attempt.obtained_marks, 'maximum_marks', v_attempt.maximum_marks,
      'percentage', v_attempt.percentage, 'evaluated_at', v_attempt.evaluated_at, 'replayed', true);
  end if;
  if v_attempt.status <> 'in_progress' then raise exception 'ATTEMPT_NOT_ACTIVE' using errcode = '55000'; end if;
  if v_attempt.deadline_at is not null and v_attempt.deadline_at <= clock_timestamp() then v_expired := true; end if;
  if not v_expired and p_expired then raise exception 'ATTEMPT_NOT_EXPIRED' using errcode = '55000'; end if;

  select * into v_exam from public.academic_exams e
  where e.institute_id = p_institute_id and e.id = v_attempt.exam_id;
  if not found or v_exam.delivery_mode <> 'online' or v_exam.purpose <> 'competitive' then
    raise exception 'COMPETITIVE_EXAM_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into public.academic_exam_attempt_answers(institute_id, attempt_id, question_snapshot_id, selected_option_ids)
  select p_institute_id, v_attempt.id, s.id, '{}'::uuid[]
  from public.academic_exam_question_snapshots s
  where s.institute_id = p_institute_id and s.exam_id = v_attempt.exam_id
    and s.id = any(v_attempt.question_order)
  on conflict (attempt_id, question_snapshot_id) do nothing;

  for v_question in
    select s.* from public.academic_exam_question_snapshots s
    where s.institute_id = p_institute_id and s.exam_id = v_attempt.exam_id
      and s.id = any(v_attempt.question_order)
  loop
    select * into v_answer from public.academic_exam_attempt_answers a
    where a.institute_id = p_institute_id and a.attempt_id = v_attempt.id
      and a.question_snapshot_id = v_question.id for update;
    v_correct := cardinality(v_answer.selected_option_ids) = cardinality(v_question.correct_option_ids)
      and v_answer.selected_option_ids @> v_question.correct_option_ids
      and v_question.correct_option_ids @> v_answer.selected_option_ids;
    if cardinality(v_answer.selected_option_ids) = 0 then
      v_status := 'unanswered'; v_awarded := 0; v_unanswered := v_unanswered + 1;
    elsif v_correct then
      v_status := 'correct'; v_awarded := v_question.marks;
      v_correct_count := v_correct_count + 1; v_attempted := v_attempted + 1;
      v_positive := v_positive + v_question.marks;
    else
      v_status := 'incorrect'; v_awarded := -v_question.negative_marks;
      v_incorrect_count := v_incorrect_count + 1; v_attempted := v_attempted + 1;
      v_negative := v_negative + v_question.negative_marks;
    end if;
    v_total := v_total + v_awarded;
    v_maximum := v_maximum + v_question.marks;
    update public.academic_exam_attempt_answers
      set evaluation_status = v_status, awarded_marks = v_awarded
      where id = v_answer.id;
  end loop;

  -- Existing BE-11 schedule rows remain the official per-paper result records.
  for v_result in
    select r.* from public.academic_student_exam_results r
    join public.academic_exam_subjects p on p.institute_id = r.institute_id and p.id = r.exam_subject_id
    where r.institute_id = p_institute_id and r.enrollment_id = v_attempt.enrollment_id
      and p.exam_id = v_attempt.exam_id
    for update of r
  loop
    select coalesce(sum(a.awarded_marks), 0) into v_paper_total
    from public.academic_exam_attempt_answers a
    join public.academic_exam_question_snapshots s on s.institute_id = a.institute_id and s.id = a.question_snapshot_id
    where a.institute_id = p_institute_id and a.attempt_id = v_attempt.id
      and s.exam_subject_id = v_result.exam_subject_id;
    v_before := jsonb_build_object('attendance_status', v_result.attendance_status,
      'marks_obtained', v_result.marks_obtained, 'source_attempt_id', v_result.source_attempt_id);
    update public.academic_student_exam_results
      set attendance_status = 'present', marks_obtained = v_paper_total,
          source_attempt_id = v_attempt.id, entered_by = null, reviewed_by = null, reviewed_at = null
      where institute_id = p_institute_id and id = v_result.id
      returning * into v_result;
    v_after := jsonb_build_object('attendance_status', v_result.attendance_status,
      'marks_obtained', v_result.marks_obtained, 'source_attempt_id', v_result.source_attempt_id);
    insert into public.academic_exam_result_events(
      institute_id, exam_id, result_id, event_type, previous_state, new_state, actor_member_id
    ) values (p_institute_id, v_attempt.exam_id, v_result.id, 'attempt_evaluated', v_before, v_after, null);
  end loop;

  update public.academic_exam_attempts
    set status = case when v_expired then 'expired' else 'evaluated' end,
        submitted_at = coalesce(submitted_at, clock_timestamp()), evaluated_at = clock_timestamp(),
        total_questions = cardinality(question_order), attempted_questions = v_attempted,
        correct_answers = v_correct_count, incorrect_answers = v_incorrect_count,
        unanswered_questions = v_unanswered, maximum_marks = v_maximum,
        positive_marks = v_positive, negative_marks = v_negative,
        obtained_marks = v_total,
        percentage = case when v_maximum = 0 then null else round(v_total / v_maximum * 100, 2) end,
        updated_at = clock_timestamp()
    where institute_id = p_institute_id and id = v_attempt.id
    returning * into v_attempt;
  return jsonb_build_object('attempt_id', v_attempt.id, 'status', v_attempt.status,
    'obtained_marks', v_attempt.obtained_marks, 'maximum_marks', v_attempt.maximum_marks,
    'percentage', v_attempt.percentage, 'correct_answers', v_attempt.correct_answers,
    'incorrect_answers', v_attempt.incorrect_answers, 'unanswered_questions', v_attempt.unanswered_questions,
    'submitted_at', v_attempt.submitted_at, 'evaluated_at', v_attempt.evaluated_at, 'replayed', false);
end;
$$;

create or replace function public.start_student_competitive_exam_attempt(
  p_institute_id uuid, p_exam_id uuid, p_student_id uuid, p_enrollment_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_exam public.academic_exams%rowtype;
  v_enrollment public.student_enrollments%rowtype;
  v_assignment_id uuid;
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
  select min(r.batch_assignment_id) into v_assignment_id
  from public.academic_student_exam_results r
  join public.academic_exam_subjects p on p.institute_id = r.institute_id and p.id = r.exam_subject_id
  where r.institute_id = p_institute_id and p.exam_id = p_exam_id and r.enrollment_id = p_enrollment_id;
  if v_assignment_id is null or exists (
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

create or replace function public.save_student_competitive_attempt_answer(
  p_institute_id uuid, p_student_id uuid, p_attempt_id uuid, p_question_id uuid,
  p_selected_option_ids uuid[], p_marked_for_review boolean, p_expected_version integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_attempt public.academic_exam_attempts%rowtype;
  v_question public.academic_exam_question_snapshots%rowtype;
  v_answer public.academic_exam_attempt_answers%rowtype;
  v_valid_count integer;
  v_distinct_count integer;
begin
  select * into v_attempt from public.academic_exam_attempts a
  where a.institute_id = p_institute_id and a.id = p_attempt_id and a.student_id = p_student_id for update;
  if not found then raise exception 'ATTEMPT_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_attempt.status <> 'in_progress' then raise exception 'ATTEMPT_NOT_ACTIVE' using errcode = '55000'; end if;
  if v_attempt.deadline_at is not null and v_attempt.deadline_at <= clock_timestamp() then
    perform private.finalize_competitive_attempt(p_institute_id, p_attempt_id, p_student_id, true);
    return jsonb_build_object('outcome', 'expired');
  end if;
  if not (p_question_id = any(v_attempt.question_order)) then raise exception 'QUESTION_NOT_IN_ATTEMPT' using errcode = '42501'; end if;
  select * into v_question from public.academic_exam_question_snapshots s
    where s.institute_id = p_institute_id and s.id = p_question_id and s.exam_id = v_attempt.exam_id;
  if not found then raise exception 'QUESTION_NOT_IN_ATTEMPT' using errcode = '42501'; end if;
  select count(*), count(distinct option_id) into v_valid_count, v_distinct_count
  from unnest(coalesce(p_selected_option_ids, '{}'::uuid[])) option_id
  where exists (select 1 from jsonb_array_elements(v_question.options) option
    where (option->>'id')::uuid = option_id);
  if v_valid_count <> cardinality(coalesce(p_selected_option_ids, '{}'::uuid[]))
      or v_valid_count <> v_distinct_count
      or (v_question.question_type = 'single_choice' and v_valid_count > 1) then
    raise exception 'ANSWER_OPTIONS_INVALID' using errcode = '22023';
  end if;
  select * into v_answer from public.academic_exam_attempt_answers a
    where a.institute_id = p_institute_id and a.attempt_id = p_attempt_id
      and a.question_snapshot_id = p_question_id for update;
  if not found then
    if p_expected_version <> 0 then return jsonb_build_object('outcome', 'stale', 'current_version', 0); end if;
    insert into public.academic_exam_attempt_answers(institute_id, attempt_id, question_snapshot_id,
      selected_option_ids, marked_for_review, version, saved_at)
    values (p_institute_id, p_attempt_id, p_question_id, coalesce(p_selected_option_ids, '{}'::uuid[]),
      coalesce(p_marked_for_review, false), 1, clock_timestamp()) returning * into v_answer;
  else
    if v_answer.version <> p_expected_version then
      return jsonb_build_object('outcome', 'stale', 'current_version', v_answer.version);
    end if;
    update public.academic_exam_attempt_answers set selected_option_ids = coalesce(p_selected_option_ids, '{}'::uuid[]),
      marked_for_review = coalesce(p_marked_for_review, false), version = version + 1, saved_at = clock_timestamp()
      where id = v_answer.id returning * into v_answer;
  end if;
  return jsonb_build_object('outcome', 'saved', 'question_id', v_answer.question_snapshot_id,
    'selected_option_ids', v_answer.selected_option_ids, 'marked_for_review', v_answer.marked_for_review,
    'version', v_answer.version, 'saved_at', v_answer.saved_at);
end;
$$;

create or replace function public.submit_student_competitive_attempt(
  p_institute_id uuid, p_student_id uuid, p_attempt_id uuid
) returns jsonb language sql security definer set search_path = '' as $$
  select private.finalize_competitive_attempt(p_institute_id, p_attempt_id, p_student_id, false)
$$;

create or replace function public.finalize_expired_competitive_attempts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_attempt_id uuid; v_count integer := 0;
begin
  for v_attempt_id in
    select a.id from public.academic_exam_attempts a
    where a.status = 'in_progress' and a.deadline_at <= clock_timestamp()
    order by a.deadline_at, a.id for update skip locked limit 200
  loop
    perform private.finalize_competitive_attempt(
      (select a.institute_id from public.academic_exam_attempts a where a.id = v_attempt_id),
      v_attempt_id, null, true);
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('finalized_count', v_count);
end;
$$;

revoke all on function private.finalize_competitive_attempt(uuid,uuid,uuid,boolean) from public, anon, authenticated;
revoke all on function public.start_student_competitive_exam_attempt(uuid,uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.save_student_competitive_attempt_answer(uuid,uuid,uuid,uuid,uuid[],boolean,integer) from public, anon, authenticated;
revoke all on function public.submit_student_competitive_attempt(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.finalize_expired_competitive_attempts() from public, anon, authenticated;
grant execute on function public.start_student_competitive_exam_attempt(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.save_student_competitive_attempt_answer(uuid,uuid,uuid,uuid,uuid[],boolean,integer) to service_role;
grant execute on function public.submit_student_competitive_attempt(uuid,uuid,uuid) to service_role;
grant execute on function public.finalize_expired_competitive_attempts() to service_role;

do $$
declare v_job bigint;
begin
  for v_job in select jobid from cron.job where jobname = 'finalize-expired-competitive-attempts' loop
    perform cron.unschedule(v_job);
  end loop;
  perform cron.schedule('finalize-expired-competitive-attempts', '* * * * *',
    'select public.finalize_expired_competitive_attempts();');
end;
$$;

comment on column public.academic_student_exam_results.source_attempt_id is
  'Online competitive attempt that produced this official paper result; null for manual/offline results.';
comment on function public.finalize_expired_competitive_attempts() is
  'Idempotently evaluates expired competitive attempts; scheduled every minute by pg_cron and also reached on student operations.';
