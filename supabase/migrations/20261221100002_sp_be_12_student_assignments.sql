-- SP-BE-12: add student-authenticated submission to the existing atomic lifecycle.
-- Direct table writes remain revoked; the RPC derives the student from auth.uid().
create or replace function public.manage_academic_assignment_submission(
  p_institute_id uuid,
  p_action text,
  p_assignment_id uuid,
  p_enrollment_id uuid default null,
  p_submission_id uuid default null,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment public.academic_assignments%rowtype;
  v_row public.academic_student_assignment_submissions%rowtype;
  v_member uuid;
  v_student uuid;
  v_existing_id uuid;
  v_existing_status text;
  v_batch_assignment uuid;
  v_type text;
  v_marks numeric;
begin
  select s.id into v_student
  from public.students s
  where s.institute_id = p_institute_id and s.auth_id = auth.uid() and s.status = 'active';

  if v_student is not null then
    if p_action <> 'submit' or not private.student_can_access_student_record(p_institute_id, v_student, 'academic.enabled') then
      raise exception 'STUDENT_ACCESS_DENIED' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.student_enrollments e
      where e.institute_id = p_institute_id and e.id = p_enrollment_id and e.student_id = v_student
        and e.status in ('active', 'on_hold')
    ) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode = '42501'; end if;
  else
    if p_institute_id not in (select private.user_institute_ids())
      or not private.has_institute_permission(p_institute_id, 'academic.assignments.manage') then
      raise exception 'PERMISSION_DENIED' using errcode = '42501';
    end if;
    perform private.assert_institute_subscription_active(p_institute_id);
    perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
    v_member := private.current_institute_member_id(p_institute_id);
  end if;

  select * into v_assignment from public.academic_assignments
  where institute_id = p_institute_id and id = p_assignment_id for update;
  if not found then raise exception 'ACADEMIC_ASSIGNMENT_NOT_FOUND' using errcode = 'P0002'; end if;

  if p_action = 'submit' then
    if v_assignment.status <> 'published' then raise exception 'ASSIGNMENT_NOT_OPEN' using errcode = '23514'; end if;
    if v_student is not null then
      if v_assignment.submission_mode = 'offline' then raise exception 'SUBMISSION_MODE_MISMATCH' using errcode = '23514'; end if;
    else
      perform private.assert_academic_assignment_write_scope(p_institute_id, p_assignment_id, null, v_assignment.subject_id);
    end if;
    -- The established lifecycle accepts late work until staff explicitly closes the assignment.
    if not exists (
      select 1 from public.academic_assignment_targets t
      where t.institute_id = p_institute_id and t.assignment_id = p_assignment_id and (
        t.enrollment_id = p_enrollment_id
        or (t.batch_id is not null and exists (
          select 1 from public.student_batch_assignments ba
          where ba.institute_id = t.institute_id and ba.batch_id = t.batch_id and ba.enrollment_id = p_enrollment_id
            and ba.start_date <= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date
            and (ba.end_date is null or ba.end_date >= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date)
        ))
      )
    ) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode = '42501'; end if;
    select ba.id into v_batch_assignment from public.student_batch_assignments ba
    where ba.institute_id = p_institute_id and ba.enrollment_id = p_enrollment_id
      and ba.start_date <= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date
      and (ba.end_date is null or ba.end_date >= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date)
    order by ba.start_date desc limit 1;
    v_type := p_payload->>'submission_type';
  if v_type not in ('online', 'offline') or (v_assignment.submission_mode = 'online' and v_type <> 'online')
      or (v_assignment.submission_mode = 'offline' and v_type <> 'offline')
      or (v_student is not null and v_type <> 'online') then
      raise exception 'SUBMISSION_MODE_MISMATCH' using errcode = '23514';
    end if;
    if v_type = 'online' and nullif(btrim(p_payload->>'submission_text'), '') is null
      and coalesce(p_payload->'attachments', '[]'::jsonb) = '[]'::jsonb then
      raise exception 'SUBMISSION_CONTENT_REQUIRED' using errcode = '23514';
    end if;
    perform private.assert_academic_assignment_files(p_institute_id, coalesce(p_payload->'attachments', '[]'::jsonb));

    if v_student is not null then
      perform f.id from public.shared_files f
      join lateral jsonb_array_elements(coalesce(p_payload->'attachments', '[]'::jsonb)) attachment
        on f.id = nullif(attachment->>'file_id', '')::uuid
      where f.institute_id = p_institute_id
      for update of f;
      select s.id, s.status into v_existing_id, v_existing_status
      from public.academic_student_assignment_submissions s
      where s.institute_id = p_institute_id and s.assignment_id = p_assignment_id and s.enrollment_id = p_enrollment_id
      for update;
      if exists (
        select 1 from jsonb_array_elements(coalesce(p_payload->'attachments', '[]'::jsonb)) attachment
        where not exists (
          select 1 from public.shared_files f
          where f.institute_id = p_institute_id and f.id = nullif(attachment->>'file_id', '')::uuid
            and f.uploaded_by_student_id = v_student and f.visibility = 'private' and f.status = 'available' and f.deleted_at is null
        )
        or exists (
          select 1 from public.academic_student_assignment_submissions other
          cross join lateral jsonb_array_elements(other.attachments) used_attachment
          where other.institute_id = p_institute_id and other.id is distinct from v_existing_id
            and used_attachment->>'file_id' = attachment->>'file_id'
        )
      ) then raise exception 'FILE_NOT_OWNED_OR_ALREADY_USED' using errcode = '42501'; end if;
    end if;

    insert into public.academic_student_assignment_submissions(
      institute_id, assignment_id, enrollment_id, batch_assignment_id, submission_text, attachments, submission_type
    ) values (
      p_institute_id, p_assignment_id, p_enrollment_id, v_batch_assignment,
      nullif(btrim(p_payload->>'submission_text'), ''), coalesce(p_payload->'attachments', '[]'::jsonb), v_type
    )
    on conflict (assignment_id, enrollment_id) do update set
      submission_text = excluded.submission_text, attachments = excluded.attachments, submission_type = excluded.submission_type,
      batch_assignment_id = excluded.batch_assignment_id, submitted_at = now(), status = 'submitted', marks_obtained = null,
      feedback = null, evaluated_by = null, evaluated_at = null
    where public.academic_student_assignment_submissions.status = 'returned'
    returning * into v_row;
    if not found then raise exception 'SUBMISSION_ALREADY_EXISTS' using errcode = '23505'; end if;
  elsif p_action = 'offline' then
    if v_student is not null then raise exception 'STUDENT_ACCESS_DENIED' using errcode = '42501'; end if;
    if v_assignment.status <> 'published' or v_assignment.submission_mode = 'online' then raise exception 'SUBMISSION_MODE_MISMATCH' using errcode = '23514'; end if;
    perform private.assert_academic_assignment_write_scope(p_institute_id, p_assignment_id, null, v_assignment.subject_id);
    if not exists (
      select 1 from public.academic_assignment_targets t
      where t.institute_id = p_institute_id and t.assignment_id = p_assignment_id and (
        t.enrollment_id = p_enrollment_id or exists (
          select 1 from public.student_batch_assignments ba
          where ba.institute_id = t.institute_id and ba.batch_id = t.batch_id and ba.enrollment_id = p_enrollment_id
            and ba.start_date <= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date
            and (ba.end_date is null or ba.end_date >= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date)
        )
      )
    ) then raise exception 'ENROLLMENT_NOT_ELIGIBLE' using errcode = '42501'; end if;
    if nullif(p_payload->>'batch_assignment_id', '') is not null and not exists (
      select 1 from public.student_batch_assignments ba
      where ba.institute_id = p_institute_id and ba.id = (p_payload->>'batch_assignment_id')::uuid and ba.enrollment_id = p_enrollment_id
        and ba.batch_id in (select t.batch_id from public.academic_assignment_targets t where t.institute_id = p_institute_id and t.assignment_id = p_assignment_id and t.batch_id is not null)
        and ba.start_date <= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date
        and (ba.end_date is null or ba.end_date >= (v_assignment.published_at at time zone (select i.timezone from public.institutes i where i.id = p_institute_id))::date)
    ) then raise exception 'BATCH_ASSIGNMENT_MISMATCH' using errcode = '23514'; end if;
    insert into public.academic_student_assignment_submissions(institute_id, assignment_id, enrollment_id, batch_assignment_id, submission_text, submission_type)
    values(p_institute_id, p_assignment_id, p_enrollment_id, nullif(p_payload->>'batch_assignment_id', '')::uuid, nullif(btrim(p_payload->>'submission_text'), ''), 'offline')
    on conflict (assignment_id, enrollment_id) do update set
      submission_text = excluded.submission_text, submitted_at = now(), status = 'submitted', marks_obtained = null,
      feedback = null, evaluated_by = null, evaluated_at = null
    where public.academic_student_assignment_submissions.status = 'returned'
    returning * into v_row;
    if not found then raise exception 'SUBMISSION_ALREADY_EXISTS' using errcode = '23505'; end if;
  elsif p_action = 'evaluate' then
    if v_student is not null then raise exception 'STUDENT_ACCESS_DENIED' using errcode = '42501'; end if;
    select * into v_row from public.academic_student_assignment_submissions
    where institute_id = p_institute_id and id = p_submission_id and assignment_id = p_assignment_id for update;
    if not found then raise exception 'SUBMISSION_NOT_FOUND' using errcode = 'P0002'; end if;
    perform private.assert_academic_assignment_write_scope(p_institute_id, p_assignment_id, null, v_assignment.subject_id);
    if v_row.batch_assignment_id is not null then
      perform private.assert_academic_assignment_write_scope(p_institute_id, p_assignment_id,
        (select batch_id from public.student_batch_assignments where institute_id = p_institute_id and id = v_row.batch_assignment_id), v_assignment.subject_id);
    end if;
    v_marks := nullif(p_payload->>'marks_obtained', '')::numeric;
    if v_marks is not null and (v_assignment.max_marks is null or v_marks < 0 or v_marks > v_assignment.max_marks) then raise exception 'INVALID_MARKS' using errcode = '23514'; end if;
    update public.academic_student_assignment_submissions set marks_obtained = v_marks,
      feedback = nullif(btrim(p_payload->>'feedback'), ''),
      status = case when coalesce((p_payload->>'return_to_student')::boolean, false) then 'returned' else 'evaluated' end,
      evaluated_by = v_member, evaluated_at = now()
    where institute_id = p_institute_id and id = p_submission_id returning * into v_row;
  else
    raise exception 'INVALID_ACTION' using errcode = '22023';
  end if;
  return jsonb_build_object('submission', to_jsonb(v_row), 'late', v_assignment.due_at is not null and v_row.submitted_at > v_assignment.due_at);
