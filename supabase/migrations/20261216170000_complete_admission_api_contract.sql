-- Milestone 02 / BE-10: Complete admission API contract.
-- Extends create_student_admission to persist all student profile fields,
-- safely complete missing fields during enquiry conversion and profile reuse
-- without overwriting existing data, validate batch session compatibility,
-- enforce installment/monetary rules consistently, and return complete
-- identifiers on both initial creation and idempotent replay.

create or replace function private.build_student_admission_response(
  p_institute_id uuid,
  p_enrollment public.student_enrollments,
  p_replayed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student public.students%rowtype;
  v_agreement public.student_fee_agreements%rowtype;
  v_installments jsonb;
  v_batch_assignment public.student_batch_assignments%rowtype;
begin
  select * into v_student
  from public.students
  where institute_id = p_institute_id
    and id = p_enrollment.student_id;

  select * into v_agreement
  from public.student_fee_agreements
  where institute_id = p_institute_id
    and enrollment_id = p_enrollment.id;

  if v_agreement.id is not null then
    select coalesce(jsonb_agg(to_jsonb(i) order by i.installment_number), '[]'::jsonb)
    into v_installments
    from public.student_fee_installments i
    where i.institute_id = p_institute_id
      and i.fee_agreement_id = v_agreement.id
      and i.superseded_at is null;
  else
    v_installments := '[]'::jsonb;
  end if;

  select * into v_batch_assignment
  from public.student_batch_assignments
  where institute_id = p_institute_id
    and enrollment_id = p_enrollment.id
  order by created_at asc
  limit 1;

  return jsonb_build_object(
    'enrollment', to_jsonb(p_enrollment),
    'student_id', p_enrollment.student_id,
    'student', case when v_student.id is null then null else to_jsonb(v_student) end,
    'fee_agreement_id', v_agreement.id,
    'fee_agreement', case when v_agreement.id is null then null else to_jsonb(v_agreement) end,
    'installments', v_installments,
    'batch_assignment', case when v_batch_assignment.id is null then null else to_jsonb(v_batch_assignment) end,
    'replayed', p_replayed
  );
end;
$$;

revoke all on function private.build_student_admission_response(uuid, public.student_enrollments, boolean)
  from public, anon, authenticated;

create or replace function public.create_student_admission(
  p_institute_id uuid,
  p_course_id uuid,
  p_branch_id uuid,
  p_session_id uuid default null,
  p_enquiry_id uuid default null,
  p_student_id uuid default null,
  p_student jsonb default '{}'::jsonb,
  p_admission_date date default current_date,
  p_start_date date default null,
  p_expected_end_date date default null,
  p_notes text default null,
  p_idempotency_key text default null,
  p_discount_type text default null,
  p_discount_value numeric default 0,
  p_scholarship_amount numeric default 0,
  p_additional_charges jsonb default '[]'::jsonb,
  p_installments jsonb default null,
  p_batch_id uuid default null,
  p_roll_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_student_payload jsonb := coalesce(p_student, '{}'::jsonb);
  v_student uuid;
  v_student_row public.students%rowtype;
  v_enrollment public.student_enrollments%rowtype;
  v_course public.academic_courses%rowtype;
  v_branch public.institute_branches%rowtype;
  v_enquiry public.student_enquiries%rowtype;
  v_batch public.academic_batches%rowtype;
  v_existing public.student_enrollments%rowtype;
  v_admission_date date := coalesce(p_admission_date, current_date);
  v_start date := coalesce(p_start_date, coalesce(p_admission_date, current_date));
  v_first_name text;
  v_last_name text;
  v_dob date;
  v_gender text;
  v_email text;
  v_phone text;
  v_photo_url text;
  v_blood_group text;
  v_address text;
  v_city text;
  v_state text;
  v_postal_code text;
  v_student_notes text;
  v_guardians jsonb;
  v_education jsonb;
  v_notifications jsonb;
  v_roll text := nullif(btrim(p_roll_number), '');
  v_base numeric(14,2);
  v_discount numeric(14,2);
  v_charges numeric(14,2) := 0;
  v_agreed numeric(14,2);
  v_currency text;
  v_agreement_id uuid;
  v_item jsonb;
  v_item_amount numeric;
  v_sum numeric(14,2) := 0;
  v_num integer := 0;
  v_idempotency text := nullif(btrim(p_idempotency_key), '');
begin
  if not private.can_manage_student_enrollment(p_institute_id, p_branch_id) then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;
  if v_idempotency is null then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;

  select * into v_existing
  from public.student_enrollments
  where institute_id = p_institute_id
    and idempotency_key = v_idempotency
  for update;

  if found then
    if v_existing.course_id <> p_course_id
       or v_existing.branch_id <> p_branch_id
       or v_existing.session_id is distinct from p_session_id
       or v_existing.enquiry_id is distinct from p_enquiry_id
       or (p_student_id is not null and v_existing.student_id <> p_student_id) then
      raise exception 'IDEMPOTENCY_KEY_REUSE';
    end if;
    return private.build_student_admission_response(p_institute_id, v_existing, true);
  end if;

  select * into v_course
  from public.academic_courses
  where institute_id = p_institute_id and id = p_course_id
  for share;
  if not found then raise exception 'COURSE_NOT_FOUND'; end if;
  if v_course.status <> 'active' then raise exception 'COURSE_NOT_ACTIVE'; end if;

  select * into v_branch
  from public.institute_branches
  where institute_id = p_institute_id and id = p_branch_id
  for share;
  if not found then raise exception 'BRANCH_NOT_FOUND'; end if;
  if v_branch.status <> 'active' then raise exception 'BRANCH_NOT_ACTIVE'; end if;

  if v_course.branch_availability_type = 'selected' and not exists (
    select 1 from public.academic_course_branches cb
    where cb.institute_id = p_institute_id and cb.course_id = p_course_id and cb.branch_id = p_branch_id
  ) then
    raise exception 'COURSE_NOT_AVAILABLE_AT_BRANCH';
  end if;

  if p_session_id is not null and not exists (
    select 1 from public.academic_sessions s
    where s.institute_id = p_institute_id and s.id = p_session_id and s.status in ('upcoming', 'active')
  ) then
    raise exception 'SESSION_NOT_ASSIGNABLE';
  end if;

  if p_expected_end_date is not null and p_expected_end_date < v_start then
    raise exception 'INVALID_ENROLLMENT_DATES';
  end if;

  if p_enquiry_id is not null then
    select * into v_enquiry
    from public.student_enquiries
    where institute_id = p_institute_id and id = p_enquiry_id
    for update;
    if not found then raise exception 'ENQUIRY_NOT_FOUND'; end if;
    if v_enquiry.branch_id is not null
       and not private.actor_has_all_branch_access(p_institute_id)
       and not private.has_branch_access(p_institute_id, v_enquiry.branch_id) then
      raise exception 'STUDENT_ACCESS_DENIED';
    end if;
    if not exists (
      select 1 from public.student_enquiry_courses
      where institute_id = p_institute_id and enquiry_id = p_enquiry_id and course_id = p_course_id
    ) then
      raise exception 'COURSE_NOT_IN_ENQUIRY';
    end if;
  end if;

  if jsonb_typeof(v_student_payload) <> 'object' then
    raise exception 'STUDENT_PROFILE_REQUIRED';
  end if;

  if v_student_payload ? 'guardian_details' and jsonb_typeof(v_student_payload->'guardian_details') <> 'null' then
    if jsonb_typeof(v_student_payload->'guardian_details') <> 'array'
       or jsonb_array_length(v_student_payload->'guardian_details') > 10 then
      raise exception 'INVALID_GUARDIANS';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_student_payload->'guardian_details') g
      where jsonb_typeof(g) <> 'object'
         or nullif(btrim(g->>'name'), '') is null
         or nullif(btrim(g->>'relationship'), '') is null
    ) then
      raise exception 'INVALID_GUARDIANS';
    end if;
    if (
      select count(*) from jsonb_array_elements(v_student_payload->'guardian_details') g
      where coalesce((g->>'is_primary')::boolean, false)
    ) > 1 then
      raise exception 'MULTIPLE_PRIMARY_GUARDIANS';
    end if;
  end if;

  if v_student_payload ? 'education_details'
     and jsonb_typeof(v_student_payload->'education_details') not in ('object', 'null') then
    raise exception 'INVALID_EDUCATION_DETAILS';
  end if;

  if v_student_payload ? 'notification_preferences'
     and jsonb_typeof(v_student_payload->'notification_preferences') not in ('object', 'null') then
    raise exception 'INVALID_NOTIFICATION_PREFERENCES';
  end if;

  v_dob := nullif(btrim(v_student_payload->>'date_of_birth'), '')::date;
  if v_dob is not null and v_dob > current_date then
    raise exception 'INVALID_DATE_OF_BIRTH';
  end if;

  if p_student_id is not null then
    select * into v_student_row
    from public.students
    where institute_id = p_institute_id and id = p_student_id
    for update;
    if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
    if v_student_row.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
    if p_enquiry_id is not null and v_enquiry.student_id is not null and v_enquiry.student_id <> v_student_row.id then
      raise exception 'ENQUIRY_STUDENT_MISMATCH';
    end if;
    v_student := v_student_row.id;
  elsif p_enquiry_id is not null and v_enquiry.student_id is not null then
    select * into v_student_row
    from public.students
    where institute_id = p_institute_id and id = v_enquiry.student_id
    for update;
    if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
    if v_student_row.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
    v_student := v_student_row.id;
  end if;

  v_first_name := coalesce(
    nullif(btrim(v_student_payload->>'first_name'), ''),
    case when p_enquiry_id is not null then nullif(btrim(v_enquiry.student_name), '') else null end
  );
  v_last_name := nullif(btrim(v_student_payload->>'last_name'), '');
  v_gender := nullif(btrim(v_student_payload->>'gender'), '');
  v_email := coalesce(
    nullif(lower(btrim(v_student_payload->>'email')), ''),
    case when p_enquiry_id is not null then nullif(lower(btrim(v_enquiry.email)), '') else null end
  );
  v_phone := coalesce(
    nullif(btrim(v_student_payload->>'phone'), ''),
    case when p_enquiry_id is not null then nullif(btrim(v_enquiry.phone), '') else null end
  );
  v_photo_url := nullif(btrim(v_student_payload->>'photo_url'), '');
  v_blood_group := nullif(btrim(v_student_payload->>'blood_group'), '');
  v_address := nullif(btrim(v_student_payload->>'address'), '');
  v_city := nullif(btrim(v_student_payload->>'city'), '');
  v_state := nullif(btrim(v_student_payload->>'state'), '');
  v_postal_code := nullif(btrim(v_student_payload->>'postal_code'), '');
  v_student_notes := nullif(btrim(v_student_payload->>'notes'), '');

  v_guardians := case
    when v_student_payload ? 'guardian_details'
         and jsonb_typeof(v_student_payload->'guardian_details') = 'array'
         and jsonb_array_length(v_student_payload->'guardian_details') > 0
      then v_student_payload->'guardian_details'
    when p_enquiry_id is not null and nullif(btrim(v_enquiry.guardian_name), '') is not null
      then jsonb_build_array(jsonb_build_object(
        'name', btrim(v_enquiry.guardian_name),
        'relationship', 'guardian',
        'phone', nullif(btrim(v_enquiry.guardian_phone), ''),
        'email', null,
        'occupation', null,
        'is_primary', true
      ))
    else '[]'::jsonb
  end;

  v_education := case
    when v_student_payload ? 'education_details' and jsonb_typeof(v_student_payload->'education_details') = 'object'
      then v_student_payload->'education_details'
    else '{}'::jsonb
  end;

  v_notifications := case
    when v_student_payload ? 'notification_preferences' and jsonb_typeof(v_student_payload->'notification_preferences') = 'object'
      then v_student_payload->'notification_preferences'
    else '{}'::jsonb
  end;

  if v_student is null then
    if v_first_name is null then raise exception 'STUDENT_PROFILE_REQUIRED'; end if;

    if exists (
      select 1 from public.students s
      where s.institute_id = p_institute_id
        and s.status <> 'archived'
        and lower(s.first_name) = lower(v_first_name)
        and (v_last_name is null or lower(coalesce(s.last_name, '')) = lower(v_last_name))
        and v_dob is not null
        and s.date_of_birth = v_dob
        and ((v_phone is not null and s.phone = v_phone)
          or (v_email is not null and lower(s.email) = v_email))
    ) then
      raise exception 'STUDENT_DUPLICATE_SUSPECTED';
    end if;

    insert into public.students (
      institute_id, student_code, first_name, last_name, date_of_birth, gender,
      email, phone, photo_url, blood_group, address, city, state, postal_code,
      guardian_details, education_details, notification_preferences, notes, created_by
    ) values (
      p_institute_id,
      'STU-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
      v_first_name,
      v_last_name,
      v_dob,
      v_gender,
      v_email,
      v_phone,
      v_photo_url,
      v_blood_group,
      v_address,
      v_city,
      v_state,
      v_postal_code,
      v_guardians,
      v_education,
      v_notifications,
      v_student_notes,
      v_member
    ) returning * into v_student_row;
    v_student := v_student_row.id;
  elsif v_student_payload <> '{}'::jsonb or p_enquiry_id is not null then
    -- Complete only missing fields on an existing profile; never silently overwrite existing data.
    update public.students
    set
      last_name = coalesce(nullif(btrim(last_name), ''), v_last_name),
      date_of_birth = coalesce(date_of_birth, v_dob),
      gender = coalesce(nullif(btrim(gender), ''), v_gender),
      email = coalesce(nullif(lower(btrim(email)), ''), v_email),
      phone = coalesce(nullif(btrim(phone), ''), v_phone),
      photo_url = coalesce(nullif(btrim(photo_url), ''), v_photo_url),
      blood_group = coalesce(nullif(btrim(blood_group), ''), v_blood_group),
      address = coalesce(nullif(btrim(address), ''), v_address),
      city = coalesce(nullif(btrim(city), ''), v_city),
      state = coalesce(nullif(btrim(state), ''), v_state),
      postal_code = coalesce(nullif(btrim(postal_code), ''), v_postal_code),
      notes = coalesce(nullif(btrim(notes), ''), v_student_notes),
      guardian_details = case
        when jsonb_array_length(guardian_details) > 0 then guardian_details
        else v_guardians
      end,
      education_details = case
        when v_education = '{}'::jsonb then education_details
        else jsonb_strip_nulls(v_education) || jsonb_strip_nulls(education_details)
      end,
      notification_preferences = case
        when v_notifications = '{}'::jsonb then notification_preferences
        else v_notifications || notification_preferences
      end
    where institute_id = p_institute_id
      and id = v_student
    returning * into v_student_row;
  end if;

  if exists (
    select 1 from public.student_enrollments e
    where e.institute_id = p_institute_id
      and e.student_id = v_student
      and e.course_id = p_course_id
      and e.branch_id = p_branch_id
      and e.status in ('active', 'on_hold')
      and (e.session_id = p_session_id or e.session_id is null or p_session_id is null)
  ) then
    raise exception 'DUPLICATE_ACTIVE_ENROLLMENT';
  end if;

  if p_batch_id is not null then
    select * into v_batch
    from public.academic_batches
    where institute_id = p_institute_id and id = p_batch_id
    for update;
    if not found then raise exception 'BATCH_NOT_FOUND'; end if;
    if v_batch.course_id <> p_course_id then raise exception 'BATCH_INCOMPATIBLE'; end if;
    if v_batch.branch_id <> p_branch_id then raise exception 'BATCH_BRANCH_MISMATCH'; end if;
    if v_batch.session_id is not null and v_batch.session_id is distinct from p_session_id then
      raise exception 'BATCH_SESSION_MISMATCH';
    end if;
    if v_batch.status not in ('upcoming', 'active') then raise exception 'BATCH_NOT_ASSIGNABLE'; end if;
    if v_batch.capacity is not null and (
      select count(*) from public.student_batch_assignments a
      where a.institute_id = p_institute_id
        and a.batch_id = p_batch_id
        and (a.end_date is null or a.end_date >= v_start)
    ) >= v_batch.capacity then
      raise exception 'BATCH_CAPACITY_EXCEEDED';
    end if;
    if v_roll is not null and exists (
      select 1 from public.student_batch_assignments a
      where a.institute_id = p_institute_id
        and a.batch_id = p_batch_id
        and a.roll_number = v_roll
        and (a.end_date is null or a.end_date >= v_start)
    ) then
      raise exception 'BATCH_ROLL_NUMBER_CONFLICT';
    end if;
  end if;

  v_base := coalesce(
    (select fee_override from public.academic_course_branches
     where institute_id = p_institute_id and course_id = p_course_id and branch_id = p_branch_id),
    v_course.base_fee
  );

  if p_discount_value is null or p_discount_value < 0 or round(p_discount_value, 2) <> p_discount_value then
    raise exception 'INVALID_DISCOUNT';
  end if;
  if p_discount_type is null and p_discount_value > 0 then
    raise exception 'INVALID_DISCOUNT';
  end if;
  if p_discount_type is not null and p_discount_type not in ('fixed', 'percentage') then
    raise exception 'INVALID_DISCOUNT';
  end if;
  if p_discount_type = 'percentage' and p_discount_value > 100 then
    raise exception 'INVALID_DISCOUNT';
  end if;

  v_discount := case
    when p_discount_type = 'percentage' then round(v_base * p_discount_value / 100, 2)
    when p_discount_type = 'fixed' then round(p_discount_value, 2)
    else 0
  end;
  if v_discount > v_base then raise exception 'INVALID_DISCOUNT'; end if;

  if p_scholarship_amount is null or p_scholarship_amount < 0 or round(p_scholarship_amount, 2) <> p_scholarship_amount then
    raise exception 'INVALID_SCHOLARSHIP';
  end if;

  if jsonb_typeof(coalesce(p_additional_charges, '[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_ADDITIONAL_CHARGE';
  end if;
  for v_item in select value from jsonb_array_elements(coalesce(p_additional_charges, '[]'::jsonb)) loop
    if jsonb_typeof(v_item) <> 'object'
       or nullif(btrim(v_item->>'name'), '') is null
       or nullif(btrim(v_item->>'amount'), '') is null then
      raise exception 'INVALID_ADDITIONAL_CHARGE';
    end if;
    v_item_amount := (v_item->>'amount')::numeric;
    if v_item_amount <= 0 or round(v_item_amount, 2) <> v_item_amount then
      raise exception 'INVALID_ADDITIONAL_CHARGE';
    end if;
    v_charges := v_charges + round(v_item_amount, 2);
  end loop;

  v_agreed := round(v_base - v_discount - p_scholarship_amount + v_charges, 2);
  if v_agreed < 0 then raise exception 'NEGATIVE_AGREEMENT'; end if;

  select currency into v_currency from public.institutes where id = p_institute_id;

  insert into public.student_enrollments (
    institute_id, student_id, course_id, branch_id, session_id, enquiry_id,
    enrollment_code, admission_date, start_date, expected_end_date, notes,
    admitted_by, idempotency_key
  ) values (
    p_institute_id, v_student, p_course_id, p_branch_id, p_session_id, p_enquiry_id,
    'ENR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    v_admission_date, p_start_date, p_expected_end_date, nullif(btrim(p_notes), ''),
    v_member, v_idempotency
  ) returning * into v_enrollment;

  insert into public.student_fee_agreements (
    institute_id, enrollment_id, currency, base_amount, discount_type,
    discount_value, discount_amount, scholarship_amount, additional_charges,
    agreed_amount, agreed_by
  ) values (
    p_institute_id, v_enrollment.id, v_currency, v_base, p_discount_type,
    coalesce(p_discount_value, 0), v_discount, p_scholarship_amount,
    coalesce(p_additional_charges, '[]'::jsonb), v_agreed, v_member
  ) returning id into v_agreement_id;

  if v_agreed = 0 then
    if p_installments is not null then
      if jsonb_typeof(p_installments) <> 'array' then
        raise exception 'INVALID_INSTALLMENT';
      end if;
      if jsonb_array_length(p_installments) > 0 then
        raise exception 'INSTALLMENTS_DO_NOT_RECONCILE';
      end if;
    end if;
  else
    if p_installments is null then
      p_installments := jsonb_build_array(
        jsonb_build_object('amount', v_agreed, 'due_date', v_admission_date, 'name', 'Full payment')
      );
    else
      if jsonb_typeof(p_installments) <> 'array' then
        raise exception 'INVALID_INSTALLMENT';
      end if;
      if jsonb_array_length(p_installments) = 0 then
        raise exception 'INSTALLMENTS_DO_NOT_RECONCILE';
      end if;
    end if;

    for v_item in select value from jsonb_array_elements(p_installments) loop
      v_num := v_num + 1;
      if jsonb_typeof(v_item) <> 'object'
         or nullif(btrim(v_item->>'amount'), '') is null
         or nullif(btrim(v_item->>'due_date'), '') is null then
        raise exception 'INVALID_INSTALLMENT';
      end if;
      v_item_amount := (v_item->>'amount')::numeric;
      if v_item_amount <= 0 or round(v_item_amount, 2) <> v_item_amount then
        raise exception 'INVALID_INSTALLMENT';
      end if;
      v_sum := v_sum + round(v_item_amount, 2);
      insert into public.student_fee_installments (
        institute_id, fee_agreement_id, installment_number, name, amount, due_date, created_by
      ) values (
        p_institute_id,
        v_agreement_id,
        v_num,
        nullif(btrim(v_item->>'name'), ''),
        round(v_item_amount, 2),
        (v_item->>'due_date')::date,
        v_member
      );
    end loop;

    if round(v_sum, 2) <> v_agreed then
      raise exception 'INSTALLMENTS_DO_NOT_RECONCILE';
    end if;
  end if;

  if p_batch_id is not null then
    insert into public.student_batch_assignments (
      institute_id, enrollment_id, batch_id, roll_number, start_date, change_reason, assigned_by
    ) values (
      p_institute_id, v_enrollment.id, p_batch_id, v_roll, v_start, 'Initial admission', v_member
    );
  end if;

  if p_enquiry_id is not null then
    update public.student_enquiries
    set
      student_id = v_student,
      status = 'converted',
      converted_at = coalesce(converted_at, now())
    where institute_id = p_institute_id
      and id = p_enquiry_id;
  end if;

  return private.build_student_admission_response(p_institute_id, v_enrollment, false);
exception
  when unique_violation then
    if sqlerrm like '%uq_student_enrollments_idempotency%' then
      select * into v_existing
      from public.student_enrollments
      where institute_id = p_institute_id
        and idempotency_key = v_idempotency;
      if v_existing.course_id <> p_course_id
         or v_existing.branch_id <> p_branch_id
         or v_existing.session_id is distinct from p_session_id
         or v_existing.enquiry_id is distinct from p_enquiry_id
         or (p_student_id is not null and v_existing.student_id <> p_student_id) then
        raise exception 'IDEMPOTENCY_KEY_REUSE';
      end if;
      return private.build_student_admission_response(p_institute_id, v_existing, true);
    end if;
    raise;
  when exclusion_violation then
    if sqlerrm like '%roll_period%' then
      raise exception 'BATCH_ROLL_NUMBER_CONFLICT';
    end if;
    raise exception 'BATCH_ASSIGNMENT_OVERLAP';
end;
$$;

revoke all on function public.create_student_admission(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,date,date,date,text,text,text,numeric,numeric,jsonb,jsonb,uuid,text) from public, anon;
grant execute on function public.create_student_admission(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,date,date,date,text,text,text,numeric,numeric,jsonb,jsonb,uuid,text) to authenticated;
