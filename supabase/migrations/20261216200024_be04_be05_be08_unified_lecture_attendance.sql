-- Unified reception scanner flow for lecture attendance, daily attendance and
-- course-specific overdue-fee decisions. All writes stay in this RPC transaction.

alter table public.academic_attendance_events
  add column idempotency_key text;
alter table public.academic_attendance_events
  drop constraint chk_academic_attendance_events_type;
alter table public.academic_attendance_events
  add constraint chk_academic_attendance_events_type check (event_type in (
    'session_created', 'student_marked', 'student_updated', 'student_corrected',
    'finalized', 'reopened', 'lecture_cancelled', 'fee_approval_approved', 'fee_approval_denied'
  ));
alter table public.academic_attendance_events
  drop constraint chk_academic_attendance_events_reason;
alter table public.academic_attendance_events
  add constraint chk_academic_attendance_events_reason check (
    event_type not in ('student_corrected', 'reopened', 'fee_approval_approved', 'fee_approval_denied')
    or nullif(btrim(reason), '') is not null
  );
create unique index uq_academic_attendance_events_idempotency
  on public.academic_attendance_events(institute_id, idempotency_key)
  where idempotency_key is not null;

-- Professors retain read access. Receptionists operate the scanner through the
-- institute-attendance permission and may read the resulting academic record.
delete from public.institute_role_permissions rp
using public.institute_roles r, public.institute_permissions p
where rp.institute_id = r.institute_id and rp.role_id = r.id
  and rp.permission_id = p.id and r.system_key = 'professor'
  and p.key = 'academic.attendance.manage';

