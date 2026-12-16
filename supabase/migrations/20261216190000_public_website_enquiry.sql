-- Milestone 02 / BE-12: Public website enquiry submission reusing student_enquiries.

alter table public.student_enquiries
  add column if not exists idempotency_key text;

create unique index if not exists uq_student_enquiries_idempotency
  on public.student_enquiries(institute_id, idempotency_key)
  where idempotency_key is not null;

create or replace function public.service_submit_public_student_enquiry(
  p_institute_identifier text,
  p_student_name text,
  p_email text default null,
  p_phone text default null,
  p_guardian_name text default null,
  p_guardian_phone text default null,
  p_branch_id uuid default null,
  p_message text default null,
  p_course_ids uuid[] default '{}',
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_identifier text := lower(nullif(btrim(p_institute_identifier), ''));
  v_institute public.institutes%rowtype;
  v_owner_auth_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_ent record;
  v_student_name text := nullif(btrim(p_student_name), '');
  v_email text := nullif(lower(btrim(p_email)), '');
  v_phone text := nullif(btrim(p_phone), '');
  v_guardian_name text := nullif(btrim(p_guardian_name), '');
  v_guardian_phone text := nullif(btrim(p_guardian_phone), '');
  v_message text := nullif(btrim(p_message), '');
  v_idempotency text := nullif(btrim(p_idempotency_key), '');
  v_course_ids uuid[] := coalesce(p_course_ids, '{}');
  v_sorted_courses uuid[];
  v_course uuid;
  v_course_row public.academic_courses%rowtype;
  v_existing public.student_enquiries%rowtype;
  v_row public.student_enquiries%rowtype;
begin
  if v_identifier is null then
    raise exception 'INSTITUTE_NOT_FOUND';
  end if;

  if v_student_name is null then
    raise exception 'STUDENT_NAME_REQUIRED';
  end if;

  if v_email is null and v_phone is null and v_guardian_phone is null then
    raise exception 'CONTACT_METHOD_REQUIRED';
  end if;

  select * into v_institute
  from public.institutes i
  where lower(i.slug) = v_identifier
     or i.id::text = v_identifier
  limit 1;

  if not found then
    raise exception 'INSTITUTE_NOT_FOUND';
  end if;

  if v_institute.status <> 'active' then
    raise exception 'INSTITUTE_NOT_AVAILABLE';
  end if;

  v_owner_auth_id := private.resolve_institute_owner_auth_id(v_institute.id);
  if v_owner_auth_id is null then
    raise exception 'INSTITUTE_NOT_AVAILABLE';
  end if;

  perform private.sync_owner_subscription_lifecycle(v_owner_auth_id);
  select * into v_sub
  from private.resolve_owner_effective_subscription(v_owner_auth_id);

  if v_sub.id is null then
    raise exception 'INSTITUTE_NOT_AVAILABLE';
  end if;

  select * into v_ent
  from private.resolve_owner_feature_entitlement(v_sub.id, v_sub.plan_version_id, 'website.enabled');

  if not found or v_ent.is_enabled is not true then
    raise exception 'INSTITUTE_NOT_AVAILABLE';
  end if;

  if p_branch_id is not null and not exists (
    select 1 from public.institute_branches b
    where b.institute_id = v_institute.id
      and b.id = p_branch_id
      and b.status = 'active'
  ) then
    raise exception 'INVALID_BRANCH_SELECTION';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}')
  into v_sorted_courses
  from unnest(v_course_ids) as x;

  if cardinality(v_sorted_courses) > 50 then
    raise exception 'INVALID_COURSE_SELECTION';
  end if;

  foreach v_course in array v_sorted_courses loop
    select * into v_course_row
    from public.academic_courses c
    where c.institute_id = v_institute.id
      and c.id = v_course
      and c.status = 'active';
    if not found then
      raise exception 'INVALID_COURSE_SELECTION';
    end if;

    if p_branch_id is not null
       and v_course_row.branch_availability_type = 'selected'
       and not exists (
         select 1 from public.academic_course_branches cb
         where cb.institute_id = v_institute.id
           and cb.course_id = v_course_row.id
           and cb.branch_id = p_branch_id
       ) then
      raise exception 'INVALID_COURSE_SELECTION';
    end if;
  end loop;

  if v_idempotency is not null then
    select * into v_existing
    from public.student_enquiries e
    where e.institute_id = v_institute.id
      and e.idempotency_key = v_idempotency
    for update;

    if found then
      if lower(btrim(v_existing.student_name)) <> lower(v_student_name)
         or coalesce(lower(btrim(v_existing.email)), '') <> coalesce(v_email, '')
         or coalesce(btrim(v_existing.phone), '') <> coalesce(v_phone, '') then
        raise exception 'IDEMPOTENCY_KEY_REUSE';
      end if;

      return jsonb_build_object(
        'enquiry', jsonb_build_object(
          'enquiry_code', v_existing.enquiry_code,
          'institute_name', v_institute.name,
          'institute_slug', v_institute.slug,
          'status', v_existing.status,
          'submitted_at', v_existing.created_at
        ),
        'replayed', true
      );
    end if;
  end if;

  -- Protect against rapid duplicate clicks/submissions without blocking legitimate repeat enquiries later.
  perform pg_advisory_xact_lock(
    hashtextextended(v_institute.id::text || ':' || lower(v_student_name), 0)
  );

  select e.* into v_existing
  from public.student_enquiries e
  where e.institute_id = v_institute.id
    and e.source = 'website'
    and e.created_at >= now() - interval '5 minutes'
    and lower(btrim(e.student_name)) = lower(v_student_name)
    and coalesce(lower(btrim(e.email)), '') = coalesce(v_email, '')
    and coalesce(btrim(e.phone), '') = coalesce(v_phone, '')
    and e.branch_id is not distinct from p_branch_id
    and coalesce(btrim(e.message), '') = coalesce(v_message, '')
    and coalesce((
      select array_agg(ec.course_id order by ec.course_id)
      from public.student_enquiry_courses ec
      where ec.institute_id = e.institute_id and ec.enquiry_id = e.id
    ), '{}') = v_sorted_courses
  order by e.created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'enquiry', jsonb_build_object(
        'enquiry_code', v_existing.enquiry_code,
        'institute_name', v_institute.name,
        'institute_slug', v_institute.slug,
        'status', v_existing.status,
        'submitted_at', v_existing.created_at
      ),
      'replayed', true
    );
  end if;

  insert into public.student_enquiries (
    institute_id, branch_id, enquiry_code, student_name, email, phone,
    guardian_name, guardian_phone, source, source_details,
    assigned_member_id, message, status, created_by, idempotency_key
  ) values (
    v_institute.id,
    p_branch_id,
    'ENQ-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    v_student_name,
    v_email,
    v_phone,
    v_guardian_name,
    v_guardian_phone,
    'website',
    jsonb_build_object('channel', 'public_website'),
    null,
    v_message,
    'new',
    null,
    v_idempotency
  ) returning * into v_row;

  foreach v_course in array v_sorted_courses loop
    insert into public.student_enquiry_courses (institute_id, enquiry_id, course_id)
    values (v_institute.id, v_row.id, v_course);
  end loop;

  return jsonb_build_object(
    'enquiry', jsonb_build_object(
      'enquiry_code', v_row.enquiry_code,
      'institute_name', v_institute.name,
      'institute_slug', v_institute.slug,
      'status', v_row.status,
      'submitted_at', v_row.created_at
    ),
    'replayed', false
  );
