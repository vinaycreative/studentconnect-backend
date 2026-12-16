-- Milestone 02 / BE-11: Persistent admission draft management for the unified 3-step workflow.

create table public.admission_drafts (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  branch_id uuid,
  entry_type text not null,
  enquiry_id uuid,
  student_id uuid,
  course_id uuid,
  session_id uuid,
  batch_id uuid,
  admission_date date,
  start_date date,
  expected_end_date date,
  roll_number text,
  notes text,
  student_payload jsonb not null default '{}'::jsonb,
  fee_payload jsonb not null default '{}'::jsonb,
  intended_payment_payload jsonb not null default '{}'::jsonb,
  observed_base_amount numeric(14,2),
  current_step smallint not null default 1,
  status text not null default 'draft',
  revision integer not null default 1,
  idempotency_key text,
  completed_enrollment_id uuid,
  completed_student_id uuid,
  completed_fee_agreement_id uuid,
  completion_idempotency_key text,
  completed_by uuid,
  completed_at timestamptz,
  discarded_by uuid,
  discarded_at timestamptz,
  discard_reason text,
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_admission_drafts_institute
    foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_admission_drafts_branch
    foreign key (institute_id, branch_id) references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_enquiry
    foreign key (institute_id, enquiry_id) references public.student_enquiries(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_student
    foreign key (institute_id, student_id) references public.students(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_course
    foreign key (institute_id, course_id) references public.academic_courses(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_session
    foreign key (institute_id, session_id) references public.academic_sessions(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_batch
    foreign key (institute_id, batch_id) references public.academic_batches(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_completed_enrollment
    foreign key (institute_id, completed_enrollment_id) references public.student_enrollments(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_completed_student
    foreign key (institute_id, completed_student_id) references public.students(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_completed_agreement
    foreign key (institute_id, completed_fee_agreement_id) references public.student_fee_agreements(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_completed_by
    foreign key (institute_id, completed_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_discarded_by
    foreign key (institute_id, discarded_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_created_by
    foreign key (institute_id, created_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_admission_drafts_updated_by
    foreign key (institute_id, updated_by) references public.institute_members(institute_id, id) on delete restrict,

  constraint uq_admission_drafts_tenant_id unique (institute_id, id),
  constraint chk_admission_drafts_entry_type check (entry_type in ('direct', 'enquiry', 'existing_student')),
  constraint chk_admission_drafts_entry_refs check (
    (entry_type <> 'direct' or (enquiry_id is null and student_id is null))
    and (entry_type <> 'enquiry' or enquiry_id is not null)
    and (entry_type <> 'existing_student' or student_id is not null)
  ),
  constraint chk_admission_drafts_step check (current_step between 1 and 3),
  constraint chk_admission_drafts_status check (status in ('draft', 'completed', 'discarded')),
  constraint chk_admission_drafts_revision check (revision >= 1),
  constraint chk_admission_drafts_observed_base check (observed_base_amount is null or observed_base_amount >= 0),
  constraint chk_admission_drafts_dates check (expected_end_date is null or start_date is null or expected_end_date >= start_date),
  constraint chk_admission_drafts_student_payload check (jsonb_typeof(student_payload) = 'object'),
  constraint chk_admission_drafts_fee_payload check (jsonb_typeof(fee_payload) = 'object'),
  constraint chk_admission_drafts_payment_payload check (jsonb_typeof(intended_payment_payload) = 'object'),
  constraint chk_admission_drafts_completed check (
    status <> 'completed'
    or (
      completed_at is not null
      and completed_by is not null
      and completed_enrollment_id is not null
      and completed_student_id is not null
      and completed_fee_agreement_id is not null
    )
  ),
  constraint chk_admission_drafts_discarded check (
    status <> 'discarded'
    or (discarded_at is not null and discarded_by is not null)
  )
);

create unique index uq_admission_drafts_idempotency
  on public.admission_drafts(institute_id, idempotency_key)
  where idempotency_key is not null;

create index idx_admission_drafts_status_updated
  on public.admission_drafts(institute_id, status, updated_at desc);

create index idx_admission_drafts_branch_status
  on public.admission_drafts(institute_id, branch_id, status, updated_at desc);

create index idx_admission_drafts_entry_type
  on public.admission_drafts(institute_id, entry_type, status);

create index idx_admission_drafts_enquiry
  on public.admission_drafts(institute_id, enquiry_id)
  where enquiry_id is not null;

create index idx_admission_drafts_student
  on public.admission_drafts(institute_id, student_id)
  where student_id is not null;

create index idx_admission_drafts_created_by
  on public.admission_drafts(institute_id, created_by, status, updated_at desc);

create trigger trg_admission_drafts_updated_at
  before update on public.admission_drafts
  for each row execute function private.set_updated_at();

create or replace function private.can_access_admission_draft(
  p_institute_id uuid,
  p_branch_id uuid,
  p_created_by uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (
    private.has_institute_permission(p_institute_id, 'student.enrollments.read')
    or private.has_institute_permission(p_institute_id, 'student.enrollments.manage')
  )
  and (
    private.actor_has_all_branch_access(p_institute_id)
    or (p_branch_id is not null and private.has_branch_access(p_institute_id, p_branch_id))
    or (p_branch_id is null and p_created_by = private.current_institute_member_id(p_institute_id))
  );
$$;

create or replace function private.can_manage_admission_draft(
  p_institute_id uuid,
  p_branch_id uuid,
  p_created_by uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_institute_permission(p_institute_id, 'student.enrollments.manage')
  and (
    private.actor_has_all_branch_access(p_institute_id)
    or (p_branch_id is not null and private.has_branch_access(p_institute_id, p_branch_id))
    or (p_branch_id is null and p_created_by = private.current_institute_member_id(p_institute_id))
  );
$$;

revoke all on function private.can_access_admission_draft(uuid, uuid, uuid) from public, anon;
revoke all on function private.can_manage_admission_draft(uuid, uuid, uuid) from public, anon;
grant execute on function private.can_access_admission_draft(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function private.can_manage_admission_draft(uuid, uuid, uuid) to authenticated, service_role;

alter table public.admission_drafts enable row level security;

create policy admission_drafts_select
  on public.admission_drafts
  for select
  to authenticated
  using (private.can_access_admission_draft(institute_id, branch_id, created_by));

grant select on public.admission_drafts to authenticated, service_role;
revoke insert, update, delete on public.admission_drafts from authenticated;

create or replace function private.jsonb_contains_sensitive_payment_key(p_val jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_item jsonb;
begin
  if p_val is null then
    return false;
  end if;
  if jsonb_typeof(p_val) = 'object' then
    for v_key, v_item in select key, value from jsonb_each(p_val) loop
      if lower(v_key) ~ '(card_number|cardnumber|cvv|cvc|csc|expiry|exp_month|exp_year|upi_pin|mpin|pin|otp|password|passcode|account_number|bank_account|routing_number|ifsc|iban|swift|secret|auth_code)' then
        return true;
      end if;
      if private.jsonb_contains_sensitive_payment_key(v_item) then
        return true;
      end if;
    end loop;
  elsif jsonb_typeof(p_val) = 'array' then
    for v_item in select value from jsonb_array_elements(p_val) loop
      if private.jsonb_contains_sensitive_payment_key(v_item) then
        return true;
      end if;
    end loop;
  end if;
  return false;
end;
$$;

revoke all on function private.jsonb_contains_sensitive_payment_key(jsonb) from public, anon, authenticated;

create or replace function private.validate_admission_draft_payloads(
  p_student_payload jsonb,
  p_fee_payload jsonb,
  p_payment_payload jsonb
)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(coalesce(p_student_payload, '{}'::jsonb)) <> 'object' then
    raise exception 'INVALID_DRAFT_STUDENT_PAYLOAD';
  end if;
  if jsonb_typeof(coalesce(p_fee_payload, '{}'::jsonb)) <> 'object' then
    raise exception 'INVALID_DRAFT_FEE_PAYLOAD';
  end if;
  if jsonb_typeof(coalesce(p_payment_payload, '{}'::jsonb)) <> 'object' then
    raise exception 'INVALID_DRAFT_PAYMENT_PAYLOAD';
  end if;

  if coalesce(p_student_payload, '{}'::jsonb) ? 'guardian_details'
     and jsonb_typeof(p_student_payload->'guardian_details') <> 'null' then
    if jsonb_typeof(p_student_payload->'guardian_details') <> 'array'
       or jsonb_array_length(p_student_payload->'guardian_details') > 10 then
      raise exception 'INVALID_GUARDIANS';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_student_payload->'guardian_details') g
      where jsonb_typeof(g) <> 'object'
    ) then
      raise exception 'INVALID_GUARDIANS';
    end if;
    if (
      select count(*) from jsonb_array_elements(p_student_payload->'guardian_details') g
      where coalesce((g->>'is_primary')::boolean, false)
    ) > 1 then
      raise exception 'MULTIPLE_PRIMARY_GUARDIANS';
    end if;
  end if;

  if coalesce(p_student_payload, '{}'::jsonb) ? 'education_details'
     and jsonb_typeof(p_student_payload->'education_details') not in ('object', 'null') then
    raise exception 'INVALID_EDUCATION_DETAILS';
  end if;

  if coalesce(p_student_payload, '{}'::jsonb) ? 'notification_preferences'
     and jsonb_typeof(p_student_payload->'notification_preferences') not in ('object', 'null') then
    raise exception 'INVALID_NOTIFICATION_PREFERENCES';
  end if;

  if private.jsonb_contains_sensitive_payment_key(p_payment_payload) then
    raise exception 'SENSITIVE_PAYMENT_DATA_FORBIDDEN';
  end if;
end;
$$;

revoke all on function private.validate_admission_draft_payloads(jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function private.validate_admission_draft_references(
  p_institute_id uuid,
  p_entry_type text,
  p_branch_id uuid,
  p_enquiry_id uuid,
  p_student_id uuid,
  p_course_id uuid,
  p_session_id uuid,
  p_batch_id uuid
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enquiry public.student_enquiries%rowtype;
  v_student public.students%rowtype;
  v_course public.academic_courses%rowtype;
  v_batch public.academic_batches%rowtype;
  v_observed_base numeric(14,2) := null;
begin
  if p_entry_type not in ('direct', 'enquiry', 'existing_student') then
    raise exception 'INVALID_DRAFT_ENTRY_TYPE';
  end if;

  if p_entry_type = 'direct' and (p_enquiry_id is not null or p_student_id is not null) then
    raise exception 'INVALID_DRAFT_ENTRY_REFERENCES';
  elsif p_entry_type = 'enquiry' and p_enquiry_id is null then
    raise exception 'ENQUIRY_REQUIRED_FOR_DRAFT';
  elsif p_entry_type = 'existing_student' and p_student_id is null then
    raise exception 'STUDENT_REQUIRED_FOR_DRAFT';
  end if;

  if p_branch_id is not null then
    if not private.can_manage_student_enrollment(p_institute_id, p_branch_id) then
      raise exception 'STUDENT_ACCESS_DENIED';
    end if;
    if not exists (
      select 1 from public.institute_branches b
      where b.institute_id = p_institute_id and b.id = p_branch_id
    ) then
      raise exception 'BRANCH_NOT_FOUND';
    end if;
  end if;

  if p_enquiry_id is not null then
    select * into v_enquiry from public.student_enquiries
    where institute_id = p_institute_id and id = p_enquiry_id;
    if not found then raise exception 'ENQUIRY_NOT_FOUND'; end if;
    if v_enquiry.branch_id is not null
       and not private.actor_has_all_branch_access(p_institute_id)
       and not private.has_branch_access(p_institute_id, v_enquiry.branch_id) then
      raise exception 'STUDENT_ACCESS_DENIED';
    end if;
  end if;

  if p_student_id is not null then
    select * into v_student from public.students
    where institute_id = p_institute_id and id = p_student_id;
    if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
    if v_student.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
  end if;

  if p_course_id is not null then
    select * into v_course from public.academic_courses
    where institute_id = p_institute_id and id = p_course_id;
    if not found then raise exception 'COURSE_NOT_FOUND'; end if;
  end if;

  if p_session_id is not null and not exists (
    select 1 from public.academic_sessions s
    where s.institute_id = p_institute_id and s.id = p_session_id
  ) then
    raise exception 'SESSION_NOT_FOUND';
  end if;

  if p_batch_id is not null then
    select * into v_batch from public.academic_batches
    where institute_id = p_institute_id and id = p_batch_id;
    if not found then raise exception 'BATCH_NOT_FOUND'; end if;
    if not private.actor_has_all_branch_access(p_institute_id)
       and not private.has_branch_access(p_institute_id, v_batch.branch_id) then
      raise exception 'STUDENT_ACCESS_DENIED';
    end if;
  end if;

  if p_course_id is not null and p_branch_id is not null then
    v_observed_base := coalesce(
      (select fee_override from public.academic_course_branches
       where institute_id = p_institute_id and course_id = p_course_id and branch_id = p_branch_id),
      v_course.base_fee
    );
  end if;

  return v_observed_base;
end;
$$;

revoke all on function private.validate_admission_draft_references(uuid, text, uuid, uuid, uuid, uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.create_admission_draft(
  p_institute_id uuid,
  p_entry_type text,
  p_branch_id uuid default null,
  p_enquiry_id uuid default null,
  p_student_id uuid default null,
  p_course_id uuid default null,
  p_session_id uuid default null,
  p_batch_id uuid default null,
  p_admission_date date default null,
  p_start_date date default null,
  p_expected_end_date date default null,
  p_roll_number text default null,
  p_notes text default null,
  p_student_payload jsonb default '{}'::jsonb,
  p_fee_payload jsonb default '{}'::jsonb,
  p_intended_payment_payload jsonb default '{}'::jsonb,
  p_current_step integer default 1,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_existing public.admission_drafts%rowtype;
  v_draft public.admission_drafts%rowtype;
  v_idempotency text := nullif(btrim(p_idempotency_key), '');
  v_observed_base numeric(14,2);
  v_student_payload jsonb := coalesce(p_student_payload, '{}'::jsonb);
  v_fee_payload jsonb := coalesce(p_fee_payload, '{}'::jsonb);
  v_payment_payload jsonb := coalesce(p_intended_payment_payload, '{}'::jsonb);
begin
  if v_member is null or not private.has_institute_permission(p_institute_id, 'student.enrollments.manage') then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;

  if p_current_step is null or p_current_step < 1 or p_current_step > 3 then
    raise exception 'INVALID_DRAFT_STEP';
  end if;

  if p_expected_end_date is not null and p_start_date is not null and p_expected_end_date < p_start_date then
    raise exception 'INVALID_ENROLLMENT_DATES';
  end if;

  if v_idempotency is not null then
    select * into v_existing
    from public.admission_drafts
    where institute_id = p_institute_id
      and idempotency_key = v_idempotency
    for update;

    if found then
      if v_existing.entry_type <> p_entry_type
         or v_existing.enquiry_id is distinct from p_enquiry_id
         or v_existing.student_id is distinct from p_student_id then
        raise exception 'IDEMPOTENCY_KEY_REUSE';
      end if;
      return jsonb_build_object('draft', to_jsonb(v_existing), 'replayed', true);
    end if;
  end if;

  perform private.validate_admission_draft_payloads(v_student_payload, v_fee_payload, v_payment_payload);
  v_observed_base := private.validate_admission_draft_references(
    p_institute_id, p_entry_type, p_branch_id, p_enquiry_id, p_student_id,
    p_course_id, p_session_id, p_batch_id
  );

  insert into public.admission_drafts (
    institute_id, branch_id, entry_type, enquiry_id, student_id,
    course_id, session_id, batch_id, admission_date, start_date,
    expected_end_date, roll_number, notes, student_payload, fee_payload,
    intended_payment_payload, observed_base_amount, current_step,
    status, revision, idempotency_key, created_by, updated_by
  ) values (
    p_institute_id, p_branch_id, p_entry_type, p_enquiry_id, p_student_id,
    p_course_id, p_session_id, p_batch_id, p_admission_date, p_start_date,
    p_expected_end_date, nullif(btrim(p_roll_number), ''), nullif(btrim(p_notes), ''),
    v_student_payload, v_fee_payload, v_payment_payload, v_observed_base,
    p_current_step::smallint, 'draft', 1, v_idempotency, v_member, v_member
  ) returning * into v_draft;

  return jsonb_build_object('draft', to_jsonb(v_draft), 'replayed', false);
exception
  when unique_violation then
    if v_idempotency is not null and sqlerrm like '%uq_admission_drafts_idempotency%' then
      select * into v_existing
      from public.admission_drafts
      where institute_id = p_institute_id
        and idempotency_key = v_idempotency;
      if v_existing.entry_type <> p_entry_type
         or v_existing.enquiry_id is distinct from p_enquiry_id
         or v_existing.student_id is distinct from p_student_id then
        raise exception 'IDEMPOTENCY_KEY_REUSE';
      end if;
      return jsonb_build_object('draft', to_jsonb(v_existing), 'replayed', true);
    end if;
    raise;
end;
$$;

create or replace function public.list_admission_drafts(
  p_institute_id uuid,
  p_search text default null,
  p_status text default null,
  p_entry_type text default null,
  p_branch_id uuid default null,
  p_course_id uuid default null,
  p_session_id uuid default null,
  p_enquiry_id uuid default null,
  p_student_id uuid default null,
  p_current_step integer default null,
  p_created_by uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := nullif(btrim(p_search), '');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if not (
    private.has_institute_permission(p_institute_id, 'student.enrollments.read')
    or private.has_institute_permission(p_institute_id, 'student.enrollments.manage')
  ) then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;

  return query
  with filtered as (
    select
      d.id,
      d.updated_at,
      count(*) over() as total_count
    from public.admission_drafts d
    left join public.students s
      on s.institute_id = d.institute_id and s.id = d.student_id
    left join public.student_enquiries e
      on e.institute_id = d.institute_id and e.id = d.enquiry_id
    left join public.academic_courses c
      on c.institute_id = d.institute_id and c.id = d.course_id
    where d.institute_id = p_institute_id
      and private.can_access_admission_draft(d.institute_id, d.branch_id, d.created_by)
      and (p_status is null or d.status = p_status)
      and (p_entry_type is null or d.entry_type = p_entry_type)
      and (p_branch_id is null or d.branch_id = p_branch_id)
      and (p_course_id is null or d.course_id = p_course_id)
      and (p_session_id is null or d.session_id = p_session_id)
      and (p_enquiry_id is null or d.enquiry_id = p_enquiry_id)
      and (p_student_id is null or d.student_id = p_student_id)
      and (p_current_step is null or d.current_step = p_current_step)
      and (p_created_by is null or d.created_by = p_created_by)
      and (
        v_search is null
        or coalesce(d.student_payload->>'first_name', '') ilike '%' || v_search || '%'
        or coalesce(d.student_payload->>'last_name', '') ilike '%' || v_search || '%'
        or coalesce(d.student_payload->>'email', '') ilike '%' || v_search || '%'
        or coalesce(d.student_payload->>'phone', '') ilike '%' || v_search || '%'
        or coalesce(s.student_code, '') ilike '%' || v_search || '%'
        or coalesce(s.first_name, '') ilike '%' || v_search || '%'
        or coalesce(s.last_name, '') ilike '%' || v_search || '%'
        or coalesce(s.phone, '') ilike '%' || v_search || '%'
        or coalesce(s.email, '') ilike '%' || v_search || '%'
        or coalesce(e.enquiry_code, '') ilike '%' || v_search || '%'
        or coalesce(e.student_name, '') ilike '%' || v_search || '%'
        or coalesce(e.phone, '') ilike '%' || v_search || '%'
        or coalesce(c.name, '') ilike '%' || v_search || '%'
        or coalesce(c.code, '') ilike '%' || v_search || '%'
      )
    order by d.updated_at desc, d.id asc
    limit v_limit
    offset v_offset
  ),
  total as (
    select count(*)::bigint as cnt
    from public.admission_drafts d
    left join public.students s
      on s.institute_id = d.institute_id and s.id = d.student_id
    left join public.student_enquiries e
      on e.institute_id = d.institute_id and e.id = d.enquiry_id
    left join public.academic_courses c
      on c.institute_id = d.institute_id and c.id = d.course_id
    where d.institute_id = p_institute_id
      and private.can_access_admission_draft(d.institute_id, d.branch_id, d.created_by)
      and (p_status is null or d.status = p_status)
      and (p_entry_type is null or d.entry_type = p_entry_type)
      and (p_branch_id is null or d.branch_id = p_branch_id)
      and (p_course_id is null or d.course_id = p_course_id)
      and (p_session_id is null or d.session_id = p_session_id)
      and (p_enquiry_id is null or d.enquiry_id = p_enquiry_id)
      and (p_student_id is null or d.student_id = p_student_id)
      and (p_current_step is null or d.current_step = p_current_step)
      and (p_created_by is null or d.created_by = p_created_by)
      and (
        v_search is null
        or coalesce(d.student_payload->>'first_name', '') ilike '%' || v_search || '%'
        or coalesce(d.student_payload->>'last_name', '') ilike '%' || v_search || '%'
        or coalesce(d.student_payload->>'email', '') ilike '%' || v_search || '%'
        or coalesce(d.student_payload->>'phone', '') ilike '%' || v_search || '%'
        or coalesce(s.student_code, '') ilike '%' || v_search || '%'
        or coalesce(s.first_name, '') ilike '%' || v_search || '%'
        or coalesce(s.last_name, '') ilike '%' || v_search || '%'
        or coalesce(s.phone, '') ilike '%' || v_search || '%'
        or coalesce(s.email, '') ilike '%' || v_search || '%'
        or coalesce(e.enquiry_code, '') ilike '%' || v_search || '%'
        or coalesce(e.student_name, '') ilike '%' || v_search || '%'
        or coalesce(e.phone, '') ilike '%' || v_search || '%'
        or coalesce(c.name, '') ilike '%' || v_search || '%'
        or coalesce(c.code, '') ilike '%' || v_search || '%'
      )
  )
  select f.id, t.cnt as total_count
  from total t
  left join filtered f on true;
end;
$$;

create or replace function public.update_admission_draft(
  p_institute_id uuid,
  p_draft_id uuid,
  p_patch jsonb,
  p_expected_revision integer default null
)
returns public.admission_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_draft public.admission_drafts%rowtype;
  v_entry_type text;
  v_branch_id uuid;
  v_enquiry_id uuid;
  v_student_id uuid;
  v_course_id uuid;
  v_session_id uuid;
  v_batch_id uuid;
  v_admission_date date;
  v_start_date date;
  v_expected_end_date date;
  v_roll_number text;
  v_notes text;
  v_current_step integer;
  v_student_payload jsonb;
  v_fee_payload jsonb;
  v_payment_payload jsonb;
  v_observed_base numeric(14,2);
begin
  select * into v_draft
  from public.admission_drafts
  where institute_id = p_institute_id and id = p_draft_id
  for update;

  if not found then raise exception 'DRAFT_NOT_FOUND'; end if;

  if v_member is null or not private.can_manage_admission_draft(p_institute_id, v_draft.branch_id, v_draft.created_by) then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;

  if v_draft.status = 'completed' then raise exception 'DRAFT_ALREADY_COMPLETED'; end if;
  if v_draft.status = 'discarded' then raise exception 'DRAFT_ALREADY_DISCARDED'; end if;

  if p_expected_revision is not null and v_draft.revision <> p_expected_revision then
    raise exception 'DRAFT_REVISION_CONFLICT';
  end if;

  if jsonb_typeof(coalesce(p_patch, '{}'::jsonb)) <> 'object' then
    raise exception 'INVALID_DRAFT_PATCH';
  end if;

  v_entry_type := case when p_patch ? 'entry_type' then p_patch->>'entry_type' else v_draft.entry_type end;
  v_branch_id := case when p_patch ? 'branch_id' then nullif(p_patch->>'branch_id', '')::uuid else v_draft.branch_id end;
  v_enquiry_id := case when p_patch ? 'enquiry_id' then nullif(p_patch->>'enquiry_id', '')::uuid else v_draft.enquiry_id end;
  v_student_id := case when p_patch ? 'student_id' then nullif(p_patch->>'student_id', '')::uuid else v_draft.student_id end;
  v_course_id := case when p_patch ? 'course_id' then nullif(p_patch->>'course_id', '')::uuid else v_draft.course_id end;
  v_session_id := case when p_patch ? 'session_id' then nullif(p_patch->>'session_id', '')::uuid else v_draft.session_id end;
  v_batch_id := case when p_patch ? 'batch_id' then nullif(p_patch->>'batch_id', '')::uuid else v_draft.batch_id end;
  v_admission_date := case when p_patch ? 'admission_date' then nullif(p_patch->>'admission_date', '')::date else v_draft.admission_date end;
  v_start_date := case when p_patch ? 'start_date' then nullif(p_patch->>'start_date', '')::date else v_draft.start_date end;
  v_expected_end_date := case when p_patch ? 'expected_end_date' then nullif(p_patch->>'expected_end_date', '')::date else v_draft.expected_end_date end;
  v_roll_number := case when p_patch ? 'roll_number' then nullif(btrim(p_patch->>'roll_number'), '') else v_draft.roll_number end;
  v_notes := case when p_patch ? 'notes' then nullif(btrim(p_patch->>'notes'), '') else v_draft.notes end;
  v_current_step := case when p_patch ? 'current_step' then (p_patch->>'current_step')::integer else v_draft.current_step end;

  if v_current_step is null or v_current_step < 1 or v_current_step > 3 then
    raise exception 'INVALID_DRAFT_STEP';
  end if;

  if v_expected_end_date is not null and v_start_date is not null and v_expected_end_date < v_start_date then
    raise exception 'INVALID_ENROLLMENT_DATES';
  end if;

  v_student_payload := case
    when p_patch ? 'student_payload' then
      case
        when p_patch->'student_payload' is null or jsonb_typeof(p_patch->'student_payload') = 'null' then '{}'::jsonb
        when jsonb_typeof(p_patch->'student_payload') = 'object' then v_draft.student_payload || (p_patch->'student_payload')
        else p_patch->'student_payload'
      end
    else v_draft.student_payload
  end;

  v_fee_payload := case
    when p_patch ? 'fee_payload' then
      case
        when p_patch->'fee_payload' is null or jsonb_typeof(p_patch->'fee_payload') = 'null' then '{}'::jsonb
        when jsonb_typeof(p_patch->'fee_payload') = 'object' then v_draft.fee_payload || (p_patch->'fee_payload')
        else p_patch->'fee_payload'
      end
    else v_draft.fee_payload
  end;

  v_payment_payload := case
    when p_patch ? 'intended_payment_payload' then
      case
        when p_patch->'intended_payment_payload' is null or jsonb_typeof(p_patch->'intended_payment_payload') = 'null' then '{}'::jsonb
        when jsonb_typeof(p_patch->'intended_payment_payload') = 'object' then v_draft.intended_payment_payload || (p_patch->'intended_payment_payload')
        else p_patch->'intended_payment_payload'
      end
    else v_draft.intended_payment_payload
  end;

  perform private.validate_admission_draft_payloads(v_student_payload, v_fee_payload, v_payment_payload);
  v_observed_base := private.validate_admission_draft_references(
    p_institute_id, v_entry_type, v_branch_id, v_enquiry_id, v_student_id,
    v_course_id, v_session_id, v_batch_id
  );

  update public.admission_drafts
  set
    entry_type = v_entry_type,
    branch_id = v_branch_id,
    enquiry_id = v_enquiry_id,
    student_id = v_student_id,
    course_id = v_course_id,
    session_id = v_session_id,
    batch_id = v_batch_id,
    admission_date = v_admission_date,
    start_date = v_start_date,
    expected_end_date = v_expected_end_date,
    roll_number = v_roll_number,
    notes = v_notes,
    student_payload = v_student_payload,
    fee_payload = v_fee_payload,
    intended_payment_payload = v_payment_payload,
    observed_base_amount = v_observed_base,
    current_step = v_current_step::smallint,
    revision = v_draft.revision + 1,
    updated_by = v_member
  where institute_id = p_institute_id
    and id = p_draft_id
  returning * into v_draft;

  return v_draft;
end;
$$;

create or replace function public.discard_admission_draft(
  p_institute_id uuid,
  p_draft_id uuid,
  p_reason text default null,
  p_expected_revision integer default null
)
returns public.admission_drafts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_draft public.admission_drafts%rowtype;
begin
  select * into v_draft
  from public.admission_drafts
  where institute_id = p_institute_id and id = p_draft_id
  for update;

  if not found then raise exception 'DRAFT_NOT_FOUND'; end if;

  if v_member is null or not private.can_manage_admission_draft(p_institute_id, v_draft.branch_id, v_draft.created_by) then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;

  if v_draft.status = 'completed' then raise exception 'DRAFT_ALREADY_COMPLETED'; end if;
  if v_draft.status = 'discarded' then raise exception 'DRAFT_ALREADY_DISCARDED'; end if;

  if p_expected_revision is not null and v_draft.revision <> p_expected_revision then
    raise exception 'DRAFT_REVISION_CONFLICT';
  end if;

  update public.admission_drafts
  set
    status = 'discarded',
    discarded_by = v_member,
    discarded_at = now(),
    discard_reason = nullif(btrim(p_reason), ''),
    revision = v_draft.revision + 1,
    updated_by = v_member
  where institute_id = p_institute_id
    and id = p_draft_id
  returning * into v_draft;

  return v_draft;
end;
$$;

create or replace function public.complete_admission_draft(
  p_institute_id uuid,
  p_draft_id uuid,
  p_idempotency_key text,
  p_expected_revision integer default null,
  p_confirm_price_change boolean default false,
  p_expected_base_amount numeric default null,
  p_expected_agreed_amount numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_draft public.admission_drafts%rowtype;
  v_idempotency text := nullif(btrim(p_idempotency_key), '');
  v_enrollment public.student_enrollments%rowtype;
  v_course public.academic_courses%rowtype;
  v_current_base numeric(14,2);
  v_discount_type text;
  v_discount_value numeric(14,2);
  v_discount numeric(14,2);
  v_scholarship numeric(14,2);
  v_charges numeric(14,2) := 0;
  v_agreed numeric(14,2);
  v_additional_charges jsonb;
  v_installments jsonb;
  v_item jsonb;
  v_result jsonb;
begin
  if v_idempotency is null then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;

  select * into v_draft
  from public.admission_drafts
  where institute_id = p_institute_id and id = p_draft_id
  for update;

  if not found then raise exception 'DRAFT_NOT_FOUND'; end if;

  if v_member is null or not private.can_manage_admission_draft(p_institute_id, v_draft.branch_id, v_draft.created_by) then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;

  if v_draft.status = 'completed' then
    if v_draft.completion_idempotency_key = v_idempotency then
      select * into v_enrollment
      from public.student_enrollments
      where institute_id = p_institute_id
        and id = v_draft.completed_enrollment_id;
      if not found then raise exception 'ENROLLMENT_NOT_FOUND'; end if;
      return private.build_student_admission_response(p_institute_id, v_enrollment, true)
        || jsonb_build_object('draft', to_jsonb(v_draft));
    end if;
    raise exception 'DRAFT_ALREADY_COMPLETED';
  end if;

  if v_draft.status = 'discarded' then
    raise exception 'DRAFT_ALREADY_DISCARDED';
  end if;

  if p_expected_revision is not null and v_draft.revision <> p_expected_revision then
    raise exception 'DRAFT_REVISION_CONFLICT';
  end if;

  if v_draft.course_id is null or v_draft.branch_id is null then
    raise exception 'DRAFT_INCOMPLETE';
  end if;

  select * into v_course
  from public.academic_courses
  where institute_id = p_institute_id and id = v_draft.course_id
  for share;
  if not found then raise exception 'COURSE_NOT_FOUND'; end if;

  v_current_base := coalesce(
    (select fee_override from public.academic_course_branches
     where institute_id = p_institute_id and course_id = v_draft.course_id and branch_id = v_draft.branch_id),
    v_course.base_fee
  );

  v_discount_type := nullif(btrim(v_draft.fee_payload->>'discount_type'), '');
  v_discount_value := coalesce(nullif(btrim(v_draft.fee_payload->>'discount_value'), '')::numeric, 0);
  v_scholarship := coalesce(nullif(btrim(v_draft.fee_payload->>'scholarship_amount'), '')::numeric, 0);
  v_additional_charges := case
    when v_draft.fee_payload ? 'additional_charges' and jsonb_typeof(v_draft.fee_payload->'additional_charges') = 'array'
      then v_draft.fee_payload->'additional_charges'
    else '[]'::jsonb
  end;
  v_installments := case
    when v_draft.fee_payload ? 'installments' and jsonb_typeof(v_draft.fee_payload->'installments') <> 'null'
      then v_draft.fee_payload->'installments'
    else null
  end;

  v_discount := case
    when v_discount_type = 'percentage' then round(v_current_base * greatest(0, least(100, v_discount_value)) / 100, 2)
    when v_discount_type = 'fixed' then round(v_discount_value, 2)
    else 0
  end;
  for v_item in select value from jsonb_array_elements(v_additional_charges) loop
    v_charges := v_charges + coalesce(nullif(btrim(v_item->>'amount'), '')::numeric, 0);
  end loop;
  v_agreed := round(v_current_base - v_discount - v_scholarship + v_charges, 2);

  if not coalesce(p_confirm_price_change, false) then
    if (v_draft.observed_base_amount is not null and v_current_base <> v_draft.observed_base_amount)
       or (p_expected_base_amount is not null and v_current_base <> round(p_expected_base_amount, 2))
       or (p_expected_agreed_amount is not null and v_agreed <> round(p_expected_agreed_amount, 2)) then
      raise exception 'ADMISSION_PRICE_CHANGED';
    end if;
  end if;

  v_result := public.create_student_admission(
    p_institute_id := p_institute_id,
    p_course_id := v_draft.course_id,
    p_branch_id := v_draft.branch_id,
    p_session_id := v_draft.session_id,
    p_enquiry_id := v_draft.enquiry_id,
    p_student_id := v_draft.student_id,
    p_student := v_draft.student_payload,
    p_admission_date := coalesce(v_draft.admission_date, current_date),
    p_start_date := v_draft.start_date,
    p_expected_end_date := v_draft.expected_end_date,
    p_notes := v_draft.notes,
    p_idempotency_key := v_idempotency,
    p_discount_type := v_discount_type,
    p_discount_value := v_discount_value,
    p_scholarship_amount := v_scholarship,
    p_additional_charges := v_additional_charges,
    p_installments := v_installments,
    p_batch_id := v_draft.batch_id,
    p_roll_number := v_draft.roll_number
  );

  update public.admission_drafts
  set
    status = 'completed',
    completed_enrollment_id = (v_result->'enrollment'->>'id')::uuid,
    completed_student_id = (v_result->>'student_id')::uuid,
    completed_fee_agreement_id = (v_result->>'fee_agreement_id')::uuid,
    completion_idempotency_key = v_idempotency,
    completed_by = v_member,
    completed_at = now(),
    observed_base_amount = v_current_base,
    revision = v_draft.revision + 1,
    updated_by = v_member
  where institute_id = p_institute_id
    and id = p_draft_id
  returning * into v_draft;

  return v_result || jsonb_build_object('draft', to_jsonb(v_draft));
end;
$$;

revoke all on function public.create_admission_draft(uuid, text, uuid, uuid, uuid, uuid, uuid, uuid, date, date, date, text, text, jsonb, jsonb, jsonb, integer, text) from public, anon;
revoke all on function public.list_admission_drafts(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid, integer, uuid, integer, integer) from public, anon;
revoke all on function public.update_admission_draft(uuid, uuid, jsonb, integer) from public, anon;
revoke all on function public.discard_admission_draft(uuid, uuid, text, integer) from public, anon;
revoke all on function public.complete_admission_draft(uuid, uuid, text, integer, boolean, numeric, numeric) from public, anon;

grant execute on function public.create_admission_draft(uuid, text, uuid, uuid, uuid, uuid, uuid, uuid, date, date, date, text, text, jsonb, jsonb, jsonb, integer, text) to authenticated;
grant execute on function public.list_admission_drafts(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid, integer, uuid, integer, integer) to authenticated;
grant execute on function public.update_admission_draft(uuid, uuid, jsonb, integer) to authenticated;
grant execute on function public.discard_admission_draft(uuid, uuid, text, integer) to authenticated;
grant execute on function public.complete_admission_draft(uuid, uuid, text, integer, boolean, numeric, numeric) to authenticated;
