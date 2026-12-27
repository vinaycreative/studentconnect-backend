-- COM-BE-32 follow-up fix: include operation and microsecond timestamp in
-- academic.holiday_changed idempotency keys for INSERT/UPDATE so rapid
-- insert-then-update within the same millisecond cannot raise
-- OUTBOX_IDEMPOTENCY_CONFLICT due to differing reason_code ('HOLIDAY_DECLARED'
-- vs 'HOLIDAY_UPDATED').

create or replace function private.emit_academic_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text;
  v_revision bigint;
  v_key text;
  v_payload jsonb;
  v_rec public.academic_student_attendance%rowtype;
  v_micros bigint;
begin
  if tg_table_name = 'academic_materials' then
    if new.status <> 'published' or (tg_op = 'UPDATE' and old.status = 'published') then return new; end if;
    v_type := 'academic.material_published';
    v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_material', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision), v_type || ':' || new.id::text || ':' || v_revision, new.updated_at);
    return new;
  elsif tg_table_name = 'academic_assignments' then
    if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
      v_type := 'academic.assignment_published';
      v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    elsif tg_op = 'UPDATE' and old.due_at is distinct from new.due_at and new.status in ('published', 'closed') then
      v_type := 'academic.assignment_deadline_changed';
      v_revision := case when new.due_at is null then 0 else mod(floor(extract(epoch from new.due_at) * 1000)::bigint, 2147483647) end;
    else return new; end if;
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_assignment', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      v_type || ':' || new.id::text || ':' || mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647), new.updated_at);
    return new;
  elsif tg_table_name = 'academic_student_assignment_submissions' then
    if tg_op <> 'UPDATE' or old.evaluated_at is not null or new.evaluated_at is null or new.status not in ('evaluated', 'returned') then return new; end if;
    v_revision := mod(floor(extract(epoch from new.evaluated_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, 'academic.assignment_evaluated', 'academic_assignment_submission', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      'academic.assignment_evaluated:' || new.id::text || ':' || v_revision::text, new.evaluated_at);
    return new;
  elsif tg_table_name = 'academic_attendance_sessions' then
    if tg_op <> 'UPDATE' or old.status = 'finalized' or new.status <> 'finalized' then return new; end if;
    for v_rec in select a.* from public.academic_student_attendance a
      where a.institute_id = new.institute_id and a.attendance_session_id = new.id and a.status = 'absent'
    loop
      if new.lecture_id is null or exists(select 1 from public.academic_lectures l where l.institute_id = new.institute_id and l.id = new.lecture_id and l.status <> 'cancelled') then
        perform private.enqueue_shared_outbox_event(new.institute_id, 'attendance.absence_finalized', 'academic_student_attendance', v_rec.id, 1,
          jsonb_build_object('source', 'system', 'revision', mod(floor(extract(epoch from new.finalized_at) * 1000)::bigint, 2147483647)),
          'attendance.absence_finalized:' || v_rec.id::text || ':' || mod(floor(extract(epoch from new.finalized_at) * 1000)::bigint, 2147483647), new.finalized_at);
      end if;
    end loop;
    return new;
  elsif tg_table_name = 'academic_attendance_events' then
    if new.event_type <> 'student_corrected' or new.attendance_record_id is null then return new; end if;
    v_revision := mod(floor(extract(epoch from new.created_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, 'attendance.corrected', 'academic_attendance_event', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      'attendance.corrected:' || new.id::text || ':' || v_revision::text, new.created_at);
    return new;
  elsif tg_table_name = 'academic_lectures' then
    if tg_op <> 'UPDATE' then return new; end if;
    if old.status is distinct from new.status and new.status = 'cancelled' then v_type := 'academic.lecture_cancelled';
    elsif old.starts_at is distinct from new.starts_at or old.ends_at is distinct from new.ends_at then v_type := 'academic.lecture_rescheduled';
    else return new; end if;
    v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    v_key := v_type || ':' || new.id::text || ':' || mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    v_payload := jsonb_build_object('source', 'system', 'revision', v_revision);
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_lecture', new.id, 1, v_payload, v_key, new.updated_at);
    return new;
  elsif tg_table_name = 'academic_holidays' then
    v_micros := floor(extract(epoch from clock_timestamp()) * 1000000)::bigint;
    if tg_op = 'DELETE' then
      v_revision := greatest(mod(v_micros, 2147483647), 1);
      perform private.enqueue_shared_outbox_event(
        old.institute_id, 'academic.holiday_changed', 'academic_holiday', old.id, 1,
        jsonb_build_object('source', 'system', 'revision', v_revision, 'reason_code', 'HOLIDAY_DELETED'),
        'academic.holiday_deleted:' || old.id::text || ':' || coalesce(old.branch_id::text, 'all') || ':' || v_micros::text,
        transaction_timestamp()
      );
      return old;
    end if;
    if tg_op = 'UPDATE'
       and old.branch_id is not distinct from new.branch_id
       and old.name is not distinct from new.name
       and old.start_date is not distinct from new.start_date
       and old.end_date is not distinct from new.end_date then
      return new;
    end if;
    v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(
      new.institute_id, 'academic.holiday_changed', 'academic_holiday', new.id, 1,
      jsonb_build_object(
        'source', 'system',
        'revision', v_revision,
        'reason_code', case when tg_op = 'INSERT' then 'HOLIDAY_DECLARED' else 'HOLIDAY_UPDATED' end
      ),
      case when tg_op = 'INSERT' then 'academic.holiday_declared:' else 'academic.holiday_updated:' end
        || new.id::text || ':' || v_micros::text,
      new.updated_at
    );
    -- When branch scope narrows or moves, also notify previously affected recipients.
    if tg_op = 'UPDATE'
       and old.branch_id is distinct from new.branch_id
       and new.branch_id is not null then
      perform private.enqueue_shared_outbox_event(
        old.institute_id, 'academic.holiday_changed', 'academic_holiday', old.id, 1,
        jsonb_build_object('source', 'system', 'revision', greatest(mod(v_micros, 2147483647), 1), 'reason_code', 'HOLIDAY_SCOPE_REMOVED'),
        'academic.holiday_scope_removed:' || old.id::text || ':' || coalesce(old.branch_id::text, 'all') || ':' || new.branch_id::text || ':' || v_micros::text,
        transaction_timestamp()
      );
    end if;
    return new;
  elsif tg_table_name = 'academic_exam_ranking_entries' then
    if tg_op <> 'INSERT' then return new; end if;
    perform private.enqueue_shared_outbox_event(
      new.institute_id, 'ranking.published', 'academic_exam_ranking', new.ranking_id, 1,
      jsonb_build_object('source', 'system'),
      'ranking.published:' || new.ranking_id::text,
      transaction_timestamp()
    );
    return new;
  elsif tg_table_name = 'academic_exam_reward_awards' then
    if tg_op <> 'UPDATE'
       or new.status not in ('confirmed', 'distributed')
       or old.status is not distinct from new.status then
      return new;
    end if;
    v_revision := case new.status when 'confirmed' then 1 else 2 end;
    perform private.enqueue_shared_outbox_event(
      new.institute_id, 'reward.status_changed', 'academic_exam_reward_award', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      'reward.status_changed:' || new.id::text || ':' || new.status,
      transaction_timestamp()
    );
    return new;
  elsif tg_table_name = 'academic_exam_result_events' then
    if new.event_type <> 'corrected' or new.result_id is null or not exists(select 1 from public.academic_exams e where e.institute_id = new.institute_id and e.id = new.exam_id and e.results_published_at is not null) then return new; end if;
    perform private.enqueue_shared_outbox_event(new.institute_id, 'exam.results_corrected', 'academic_exam_result_event', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', mod(floor(extract(epoch from new.created_at) * 1000)::bigint, 2147483647)),
      'exam.results_corrected:' || new.id::text, new.created_at);
    return new;
  elsif tg_table_name = 'academic_exams' then
    if tg_op <> 'UPDATE' then return new; end if;
    if old.status is distinct from new.status and new.status = 'scheduled' then v_type := 'exam.scheduled'; v_revision := case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at) * 1000)::bigint, 2147483647) end;
    elsif old.status = 'scheduled' and old.scheduled_at is distinct from new.scheduled_at and new.status = 'scheduled' then v_type := 'exam.schedule_changed'; v_revision := case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at) * 1000)::bigint, 2147483647) end;
    elsif old.status is distinct from new.status and new.status = 'cancelled' then v_type := 'exam.cancelled'; v_revision := case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at) * 1000)::bigint, 2147483647) end;
    elsif old.results_published_at is null and new.results_published_at is not null then v_type := 'exam.results_published'; v_revision := mod(floor(extract(epoch from new.results_published_at) * 1000)::bigint, 2147483647);
    else return new; end if;
    v_key := v_type || ':' || new.id::text || ':' || mod(floor(extract(epoch from coalesce(new.results_published_at, new.scheduled_at, new.updated_at)) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_exam', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision), v_key, new.updated_at);
    return new;
  end if;
  return new;
end;
$$;

revoke all on function private.emit_academic_event() from public, anon, authenticated;