exception
  when unique_violation then
    if v_idempotency is not null and sqlerrm like '%uq_student_enquiries_idempotency%' then
      select * into v_existing
      from public.student_enquiries e
      where e.institute_id = v_institute.id
        and e.idempotency_key = v_idempotency;
      if found then
        if lower(btrim(v_existing.student_name)) <> lower(v_student_name)
           or coalesce(lower(btrim(v_existing.email)), '') <> coalesce(v_email, '')
           or coalesce(btrim(v_existing.phone), '') <> coalesce(v_phone, '') then
          raise exception 'IDEMPOTENCY_KEY_REUSE';
        end if;
        return jsonb_build_object(
          'enquiry', jsonb_build_object(
            'enquiry_code', v_existing.enquiry_code,
            'institute_name', v_institute.name,
            'institute_slug', v_institute.slug,
            'status', v_existing.status,
            'submitted_at', v_existing.created_at
          ),
          'replayed', true
        );
      end if;
    end if;
    raise;
end;
$$;

revoke all on function public.service_submit_public_student_enquiry(text, text, text, text, text, text, uuid, text, uuid[], text)
  from public, anon, authenticated;
grant execute on function public.service_submit_public_student_enquiry(text, text, text, text, text, text, uuid, text, uuid[], text)
  to service_role;
