-- BE-12: Student Results, Marks Entry, Review, Publication, and Correction Audit.
-- Decisions approved in DEC-2026-042.
-- Reuses BE-11 tables (academic_exams, academic_exam_subjects, academic_exam_batches,
-- academic_student_exam_results) and adds append-only academic_exam_result_events.

-- 1. Register publication and correction permissions (administrator only by default).
insert into public.institute_permissions(key, module, description) values
  ('academic.exams.publish', 'academic', 'Publish completed examination results within authorized academic scope'),
  ('academic.exams.correct', 'academic', 'Correct published examination results with required reason and audit history')
on conflict (key) do nothing;

insert into public.institute_role_permissions(institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
join public.institute_permissions p on p.key in ('academic.exams.publish', 'academic.exams.correct')
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

alter function private.initialize_institute_roles(uuid)
  rename to initialize_institute_roles_be12_base;

create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  v_result := private.initialize_institute_roles_be12_base(p_institute_id);

  insert into public.institute_role_permissions(institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
  from public.institute_roles r
  join public.institute_permissions p on p.key in ('academic.exams.publish', 'academic.exams.correct')
  where r.institute_id = p_institute_id
    and r.system_key = 'administrator'
  on conflict (role_id, permission_id) do nothing;

  return v_result;
end;
$$;

revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
revoke all on function private.initialize_institute_roles_be12_base(uuid) from public, anon, authenticated;
grant execute on function private.initialize_institute_roles(uuid) to service_role;

-- 2. Append-only audit table for marks entry, review, corrections, and publication.
create table public.academic_exam_result_events (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  exam_id uuid not null,
  result_id uuid,
  event_type text not null,
  previous_state jsonb,
  new_state jsonb,
  reason text,
  actor_member_id uuid not null,
  created_at timestamptz not null default now(),
  constraint fk_academic_exam_result_events_institute
    foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_exam_result_events_exam
    foreign key (institute_id, exam_id) references public.academic_exams(institute_id, id) on delete restrict,
  constraint fk_academic_exam_result_events_result
    foreign key (institute_id, result_id) references public.academic_student_exam_results(institute_id, id) on delete restrict,
  constraint fk_academic_exam_result_events_actor
    foreign key (institute_id, actor_member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_academic_exam_result_events_type
    check (event_type in ('marks_entered', 'reviewed', 'corrected', 'published')),
  constraint chk_academic_exam_result_events_result_required
    check (event_type = 'published' or result_id is not null),
  constraint chk_academic_exam_result_events_reason_required
    check (event_type <> 'corrected' or (reason is not null and nullif(btrim(reason), '') is not null))
);

create index idx_academic_exam_result_events_exam_created
  on public.academic_exam_result_events(institute_id, exam_id, created_at desc, id desc);
create index idx_academic_exam_result_events_result_created
  on public.academic_exam_result_events(institute_id, result_id, created_at desc, id desc)
  where result_id is not null;

create or replace function private.prevent_academic_exam_result_event_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'EXAM_RESULT_EVENT_IMMUTABLE' using errcode = '55000';
end;
$$;

revoke all on function private.prevent_academic_exam_result_event_mutation() from public, anon, authenticated;

create trigger trg_academic_exam_result_events_immutable
  before update or delete on public.academic_exam_result_events
  for each row execute function private.prevent_academic_exam_result_event_mutation();

-- 3. Protect historical identity columns on academic_student_exam_results.
create or replace function private.protect_academic_student_exam_result_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.institute_id <> old.institute_id
    or new.exam_subject_id <> old.exam_subject_id
    or new.enrollment_id <> old.enrollment_id
    or new.batch_assignment_id <> old.batch_assignment_id
  then
    raise exception 'EXAM_RESULT_IDENTITY_IMMUTABLE' using errcode = '55000';
  end if;
  return new;
end;
$$;

revoke all on function private.protect_academic_student_exam_result_identity() from public, anon, authenticated;

create trigger trg_academic_student_exam_results_identity
  before update on public.academic_student_exam_results
  for each row execute function private.protect_academic_student_exam_result_identity();

-- 4. RLS for academic_exam_result_events (SELECT only; writes go through transactional RPC).
alter table public.academic_exam_result_events enable row level security;

create policy academic_exam_result_events_select_authorized
  on public.academic_exam_result_events
  for select to authenticated
  using (private.can_access_academic_exam(institute_id, exam_id));

revoke all on public.academic_exam_result_events from anon, authenticated;
grant select on public.academic_exam_result_events to authenticated;

-- 5. Helper: check whether the current professor actor is allowed to enter marks for a paper.
create or replace function private.professor_can_grade_exam_paper(
  p_institute_id uuid,
  p_exam_id uuid,
  p_subject_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_professor uuid;
  v_exam public.academic_exams%rowtype;
begin
  if private.is_institute_owner(p_institute_id) then
    return true;
  end if;

  v_member := private.current_institute_member_id(p_institute_id);
  if exists (
    select 1
    from public.institute_member_roles mr
    join public.institute_roles r on r.institute_id = mr.institute_id and r.id = mr.role_id
    where mr.institute_id = p_institute_id and mr.member_id = v_member and r.system_key = 'administrator'
  ) then
    return true;
  end if;

  select p.id into v_professor
  from public.institute_professors p
  where p.institute_id = p_institute_id and p.member_id = v_member and p.status = 'active';

  if v_professor is null then
    return true;
  end if;

  select * into v_exam from public.academic_exams e where e.institute_id = p_institute_id and e.id = p_exam_id;
  if not found then
    return false;
  end if;

  return not exists (
    select 1
    from public.academic_exam_batches eb
    where eb.institute_id = p_institute_id
      and eb.exam_id = p_exam_id
      and not exists (
        select 1
        from public.academic_professor_batch_assignments pa
        where pa.institute_id = eb.institute_id
          and pa.batch_id = eb.batch_id
          and pa.professor_id = v_professor
          and pa.status = 'active'
          and pa.start_date <= v_exam.end_date
          and (pa.end_date is null or pa.end_date >= v_exam.start_date)
          and (p_subject_id is null or pa.subject_id is null or pa.subject_id = p_subject_id)
      )
  );
end;
$$;

revoke all on function private.professor_can_grade_exam_paper(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.professor_can_grade_exam_paper(uuid, uuid, uuid) to authenticated;

-- 6. Transactional RPC for marks entry, review, publication, and authorized corrections.
create or replace function public.manage_academic_exam_results(
  p_institute_id uuid,
  p_action text,
  p_exam_id uuid,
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
  v_entry jsonb;
  v_paper public.academic_exam_subjects%rowtype;
  v_result public.academic_student_exam_results%rowtype;
  v_updated public.academic_student_exam_results%rowtype;
  v_exam_subject_id uuid;
  v_enrollment_id uuid;
  v_result_id uuid;
  v_status text;
  v_marks numeric(8,2);
  v_raw_marks text;
  v_remarks text;
  v_reason text;
  v_seen_keys text[] := array[]::text[];
  v_entry_key text;
  v_count integer := 0;
  v_pending_count bigint := 0;
  v_ungraded_present_count bigint := 0;
  v_total_rows bigint := 0;
  v_updated_ids uuid[] := array[]::uuid[];
  v_before jsonb;
  v_after jsonb;
  v_published_at timestamptz;
begin
  if p_institute_id not in (select private.user_institute_ids()) then
    raise exception 'INSTITUTE_ACCESS_DENIED' using errcode = '42501';
  end if;

  if p_action in ('enter_marks', 'review_results') then
    if not private.has_institute_permission(p_institute_id, 'academic.exams.manage') then
      raise exception 'PERMISSION_DENIED' using errcode = '42501';
    end if;
  elsif p_action = 'publish_results' then
    if not private.has_institute_permission(p_institute_id, 'academic.exams.publish') then
      raise exception 'PERMISSION_DENIED' using errcode = '42501';
    end if;
  elsif p_action = 'correct_result' then
    if not private.has_institute_permission(p_institute_id, 'academic.exams.correct') then
      raise exception 'PERMISSION_DENIED' using errcode = '42501';
    end if;
  else
    raise exception 'EXAM_RESULT_ACTION_INVALID' using errcode = '22023';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  v_member := private.current_institute_member_id(p_institute_id);

  select * into v_exam
  from public.academic_exams e
  where e.institute_id = p_institute_id and e.id = p_exam_id
  for update;

  if not found then
    raise exception 'EXAM_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not private.can_access_academic_exam(p_institute_id, p_exam_id) then
    raise exception 'EXAM_SCOPE_DENIED' using errcode = '42501';
  end if;

  if p_action = 'enter_marks' then
    if v_exam.status not in ('in_progress', 'completed') then
      raise exception 'EXAM_NOT_GRADABLE' using errcode = '55000';
    end if;
    if v_exam.results_published_at is not null then
      raise exception 'EXAM_RESULTS_ALREADY_PUBLISHED' using errcode = '55000';
    end if;
    if coalesce(jsonb_typeof(p_payload->'entries'), 'null') <> 'array' then
      raise exception 'EXAM_RESULT_ENTRIES_INVALID' using errcode = '22023';
    end if;
    if jsonb_array_length(p_payload->'entries') < 1 or jsonb_array_length(p_payload->'entries') > 200 then
      raise exception 'EXAM_RESULT_ENTRIES_INVALID' using errcode = '22023';
    end if;

    for v_entry in select value from jsonb_array_elements(p_payload->'entries') loop
      if coalesce(v_entry->>'exam_subject_id', '') !~* '^[0-9a-f-]{36}$'
        or coalesce(v_entry->>'enrollment_id', '') !~* '^[0-9a-f-]{36}$'
      then
        raise exception 'EXAM_RESULT_ENTRIES_INVALID' using errcode = '22023';
      end if;

      v_exam_subject_id := (v_entry->>'exam_subject_id')::uuid;
      v_enrollment_id := (v_entry->>'enrollment_id')::uuid;
      v_entry_key := v_exam_subject_id::text || ':' || v_enrollment_id::text;

      if v_entry_key = any(v_seen_keys) then
        raise exception 'DUPLICATE_RESULT_ENTRY' using errcode = '23505';
      end if;
      v_seen_keys := array_append(v_seen_keys, v_entry_key);

      select * into v_paper
      from public.academic_exam_subjects s
      where s.institute_id = p_institute_id and s.exam_id = p_exam_id and s.id = v_exam_subject_id;

      if not found then
        raise exception 'EXAM_PAPER_NOT_FOUND' using errcode = 'P0002';
      end if;

      if not private.professor_can_grade_exam_paper(p_institute_id, p_exam_id, v_paper.subject_id) then
        raise exception 'PROFESSOR_SUBJECT_SCOPE_DENIED' using errcode = '42501';
      end if;

      v_status := v_entry->>'attendance_status';
      if v_status is null or v_status not in ('pending', 'present', 'absent', 'excused') then
        raise exception 'EXAM_RESULT_STATUS_INVALID' using errcode = '22023';
      end if;

      v_marks := null;
      if v_entry ? 'marks_obtained' and v_entry->>'marks_obtained' is not null then
        v_raw_marks := v_entry->>'marks_obtained';
        if v_raw_marks !~ '^-?[0-9]+(\.[0-9]{1,2})?$' then
          raise exception 'INVALID_MARKS' using errcode = '22023';
        end if;
        v_marks := v_raw_marks::numeric(8,2);
        if v_marks < 0 or v_marks > v_paper.max_marks then
          raise exception 'INVALID_MARKS' using errcode = '23514';
        end if;
      end if;

      if v_status <> 'present' and v_marks is not null then
        raise exception 'MARKS_NOT_ALLOWED_FOR_STATUS' using errcode = '23514';
      end if;

      select * into v_result
      from public.academic_student_exam_results r
      where r.institute_id = p_institute_id
        and r.exam_subject_id = v_exam_subject_id
        and r.enrollment_id = v_enrollment_id
      for update;

      if not found then
        raise exception 'STUDENT_NOT_IN_EXAM_ROSTER' using errcode = 'P0002';
      end if;

      v_remarks := case
        when v_entry ? 'remarks' then nullif(btrim(v_entry->>'remarks'), '')
        else v_result.remarks
      end;

      v_before := jsonb_build_object(
        'attendance_status', v_result.attendance_status,
        'marks_obtained', v_result.marks_obtained,
        'remarks', v_result.remarks,
        'entered_by', v_result.entered_by,
        'reviewed_by', v_result.reviewed_by,
        'reviewed_at', v_result.reviewed_at
      );

      update public.academic_student_exam_results
      set
        attendance_status = v_status,
        marks_obtained = v_marks,
        remarks = v_remarks,
        entered_by = v_member,
        reviewed_by = null,
        reviewed_at = null
      where institute_id = p_institute_id and id = v_result.id
      returning * into v_updated;

      v_after := jsonb_build_object(
        'attendance_status', v_updated.attendance_status,
        'marks_obtained', v_updated.marks_obtained,
        'remarks', v_updated.remarks,
        'entered_by', v_updated.entered_by,
        'reviewed_by', v_updated.reviewed_by,
        'reviewed_at', v_updated.reviewed_at
      );

      insert into public.academic_exam_result_events(
        institute_id, exam_id, result_id, event_type, previous_state, new_state, reason, actor_member_id
      )
      values (
        p_institute_id, p_exam_id, v_updated.id, 'marks_entered', v_before, v_after, null, v_member
      );

      v_updated_ids := array_append(v_updated_ids, v_updated.id);
      v_count := v_count + 1;
    end loop;

    return jsonb_build_object(
      'exam_id', p_exam_id,
      'updated_count', v_count,
      'result_ids', to_jsonb(v_updated_ids)
    );

  elsif p_action = 'review_results' then
    if v_exam.status not in ('in_progress', 'completed') then
      raise exception 'EXAM_NOT_GRADABLE' using errcode = '55000';
    end if;
    if v_exam.results_published_at is not null then
      raise exception 'EXAM_RESULTS_ALREADY_PUBLISHED' using errcode = '55000';
    end if;

    if p_payload ? 'result_ids' and p_payload->'result_ids' is not null then
      if jsonb_typeof(p_payload->'result_ids') <> 'array'
        or jsonb_array_length(p_payload->'result_ids') < 1
        or jsonb_array_length(p_payload->'result_ids') > 200
      then
        raise exception 'EXAM_RESULT_ENTRIES_INVALID' using errcode = '22023';
      end if;
      if exists (
        select 1 from jsonb_array_elements_text(p_payload->'result_ids') r(value)
        where value !~* '^[0-9a-f-]{36}$'
      ) then
        raise exception 'EXAM_RESULT_ENTRIES_INVALID' using errcode = '22023';
      end if;
      if (select count(distinct value::uuid) from jsonb_array_elements_text(p_payload->'result_ids') r(value))
        <> jsonb_array_length(p_payload->'result_ids')
      then
        raise exception 'DUPLICATE_RESULT_ENTRY' using errcode = '23505';
      end if;

      for v_result in
        select r.*
        from public.academic_student_exam_results r
        join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
        where r.institute_id = p_institute_id
          and s.exam_id = p_exam_id
          and r.id in (select value::uuid from jsonb_array_elements_text(p_payload->'result_ids'))
        for update of r
      loop
        if v_result.attendance_status = 'pending'
          or (v_result.attendance_status = 'present' and v_result.marks_obtained is null)
        then
          raise exception 'EXAM_RESULTS_INCOMPLETE' using errcode = '23514';
        end if;

        select * into v_paper from public.academic_exam_subjects s where s.institute_id = p_institute_id and s.id = v_result.exam_subject_id;
        if not private.professor_can_grade_exam_paper(p_institute_id, p_exam_id, v_paper.subject_id) then
          raise exception 'PROFESSOR_SUBJECT_SCOPE_DENIED' using errcode = '42501';
        end if;

        v_before := jsonb_build_object(
          'reviewed_by', v_result.reviewed_by,
          'reviewed_at', v_result.reviewed_at
        );

        update public.academic_student_exam_results
        set reviewed_by = v_member, reviewed_at = now()
        where institute_id = p_institute_id and id = v_result.id
        returning * into v_updated;

        insert into public.academic_exam_result_events(
          institute_id, exam_id, result_id, event_type, previous_state, new_state, reason, actor_member_id
        )
        values (
          p_institute_id, p_exam_id, v_updated.id, 'reviewed', v_before,
          jsonb_build_object('reviewed_by', v_updated.reviewed_by, 'reviewed_at', v_updated.reviewed_at),
          null, v_member
        );

        v_updated_ids := array_append(v_updated_ids, v_updated.id);
        v_count := v_count + 1;
      end loop;

      if v_count <> jsonb_array_length(p_payload->'result_ids') then
        raise exception 'EXAM_RESULT_NOT_FOUND' using errcode = 'P0002';
      end if;
    else
      for v_result in
        select r.*
        from public.academic_student_exam_results r
        join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
        where r.institute_id = p_institute_id
          and s.exam_id = p_exam_id
          and r.attendance_status <> 'pending'
          and (r.attendance_status <> 'present' or r.marks_obtained is not null)
        for update of r
      loop
        select * into v_paper from public.academic_exam_subjects s where s.institute_id = p_institute_id and s.id = v_result.exam_subject_id;
        if not private.professor_can_grade_exam_paper(p_institute_id, p_exam_id, v_paper.subject_id) then
          raise exception 'PROFESSOR_SUBJECT_SCOPE_DENIED' using errcode = '42501';
        end if;

        v_before := jsonb_build_object(
          'reviewed_by', v_result.reviewed_by,
          'reviewed_at', v_result.reviewed_at
        );

        update public.academic_student_exam_results
        set reviewed_by = v_member, reviewed_at = now()
        where institute_id = p_institute_id and id = v_result.id
        returning * into v_updated;

        insert into public.academic_exam_result_events(
          institute_id, exam_id, result_id, event_type, previous_state, new_state, reason, actor_member_id
        )
        values (
          p_institute_id, p_exam_id, v_updated.id, 'reviewed', v_before,
          jsonb_build_object('reviewed_by', v_updated.reviewed_by, 'reviewed_at', v_updated.reviewed_at),
          null, v_member
        );

        v_updated_ids := array_append(v_updated_ids, v_updated.id);
        v_count := v_count + 1;
      end loop;
    end if;

    return jsonb_build_object(
      'exam_id', p_exam_id,
      'reviewed_count', v_count,
      'result_ids', to_jsonb(v_updated_ids)
    );

  elsif p_action = 'publish_results' then
    if v_exam.status <> 'completed' then
      raise exception 'EXAM_NOT_COMPLETED' using errcode = '55000';
    end if;
    if v_exam.results_published_at is not null then
      raise exception 'EXAM_RESULTS_ALREADY_PUBLISHED' using errcode = '55000';
    end if;

    select
      count(*),
      count(*) filter (where r.attendance_status = 'pending'),
      count(*) filter (where r.attendance_status = 'present' and r.marks_obtained is null)
    into v_total_rows, v_pending_count, v_ungraded_present_count
    from public.academic_student_exam_results r
    join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
    where r.institute_id = p_institute_id and s.exam_id = p_exam_id;

    if v_total_rows = 0 then
      raise exception 'EXAM_ROSTER_EMPTY' using errcode = '23514';
    end if;
    if v_pending_count > 0 or v_ungraded_present_count > 0 then
      raise exception 'EXAM_RESULTS_INCOMPLETE' using errcode = '23514';
    end if;

    v_published_at := now();
    update public.academic_exams
    set results_published_at = v_published_at, results_published_by = v_member
    where institute_id = p_institute_id and id = p_exam_id;

    insert into public.academic_exam_result_events(
      institute_id, exam_id, result_id, event_type, previous_state, new_state, reason, actor_member_id
    )
    values (
      p_institute_id, p_exam_id, null, 'published',
      jsonb_build_object('results_published_at', null, 'results_published_by', null),
      jsonb_build_object('results_published_at', v_published_at, 'results_published_by', v_member, 'total_results', v_total_rows),
      nullif(btrim(p_payload->>'reason'), ''),
      v_member
    );

    return jsonb_build_object(
      'exam_id', p_exam_id,
      'results_published_at', v_published_at,
      'results_published_by', v_member,
      'total_results', v_total_rows
    );

  elsif p_action = 'correct_result' then
    if v_exam.results_published_at is null then
      raise exception 'EXAM_RESULTS_NOT_PUBLISHED' using errcode = '55000';
    end if;
    if coalesce(p_payload->>'result_id', '') !~* '^[0-9a-f-]{36}$' then
      raise exception 'EXAM_RESULT_ENTRIES_INVALID' using errcode = '22023';
    end if;

    v_result_id := (p_payload->>'result_id')::uuid;
    v_reason := nullif(btrim(p_payload->>'reason'), '');
    if v_reason is null or char_length(v_reason) > 1000 then
      raise exception 'CORRECTION_REASON_REQUIRED' using errcode = '22023';
    end if;

    select r.* into v_result
    from public.academic_student_exam_results r
    join public.academic_exam_subjects s on s.institute_id = r.institute_id and s.id = r.exam_subject_id
    where r.institute_id = p_institute_id and s.exam_id = p_exam_id and r.id = v_result_id
    for update of r;

    if not found then
      raise exception 'EXAM_RESULT_NOT_FOUND' using errcode = 'P0002';
    end if;

    select * into v_paper
    from public.academic_exam_subjects s
    where s.institute_id = p_institute_id and s.id = v_result.exam_subject_id;

    v_status := p_payload->>'attendance_status';
    if v_status is null or v_status not in ('present', 'absent', 'excused') then
      raise exception 'EXAM_RESULT_STATUS_INVALID' using errcode = '22023';
    end if;

    v_marks := null;
    if p_payload ? 'marks_obtained' and p_payload->>'marks_obtained' is not null then
      v_raw_marks := p_payload->>'marks_obtained';
      if v_raw_marks !~ '^-?[0-9]+(\.[0-9]{1,2})?$' then
        raise exception 'INVALID_MARKS' using errcode = '22023';
      end if;
      v_marks := v_raw_marks::numeric(8,2);
      if v_marks < 0 or v_marks > v_paper.max_marks then
        raise exception 'INVALID_MARKS' using errcode = '23514';
      end if;
    end if;

    if v_status = 'present' and v_marks is null then
      raise exception 'EXAM_RESULTS_INCOMPLETE' using errcode = '23514';
    end if;
    if v_status <> 'present' and v_marks is not null then
      raise exception 'MARKS_NOT_ALLOWED_FOR_STATUS' using errcode = '23514';
    end if;

    v_remarks := case
      when p_payload ? 'remarks' then nullif(btrim(p_payload->>'remarks'), '')
      else v_result.remarks
    end;

    v_before := jsonb_build_object(
      'attendance_status', v_result.attendance_status,
      'marks_obtained', v_result.marks_obtained,
      'remarks', v_result.remarks,
      'entered_by', v_result.entered_by
    );

    update public.academic_student_exam_results
    set
      attendance_status = v_status,
      marks_obtained = v_marks,
      remarks = v_remarks,
      entered_by = v_member
    where institute_id = p_institute_id and id = v_result.id
    returning * into v_updated;

    v_after := jsonb_build_object(
      'attendance_status', v_updated.attendance_status,
      'marks_obtained', v_updated.marks_obtained,
      'remarks', v_updated.remarks,
      'entered_by', v_updated.entered_by
    );

    insert into public.academic_exam_result_events(
      institute_id, exam_id, result_id, event_type, previous_state, new_state, reason, actor_member_id
    )
    values (
      p_institute_id, p_exam_id, v_updated.id, 'corrected', v_before, v_after, v_reason, v_member
    );

    return jsonb_build_object(
      'exam_id', p_exam_id,
      'result_id', v_updated.id,
      'attendance_status', v_updated.attendance_status,
      'marks_obtained', v_updated.marks_obtained,
      'remarks', v_updated.remarks
    );
  end if;

  raise exception 'EXAM_RESULT_ACTION_INVALID' using errcode = '22023';
end;
$$;

revoke all on function public.manage_academic_exam_results(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.manage_academic_exam_results(uuid, text, uuid, jsonb) to authenticated;

comment on table public.academic_exam_result_events is
  'BE-12 append-only audit log for marks entry, review, publication, and post-publication corrections (DEC-2026-042).';
comment on function public.manage_academic_exam_results(uuid, text, uuid, jsonb) is
  'BE-12 atomic transactional RPC for bulk marks entry, review, exam-wide publication, and reasoned post-publication corrections.';