insert into public.institute_role_permissions(institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
join public.institute_permissions p on p.key = 'academic.attendance.read'
where r.system_key in ('professor', 'receptionist')
on conflict do nothing;

alter function private.initialize_institute_roles(uuid)
  rename to initialize_institute_roles_be_unified_attendance_base;
create function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  v_result := private.initialize_institute_roles_be_unified_attendance_base(p_institute_id);
  delete from public.institute_role_permissions rp
  using public.institute_roles r, public.institute_permissions p
  where rp.institute_id = r.institute_id and rp.role_id = r.id
    and rp.permission_id = p.id and r.institute_id = p_institute_id
    and r.system_key = 'professor' and p.key = 'academic.attendance.manage';
  insert into public.institute_role_permissions(institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id
  from public.institute_roles r join public.institute_permissions p
    on (r.system_key = 'professor' and p.key = 'academic.attendance.read')
    or (r.system_key = 'receptionist' and p.key = 'academic.attendance.read')
  where r.institute_id = p_institute_id
  on conflict do nothing;
  return v_result;
end;
$$;
revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
revoke all on function private.initialize_institute_roles_be_unified_attendance_base(uuid) from public, anon, authenticated;
grant execute on function private.initialize_institute_roles(uuid) to service_role;

create or replace function private.mark_daily_attendance_for_lecture(
  p_institute_id uuid,
  p_student_id uuid,
  p_enrollment_id uuid,
  p_batch_id uuid,
  p_attendance_date date,
  p_actor_member_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_assignment public.student_batch_assignments%rowtype;
  v_session public.academic_attendance_sessions%rowtype;
  v_record public.academic_student_attendance%rowtype;
  v_insert_count integer;
begin
  select a.* into v_assignment
  from public.student_batch_assignments a
  join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
  where a.institute_id = p_institute_id and a.enrollment_id = p_enrollment_id
    and e.student_id = p_student_id and e.status = 'active' and a.batch_id = p_batch_id
    and a.start_date <= p_attendance_date and (a.end_date is null or a.end_date >= p_attendance_date)
    and coalesce(e.start_date, e.admission_date) <= p_attendance_date
  for update of e, a;
  if not found then
    return jsonb_build_object('outcome', 'skipped', 'reason', 'no_effective_assignment',
      'attendance_date', p_attendance_date, 'attendance_session_id', null, 'record_id', null);
  end if;

  insert into public.academic_attendance_sessions(
    institute_id, batch_id, lecture_id, attendance_date, attendance_type, status, marked_by
  ) values (p_institute_id, p_batch_id, null, p_attendance_date, 'daily', 'draft', p_actor_member_id)
  on conflict (institute_id, batch_id, attendance_date) where attendance_type = 'daily' do nothing;
  get diagnostics v_insert_count = row_count;
  select * into v_session from public.academic_attendance_sessions s
  where s.institute_id = p_institute_id and s.batch_id = p_batch_id
    and s.attendance_date = p_attendance_date and s.attendance_type = 'daily'
  for update;
  if not found then raise exception 'RECEPTION_DAILY_ATTENDANCE_SESSION_FAILED'; end if;
  if v_insert_count=1 then
    insert into public.academic_attendance_events(
      institute_id,attendance_session_id,actor_member_id,event_type,after_state
    ) values (p_institute_id,v_session.id,p_actor_member_id,'session_created',to_jsonb(v_session));
  end if;
  if v_session.status <> 'draft' then
    return jsonb_build_object('outcome', 'skipped',
      'reason', case when v_session.status = 'finalized' then 'finalized_session' else 'session_not_draft' end,
      'attendance_date', p_attendance_date, 'attendance_session_id', v_session.id, 'record_id', null);
  end if;

  select * into v_record from public.academic_student_attendance a
  where a.institute_id = p_institute_id and a.attendance_session_id = v_session.id
    and a.batch_assignment_id = v_assignment.id for update;
  if found then
    return jsonb_build_object('outcome', 'already_marked',
      'reason', case when v_record.status = 'present' then null else 'existing_manual_mark' end,
      'attendance_date', p_attendance_date, 'attendance_session_id', v_session.id,
      'record_id', v_record.id, 'status', v_record.status);
  end if;

  insert into public.academic_student_attendance(
    institute_id, attendance_session_id, batch_assignment_id, status, remarks, marked_by
  ) values (p_institute_id, v_session.id, v_assignment.id, 'present', null, p_actor_member_id)
  returning * into v_record;
  insert into public.academic_attendance_events(
    institute_id, attendance_session_id, attendance_record_id, actor_member_id,
    event_type, before_state, after_state
  ) values (p_institute_id, v_session.id, v_record.id, p_actor_member_id,
    'student_marked', '{}'::jsonb, to_jsonb(v_record));
  return jsonb_build_object('outcome', 'marked', 'reason', null,
    'attendance_date', p_attendance_date, 'attendance_session_id', v_session.id,
    'record_id', v_record.id, 'status', v_record.status);
end;
$$;
revoke all on function private.mark_daily_attendance_for_lecture(uuid, uuid, uuid, uuid, date, uuid)
  from public, anon, authenticated;

create or replace function public.manage_institute_attendance_visit(
  p_institute_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_timezone text;
  v_now timestamptz := clock_timestamp();
  v_reception_payload jsonb;
  v_visit_json jsonb;
  v_visit public.institute_attendance_visits%rowtype;
  v_card public.student_id_cards%rowtype;
  v_student public.students%rowtype;
  v_branch public.institute_branches%rowtype;
  v_lecture public.academic_lectures%rowtype;
  v_batch public.academic_batches%rowtype;
  v_course public.academic_courses%rowtype;
  v_enrollment public.student_enrollments%rowtype;
  v_assignment public.student_batch_assignments%rowtype;
  v_session public.academic_attendance_sessions%rowtype;
  v_record public.academic_student_attendance%rowtype;
  v_event public.academic_attendance_events%rowtype;
  v_card_token text;
  v_student_id uuid;
  v_branch_id uuid;
  v_lecture_id uuid;
  v_enrollment_id uuid;
  v_visit_id uuid;
  v_decision text;
  v_attendance_source text;
  v_reason text;
  v_idempotency_key text;
  v_scan_at timestamptz;
  v_attendance_date date;
  v_effective_date date;
  v_candidate_count integer;
  v_candidates jsonb := '[]'::jsonb;
  v_candidate_enrollments jsonb := '[]'::jsonb;
  v_fee_enabled boolean := false;
  v_fee_agreement_id uuid;
  v_overdue_amount numeric(14,2) := 0;
  v_currency text;
  v_overdue_installments jsonb := '[]'::jsonb;
  v_fee_snapshot jsonb;
  v_daily jsonb;
  v_reception_created boolean := false;
  v_result jsonb;
  v_owner_auth_id uuid;
  v_subscription public.platform_subscriptions%rowtype;
  v_entitlement record;
  v_insert_count integer;
  v_student_name text;
  v_photo_url text;
  v_installment record;
begin
  if p_action not in ('check_in', 'check_out', 'manual', 'correct', 'fee_decision') then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if v_member is null then raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501'; end if;

  if p_action in ('check_out', 'correct') then
    return public.manage_institute_attendance_visit_pre_daily(p_institute_id, p_action, p_payload);
  end if;
  if p_institute_id not in (select private.user_institute_ids())
     or not private.has_institute_permission(p_institute_id, 'institute.attendance.manage') then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.institutes i where i.id = p_institute_id and i.status = 'active') then
    raise exception 'INSTITUTE_NOT_ACTIVE' using errcode = '42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
  select i.timezone into v_timezone from public.institutes i where i.id = p_institute_id;
  if v_timezone is null then raise exception 'INSTITUTE_TIMEZONE_NOT_FOUND'; end if;

  if p_action = 'fee_decision' then
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
      where k <> all(array['branch_id','card_token','student_id','visit_id','lecture_id','enrollment_id','decision','reason','idempotency_key'])) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    begin
      v_branch_id := (p_payload->>'branch_id')::uuid;
      v_visit_id := (p_payload->>'visit_id')::uuid;
      v_lecture_id := (p_payload->>'lecture_id')::uuid;
      v_enrollment_id := nullif(p_payload->>'enrollment_id','')::uuid;
    exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
    v_card_token := nullif(btrim(p_payload->>'card_token'), '');
    v_student_id := nullif(p_payload->>'student_id', '')::uuid;
    v_decision := p_payload->>'decision';
    v_reason := nullif(btrim(p_payload->>'reason'), '');
    v_idempotency_key := nullif(btrim(p_payload->>'idempotency_key'), '');
    if (v_card_token is null) = (v_student_id is null) or v_branch_id is null or v_visit_id is null
       or v_lecture_id is null or v_enrollment_id is null or v_decision not in ('approve','deny')
       or v_reason is null or char_length(v_reason) > 1000
       or v_idempotency_key is null or char_length(v_idempotency_key) > 128 then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
  else
    if p_action = 'check_in' then
      if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
        where k <> all(array['branch_id','card_token','lecture_id','enrollment_id'])) then
        raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
      end if;
      v_card_token := nullif(btrim(p_payload->>'card_token'), '');
    elsif p_action = 'manual' then
      if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
        where k <> all(array['branch_id','student_id','checked_in_at','checked_out_at','reason','lecture_id','enrollment_id'])) then
        raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
      end if;
      v_student_id := nullif(p_payload->>'student_id', '')::uuid;
    else
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    begin
      v_branch_id := (p_payload->>'branch_id')::uuid;
      v_lecture_id := nullif(p_payload->>'lecture_id','')::uuid;
      v_enrollment_id := nullif(p_payload->>'enrollment_id','')::uuid;
    exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
    if v_branch_id is null or (p_action = 'check_in' and v_card_token is null)
       or (p_action = 'manual' and v_student_id is null) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
  end if;

  if not private.has_branch_access(p_institute_id, v_branch_id) then
    raise exception 'ATTENDANCE_BRANCH_ACCESS_DENIED' using errcode = '42501';
  end if;
  select * into v_branch from public.institute_branches b
  where b.institute_id = p_institute_id and b.id = v_branch_id for share;
  if not found then raise exception 'ATTENDANCE_BRANCH_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_branch.status <> 'active' then raise exception 'ATTENDANCE_BRANCH_INACTIVE' using errcode = '23514'; end if;

  if v_card_token is not null then
    select * into v_card from public.student_id_cards c
    where c.institute_id = p_institute_id and c.card_token = v_card_token and c.status = 'active';
    if not found then raise exception 'ATTENDANCE_CARD_INVALID' using errcode = 'P0002'; end if;
    v_student_id := v_card.student_id;
  end if;
  select * into v_student from public.students s
  where s.institute_id = p_institute_id and s.id = v_student_id for update;
  if not found or v_student.status <> 'active' then
    raise exception 'ATTENDANCE_STUDENT_INACTIVE' using errcode = '23514';
  end if;
  if v_card_token is not null then
    select * into v_card from public.student_id_cards c
    where c.institute_id=p_institute_id and c.card_token=v_card_token and c.student_id=v_student_id and c.status='active'
    for share;
    if not found then raise exception 'ATTENDANCE_CARD_INVALID' using errcode='P0002'; end if;
  end if;
  v_attendance_source := case when v_card_token is not null then 'card_scan' else 'manual' end;
  v_student_name := concat_ws(' ', v_student.first_name, v_student.last_name);
  v_photo_url := v_student.photo_url;

  if p_action = 'fee_decision' then
    select * into v_visit from public.institute_attendance_visits v
    where v.institute_id = p_institute_id and v.id = v_visit_id and v.student_id = v_student_id for update;
    if not found or v_visit.status = 'voided' then raise exception 'ATTENDANCE_VISIT_NOT_FOUND' using errcode = 'P0002'; end if;
    v_scan_at := v_visit.checked_in_at;
    v_attendance_date := (v_scan_at at time zone v_timezone)::date;
  else
    if p_action = 'manual' then
      begin
        v_scan_at := coalesce((p_payload->>'checked_in_at')::timestamptz, v_now);
        if v_scan_at > v_now or (nullif(p_payload->>'checked_out_at','') is not null
          and ((p_payload->>'checked_out_at')::timestamptz > v_now
            or (p_payload->>'checked_out_at')::timestamptz <= v_scan_at)) then
          raise exception 'ATTENDANCE_INVALID_TIME_RANGE' using errcode = '22023';
        end if;
      exception when invalid_datetime_format or datetime_field_overflow then
        raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
      end;
      if nullif(btrim(p_payload->>'reason'), '') is null or char_length(btrim(p_payload->>'reason')) > 1000 then
        raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
      end if;
    else
      v_scan_at := v_now;
    end if;
    v_attendance_date := (v_scan_at at time zone v_timezone)::date;

    v_reception_payload := case when p_action = 'check_in'
      then jsonb_build_object('branch_id', v_branch_id, 'card_token', v_card_token)
      else jsonb_build_object('branch_id', v_branch_id, 'student_id', v_student_id,
        'checked_in_at', v_scan_at, 'checked_out_at', p_payload->'checked_out_at', 'reason', p_payload->>'reason') end;
    begin
      v_visit_json := public.manage_institute_attendance_visit_pre_daily(p_institute_id, p_action, v_reception_payload);
      v_reception_created := true;
    exception when others then
      if not ((p_action='check_in' and sqlerrm='ATTENDANCE_VISIT_ALREADY_OPEN')
        or (p_action='manual' and v_lecture_id is not null and sqlerrm='ATTENDANCE_VISIT_OVERLAP')) then raise; end if;
      select * into v_visit from public.institute_attendance_visits x
      where x.institute_id = p_institute_id and x.student_id = v_student_id
        and x.attendance_date = v_attendance_date and x.status = 'open'
      order by x.checked_in_at desc, x.id limit 1 for update;
      if not found then raise; end if;
      v_visit_json := to_jsonb(v_visit);
      v_reception_created := false;
    end;
    v_visit_id := (v_visit_json->>'id')::uuid;
  end if;

  if p_action = 'fee_decision' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_institute_id::text || ':' || v_idempotency_key, 0));
    select * into v_event from public.academic_attendance_events e
    where e.institute_id = p_institute_id and e.idempotency_key = v_idempotency_key for update;
    if found then
      if v_event.event_type not in ('fee_approval_approved','fee_approval_denied')
         or v_event.after_state->>'student_id' is distinct from v_student_id::text
         or v_event.after_state->>'enrollment_id' is distinct from v_enrollment_id::text
         or v_event.after_state->>'decision' is distinct from v_decision
         or v_event.after_state->>'branch_id' is distinct from v_branch_id::text
         or v_event.after_state->>'lecture_id' is distinct from v_lecture_id::text then
        raise exception 'ATTENDANCE_IDEMPOTENCY_KEY_REUSE' using errcode = '23505';
      end if;
      return jsonb_set(
        coalesce(v_event.after_state->'response', jsonb_build_object('outcome', case when v_event.event_type='fee_approval_approved' then 'recorded' else 'attendance_denied' end)),
        '{approval,event_id}', to_jsonb(v_event.id), true
      );
    end if;
  end if;

  -- Resolve only lectures scheduled for this institute-local attendance date and
  -- the reception branch. A supplied lecture_id is never replaced by another one.
  if v_lecture_id is null then
    with eligible_lectures as (
      select distinct l.id,coalesce(l.title,s.name) title,c.id course_id,c.name course_name,
        b.id batch_id,b.name batch_name,s.id subject_id,s.name subject_name,b.branch_id,
        l.starts_at,l.ends_at,l.status
      from public.academic_lectures l
      join public.academic_batches b on b.institute_id=l.institute_id and b.id=l.batch_id
      join public.academic_courses c on c.institute_id=b.institute_id and c.id=b.course_id
      left join public.academic_subjects s on s.institute_id=l.institute_id and s.id=l.subject_id
      join public.student_enrollments e on e.institute_id=b.institute_id and e.student_id=v_student_id
        and e.course_id=b.course_id and e.branch_id=b.branch_id and e.status='active'
      join public.student_batch_assignments a on a.institute_id=e.institute_id and a.enrollment_id=e.id and a.batch_id=b.id
        and a.start_date <= v_attendance_date and (a.end_date is null or a.end_date >= v_attendance_date)
      where l.institute_id=p_institute_id and b.branch_id=v_branch_id and b.status='active' and c.status='active'
        and l.status in ('in_progress','completed')
        and (l.starts_at at time zone v_timezone)::date=v_attendance_date
        and coalesce(e.start_date,e.admission_date)<=v_attendance_date
        and (v_enrollment_id is null or e.id=v_enrollment_id)
    )
    select count(*), coalesce(jsonb_agg(jsonb_build_object(
      'lecture_id',id,'title',title,'course_id',course_id,'course_name',course_name,
      'batch_id',batch_id,'batch_name',batch_name,'subject_id',subject_id,'subject_name',subject_name,
      'branch_id',branch_id,'starts_at',starts_at,'ends_at',ends_at,'status',status
    ) order by starts_at), '[]'::jsonb)
    into v_candidate_count,v_candidates from eligible_lectures;
    if v_candidate_count > 1 then
      return jsonb_build_object('outcome','lecture_selection_required',
        'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
        'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
        'branch',jsonb_build_object('id',v_branch.id,'code',v_branch.code,'name',v_branch.name),
        'lecture_candidates',v_candidates,'attendance',jsonb_build_object('recorded',false));
    end if;
    if v_candidate_count = 0 then
      with scheduled_lectures as (
        select distinct l.id,coalesce(l.title,s.name) title,c.id course_id,c.name course_name,
          b.id batch_id,b.name batch_name,b.branch_id,l.starts_at,l.ends_at,l.status
        from public.academic_lectures l
        join public.academic_batches b on b.institute_id=l.institute_id and b.id=l.batch_id
        join public.academic_courses c on c.institute_id=b.institute_id and c.id=b.course_id
        left join public.academic_subjects s on s.institute_id=l.institute_id and s.id=l.subject_id
        join public.student_enrollments e on e.institute_id=b.institute_id and e.student_id=v_student_id
          and e.course_id=b.course_id and e.branch_id=b.branch_id and e.status='active'
        join public.student_batch_assignments a on a.institute_id=e.institute_id and a.enrollment_id=e.id and a.batch_id=b.id
          and a.start_date <= v_attendance_date and (a.end_date is null or a.end_date >= v_attendance_date)
        where l.institute_id=p_institute_id and b.branch_id=v_branch_id and b.status='active' and c.status='active'
          and l.status='scheduled' and (l.starts_at at time zone v_timezone)::date=v_attendance_date
          and coalesce(e.start_date,e.admission_date)<=v_attendance_date
          and (v_enrollment_id is null or e.id=v_enrollment_id)
      )
      select count(*),coalesce(jsonb_agg(jsonb_build_object(
        'lecture_id',id,'title',title,'course_id',course_id,'course_name',course_name,
        'batch_id',batch_id,'batch_name',batch_name,'branch_id',branch_id,
        'starts_at',starts_at,'ends_at',ends_at,'status',status
      ) order by starts_at),'[]'::jsonb)
      into v_candidate_count,v_candidates from scheduled_lectures;
      return jsonb_build_object('outcome',case when v_candidate_count>0 then 'attendance_window_restricted' else 'no_applicable_lecture' end,
        'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
        'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
        'branch',jsonb_build_object('id',v_branch.id,'code',v_branch.code,'name',v_branch.name),
        'lecture_candidates',v_candidates,'attendance',jsonb_build_object('recorded',false));
    end if;
    v_lecture_id := (v_candidates->0->>'lecture_id')::uuid;
  end if;

  select * into v_lecture from public.academic_lectures l
  where l.institute_id=p_institute_id and l.id=v_lecture_id for update;
  if not found then raise exception 'ATTENDANCE_LECTURE_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into v_batch from public.academic_batches b
  where b.institute_id=p_institute_id and b.id=v_lecture.batch_id;
  select * into v_course from public.academic_courses c
  where c.institute_id=p_institute_id and c.id=v_batch.course_id;
  if v_batch.branch_id <> v_branch_id then raise exception 'ATTENDANCE_LECTURE_BRANCH_MISMATCH' using errcode = '23514'; end if;
  if v_lecture.status='cancelled' then raise exception 'ATTENDANCE_LECTURE_CANCELLED' using errcode = '23514'; end if;
  if v_lecture.status not in ('in_progress','completed') then raise exception 'ATTENDANCE_LECTURE_NOT_MARKABLE' using errcode = '23514'; end if;
  v_effective_date := (v_lecture.starts_at at time zone v_timezone)::date;
  if v_effective_date <> v_attendance_date then raise exception 'ATTENDANCE_LECTURE_DATE_MISMATCH' using errcode = '23514'; end if;
  if v_batch.status <> 'active' or v_course.status <> 'active' then raise exception 'ATTENDANCE_ENROLLMENT_MISMATCH' using errcode = '23514'; end if;

  select count(*) into v_candidate_count
  from public.student_enrollments e
  join public.student_batch_assignments a on a.institute_id=e.institute_id and a.enrollment_id=e.id
  where e.institute_id=p_institute_id and e.id=v_enrollment_id
    and e.student_id=v_student_id and e.course_id=v_batch.course_id and e.branch_id=v_batch.branch_id
    and e.status='active' and a.batch_id=v_batch.id and a.start_date<=v_effective_date
    and (a.end_date is null or a.end_date>=v_effective_date)
    and coalesce(e.start_date,e.admission_date)<=v_effective_date;
  if v_enrollment_id is null then
    select count(*), coalesce(jsonb_agg(jsonb_build_object(
      'enrollment_id', e.id, 'enrollment_code', e.enrollment_code, 'course_id', c.id,
      'course_name', c.name, 'branch_id', e.branch_id, 'batch_id', a.batch_id
    ) order by e.enrollment_code), '[]'::jsonb)
    into v_candidate_count,v_candidate_enrollments
    from public.student_enrollments e
    join public.academic_courses c on c.institute_id=e.institute_id and c.id=e.course_id
    join public.student_batch_assignments a on a.institute_id=e.institute_id and a.enrollment_id=e.id
    where e.institute_id=p_institute_id and e.student_id=v_student_id and e.course_id=v_batch.course_id
      and e.branch_id=v_batch.branch_id and e.status='active' and a.batch_id=v_batch.id
      and a.start_date<=v_effective_date and (a.end_date is null or a.end_date>=v_effective_date)
      and coalesce(e.start_date,e.admission_date)<=v_effective_date;
    if v_candidate_count > 1 then
      return jsonb_build_object('outcome','enrollment_selection_required',
        'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
        'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
        'lecture',jsonb_build_object('id',v_lecture.id,'title',coalesce(v_lecture.title,v_course.name),'course_id',v_course.id,'course_name',v_course.name,'batch_id',v_batch.id,'batch_name',v_batch.name,'branch_id',v_batch.branch_id,'starts_at',v_lecture.starts_at,'ends_at',v_lecture.ends_at,'status',v_lecture.status),
        'enrollment_candidates',v_candidate_enrollments,'attendance',jsonb_build_object('recorded',false));
    end if;
    if v_candidate_count=1 then
      select e.id into v_enrollment_id from public.student_enrollments e
      join public.student_batch_assignments a on a.institute_id=e.institute_id and a.enrollment_id=e.id
      where e.institute_id=p_institute_id and e.student_id=v_student_id and e.course_id=v_batch.course_id
        and e.branch_id=v_batch.branch_id and e.status='active' and a.batch_id=v_batch.id
        and a.start_date<=v_effective_date and (a.end_date is null or a.end_date>=v_effective_date)
        and coalesce(e.start_date,e.admission_date)<=v_effective_date;
    end if;
  end if;
  if v_candidate_count = 0 then raise exception 'ATTENDANCE_ENROLLMENT_MISMATCH' using errcode = '23514'; end if;
  select * into v_enrollment from public.student_enrollments e
  where e.institute_id=p_institute_id and e.id=v_enrollment_id and e.student_id=v_student_id for update;
  if not found or v_enrollment.status <> 'active' or v_enrollment.course_id <> v_batch.course_id
     or v_enrollment.branch_id <> v_batch.branch_id then
    raise exception 'ATTENDANCE_ENROLLMENT_MISMATCH' using errcode = '23514';
  end if;
  select * into v_assignment from public.student_batch_assignments a
  where a.institute_id=p_institute_id and a.enrollment_id=v_enrollment.id and a.batch_id=v_batch.id
    and a.start_date<=v_effective_date and (a.end_date is null or a.end_date>=v_effective_date)
  for update;
  if not found then raise exception 'ATTENDANCE_BATCH_MISMATCH' using errcode = '23514'; end if;

  insert into public.academic_attendance_sessions(
    institute_id,batch_id,lecture_id,attendance_date,attendance_type,status,marked_by
  ) values (p_institute_id,v_batch.id,v_lecture.id,v_effective_date,'lecture','draft',v_member)
  on conflict (institute_id,lecture_id) where attendance_type='lecture' do nothing;
  get diagnostics v_insert_count = row_count;
  select * into v_session from public.academic_attendance_sessions s
  where s.institute_id=p_institute_id and s.lecture_id=v_lecture.id and s.attendance_type='lecture'
  for update;
  if not found then raise exception 'ATTENDANCE_SESSION_CREATE_FAILED'; end if;
  if v_insert_count=1 then
    insert into public.academic_attendance_events(
      institute_id,attendance_session_id,actor_member_id,event_type,after_state
    ) values (p_institute_id,v_session.id,v_member,'session_created',to_jsonb(v_session));
  end if;
  if v_session.status='cancelled' then raise exception 'ATTENDANCE_SESSION_CANCELLED' using errcode='23514'; end if;
  if v_session.status='finalized' then
    return jsonb_build_object('outcome','attendance_finalized',
      'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
      'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
      'lecture',jsonb_build_object('id',v_lecture.id,'title',coalesce(v_lecture.title,v_course.name),'course_id',v_course.id,'course_name',v_course.name,'batch_id',v_batch.id,'batch_name',v_batch.name,'branch_id',v_batch.branch_id,'starts_at',v_lecture.starts_at,'ends_at',v_lecture.ends_at,'status',v_lecture.status),
      'attendance',jsonb_build_object('recorded',false,'session_id',v_session.id));
  end if;
  select * into v_record from public.academic_student_attendance a
  where a.institute_id=p_institute_id and a.attendance_session_id=v_session.id
    and a.batch_assignment_id=v_assignment.id for update;
  if found then
    return jsonb_build_object('outcome','already_recorded',
      'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
      'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
      'lecture',jsonb_build_object('id',v_lecture.id,'title',coalesce(v_lecture.title,v_course.name),'course_id',v_course.id,'course_name',v_course.name,'batch_id',v_batch.id,'batch_name',v_batch.name,'branch_id',v_batch.branch_id,'starts_at',v_lecture.starts_at,'ends_at',v_lecture.ends_at,'status',v_lecture.status),
      'attendance',jsonb_build_object('recorded',false,'session_id',v_session.id,'record_id',v_record.id,'status',v_record.status),
      'daily_attendance',jsonb_build_object('outcome','not_attempted','reason','lecture_already_recorded'));
  end if;

  -- `fees.enabled` is optional. Academic subscription eligibility is enforced
  -- separately; absence of the fee feature does not become a student fee block.
  v_owner_auth_id := private.resolve_institute_owner_auth_id(p_institute_id);
  select * into v_subscription from private.resolve_owner_effective_subscription(v_owner_auth_id);
  select * into v_entitlement from private.resolve_owner_feature_entitlement(
    v_subscription.id, v_subscription.plan_version_id, 'fees.enabled'
  );
  v_fee_enabled := coalesce(v_entitlement.is_enabled,false);
  if v_fee_enabled then
    select a.id, a.currency into v_fee_agreement_id,v_currency
    from public.student_fee_agreements a
    where a.institute_id=p_institute_id and a.enrollment_id=v_enrollment.id for update;
    if found then
      -- Lock effective installments and their append-only allocation ledger. Fee
      -- writes lock the agreement first, so a concurrent payment serializes here.
      perform i.id from public.student_fee_installments i
      where i.institute_id=p_institute_id and i.fee_agreement_id=v_fee_agreement_id and i.superseded_at is null
      order by i.due_date,i.installment_number,i.id for update;
      for v_installment in
        select i.id,i.name,i.due_date,i.amount,
          greatest(0,i.amount-coalesce(sum(case when x.entry_type='allocation' then x.amount else -x.amount end),0)) outstanding_amount
        from public.student_fee_installments i
        left join public.student_fee_payment_allocations x
          on x.institute_id=i.institute_id and x.installment_id=i.id
        where i.institute_id=p_institute_id and i.fee_agreement_id=v_fee_agreement_id
          and i.superseded_at is null and i.due_date < (now() at time zone 'UTC')::date
        group by i.id,i.name,i.due_date,i.amount
        order by i.due_date,i.installment_number,i.id
      loop
        if v_installment.outstanding_amount > 0 then
          v_overdue_amount := v_overdue_amount + v_installment.outstanding_amount;
          v_overdue_installments := v_overdue_installments || jsonb_build_array(jsonb_build_object(
            'installment_id',v_installment.id,'name',v_installment.name,'due_date',v_installment.due_date,
            'amount',v_installment.amount,'outstanding_amount',v_installment.outstanding_amount,
            'overdue_days',(now() at time zone 'UTC')::date-v_installment.due_date
          ));
        end if;
      end loop;
    end if;
  end if;
  v_fee_snapshot := jsonb_build_object('eligibility',case when v_overdue_amount>0 then 'overdue' else 'clear' end,
    'fee_agreement_id',v_fee_agreement_id,'currency',v_currency,
    'overdue_amount',v_overdue_amount,'installments',v_overdue_installments,
    'evaluated_on',(now() at time zone 'UTC')::date);

  if p_action='fee_decision' and v_overdue_amount=0 then
    -- The ledger was paid or adjusted after the alert; no fee override is used.
    v_decision := null;
  elsif p_action='fee_decision' and v_decision='deny' then
    v_result := jsonb_build_object('outcome','attendance_denied',
      'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
      'lecture',jsonb_build_object('id',v_lecture.id,'title',coalesce(v_lecture.title,v_course.name),'course_id',v_course.id,'course_name',v_course.name,'batch_id',v_batch.id,'batch_name',v_batch.name,'branch_id',v_batch.branch_id),
      'fee_eligibility',v_fee_snapshot,'attendance',jsonb_build_object('recorded',false),
      'approval',jsonb_build_object('decision','denied','reason',v_reason));
    insert into public.academic_attendance_events(
      institute_id,attendance_session_id,actor_member_id,event_type,reason,idempotency_key,after_state
    ) values (p_institute_id,v_session.id,v_member,'fee_approval_denied',v_reason,v_idempotency_key,
      jsonb_build_object('decision','deny','student_id',v_student_id,'enrollment_id',v_enrollment.id,
        'lecture_id',v_lecture.id,'branch_id',v_branch_id,'attendance_source',v_attendance_source,'fee_snapshot',v_fee_snapshot,
        'response',v_result)) returning * into v_event;
    return jsonb_set(v_result,'{approval,event_id}',to_jsonb(v_event.id),true);
  elsif p_action<>'fee_decision' and v_overdue_amount>0 then
    return jsonb_build_object('outcome','fee_approval_required',
      'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
      'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
      'lecture',jsonb_build_object('id',v_lecture.id,'title',coalesce(v_lecture.title,v_course.name),'course_id',v_course.id,'course_name',v_course.name,'batch_id',v_batch.id,'batch_name',v_batch.name,'branch_id',v_batch.branch_id,'starts_at',v_lecture.starts_at,'ends_at',v_lecture.ends_at,'status',v_lecture.status),
      'fee_eligibility',v_fee_snapshot,'attendance',jsonb_build_object('recorded',false),
      'approval_request',jsonb_build_object('required',true,'visit_id',v_visit_id,'lecture_id',v_lecture.id,'enrollment_id',v_enrollment.id));
  end if;

  insert into public.academic_student_attendance(
    institute_id,attendance_session_id,batch_assignment_id,status,remarks,marked_by
  ) values (p_institute_id,v_session.id,v_assignment.id,'present',null,v_member)
  on conflict (attendance_session_id,batch_assignment_id) do nothing
  returning * into v_record;
  if not found then
    select * into v_record from public.academic_student_attendance a
    where a.institute_id=p_institute_id and a.attendance_session_id=v_session.id
      and a.batch_assignment_id=v_assignment.id for update;
    return jsonb_build_object('outcome','already_recorded',
      'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
      'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
      'lecture',jsonb_build_object('id',v_lecture.id,'title',coalesce(v_lecture.title,v_course.name),'course_id',v_course.id,'course_name',v_course.name,'batch_id',v_batch.id,'batch_name',v_batch.name,'branch_id',v_batch.branch_id),
      'attendance',jsonb_build_object('recorded',false,'session_id',v_session.id,'record_id',v_record.id,'status',v_record.status));
  end if;
  insert into public.academic_attendance_events(
    institute_id,attendance_session_id,attendance_record_id,actor_member_id,event_type,before_state,after_state
  ) values (p_institute_id,v_session.id,v_record.id,v_member,'student_marked','{}'::jsonb,
    to_jsonb(v_record) || jsonb_build_object('attendance_source',v_attendance_source,
      'reception_visit_id',v_visit_id,'enrollment_id',v_enrollment.id));

  v_daily := private.mark_daily_attendance_for_lecture(
    p_institute_id,v_student_id,v_enrollment.id,v_batch.id,v_effective_date,v_member
  );
  v_result := jsonb_build_object('outcome','recorded',
    'reception',jsonb_build_object('outcome',case when v_reception_created then 'checked_in' else 'existing_visit_reused' end,'visit_created',v_reception_created),
    'visit',v_visit_json,'student',jsonb_build_object('id',v_student.id,'student_code',v_student.student_code,'name',v_student_name,'photo_url',v_photo_url),
    'lecture',jsonb_build_object('id',v_lecture.id,'title',coalesce(v_lecture.title,v_course.name),'course_id',v_course.id,'course_name',v_course.name,'batch_id',v_batch.id,'batch_name',v_batch.name,'branch_id',v_batch.branch_id,'starts_at',v_lecture.starts_at,'ends_at',v_lecture.ends_at,'status',v_lecture.status),
    'fee_eligibility',v_fee_snapshot,'attendance',jsonb_build_object('recorded',true,'session_id',v_session.id,'record_id',v_record.id,'status',v_record.status),
    'daily_attendance',v_daily,
    'approval',case when p_action='fee_decision' and v_overdue_amount>0 then jsonb_build_object('decision','approved','reason',v_reason) else null end);
  if p_action='fee_decision' and v_overdue_amount>0 then
    insert into public.academic_attendance_events(
      institute_id,attendance_session_id,attendance_record_id,actor_member_id,event_type,reason,idempotency_key,after_state
    ) values (p_institute_id,v_session.id,v_record.id,v_member,'fee_approval_approved',v_reason,v_idempotency_key,
      jsonb_build_object('decision','approve','student_id',v_student_id,'enrollment_id',v_enrollment.id,
        'lecture_id',v_lecture.id,'branch_id',v_branch_id,'attendance_source',v_attendance_source,
        'attendance_record_id',v_record.id,'fee_snapshot',v_fee_snapshot,'response',v_result)) returning * into v_event;
    v_result := jsonb_set(v_result,'{approval,event_id}',to_jsonb(v_event.id),true);
  end if;
  return v_result;
end;
$$;
revoke all on function public.manage_institute_attendance_visit(uuid,text,jsonb) from public,anon;
grant execute on function public.manage_institute_attendance_visit(uuid,text,jsonb) to authenticated;
