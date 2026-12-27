-- COM-BE-30 follow-up fix: emit numeric JSON revision in exam.approaching outbox payload.
-- Previously p_deadline_revision (text) violated chk_shared_outbox_events_payload_contract
-- (error 23514), preventing any exam.approaching reminder from being recorded.

create or replace function public.service_record_exam_reminder_occurrence(
  p_institute_id uuid,
  p_exam_id uuid,
  p_deadline_revision text,
  p_interval_key text,
  p_occurrence_key text,
  p_scheduled_for timestamptz
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_check jsonb;
  v_id uuid;
begin
  v_check := public.service_revalidate_exam_reminder(
    p_institute_id, p_exam_id, p_deadline_revision, p_interval_key, p_scheduled_for
  );
  if not coalesce((v_check ->> 'relevant')::boolean, false) then
    return false;
  end if;

  insert into public.communication_reminder_occurrences(
    institute_id, reminder_category, resource_type, resource_id,
    deadline_revision, interval_key, occurrence_key, scheduled_for, status, reason_code
  )
  values (
    p_institute_id, 'exam_schedule', 'academic_exam', p_exam_id,
    p_deadline_revision, p_interval_key, p_occurrence_key, p_scheduled_for, 'queued', 'READY_FOR_DISPATCH'
  )
  on conflict (institute_id, occurrence_key) do nothing
  returning id into v_id;

  if v_id is null then
    return false;
  end if;

  perform private.enqueue_shared_outbox_event(
    p_institute_id,
    'exam.approaching',
    'academic_exam',
    p_exam_id,
    1,
    jsonb_build_object('source', 'system', 'revision', p_deadline_revision::bigint),
    'exam_reminder:' || p_occurrence_key,
    p_scheduled_for
  );
  return true;
end;
$$;

revoke all on function public.service_record_exam_reminder_occurrence(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_record_exam_reminder_occurrence(uuid, uuid, text, text, text, timestamptz) to service_role;