end;
$$;
revoke all on function public.manage_academic_assignment_submission(uuid, text, uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.manage_academic_assignment_submission(uuid, text, uuid, uuid, uuid, jsonb) to authenticated;

-- Atomically hide a stale student upload before removing its storage object.
-- The submission RPC locks the same metadata row before association, so cleanup
-- and submission cannot race into a dangling attachment.
create or replace function public.claim_unreferenced_student_assignment_file(p_institute_id uuid, p_file_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_file public.shared_files%rowtype;
begin
  if auth.role() <> 'service_role' then raise exception 'PERMISSION_DENIED' using errcode = '42501'; end if;
  select * into v_file from public.shared_files
  where institute_id = p_institute_id and id = p_file_id and uploaded_by_student_id is not null
    and storage_provider = 'supabase-storage' and status = 'available' and visibility = 'private' and deleted_at is null
  for update;
  if not found then return null; end if;
  if exists(select 1 from public.academic_materials m where m.institute_id = p_institute_id and m.file_id = p_file_id)
    or exists(select 1 from public.student_documents d where d.institute_id = p_institute_id and d.file_id = p_file_id)
    or exists(select 1 from public.student_fee_receipts r where r.institute_id = p_institute_id and r.file_id = p_file_id)
    or exists(select 1 from public.institute_expenses e where e.institute_id = p_institute_id and e.file_id = p_file_id)
    or exists(select 1 from public.academic_assignments a cross join lateral jsonb_array_elements(a.attachments) item
      where a.institute_id = p_institute_id and item->>'file_id' = p_file_id::text)
    or exists(select 1 from public.academic_student_assignment_submissions s cross join lateral jsonb_array_elements(s.attachments) item
      where s.institute_id = p_institute_id and item->>'file_id' = p_file_id::text) then
    return null;
  end if;
  update public.shared_files set status = 'deleted', deleted_at = now()
  where institute_id = p_institute_id and id = p_file_id and status = 'available';
  return v_file.storage_key;
end;
$$;
revoke all on function public.claim_unreferenced_student_assignment_file(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_unreferenced_student_assignment_file(uuid, uuid) to service_role;
