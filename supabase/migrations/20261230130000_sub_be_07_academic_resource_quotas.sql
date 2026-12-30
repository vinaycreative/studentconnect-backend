-- SUB-BE-07: Academic Resource Quota Enforcement
--
-- Scope:
-- 1. Register 7 institute-scoped numeric entitlements in public.platform_features:
--      - academic_sessions.limit  (status in ('upcoming', 'active', 'completed'))
--      - courses.limit            (status = 'active')
--      - subjects.limit           (status = 'active')
--      - batches.limit            (status in ('upcoming', 'active'))
--      - classrooms.limit         (status = 'active')
--      - assignments.limit        (status in ('draft', 'published'))
--      - examinations.limit       (status in ('draft', 'scheduled', 'in_progress'))
-- 2. Extend private.get_institute_resource_count and private.build_institute_entitlement_snapshot
--    to include all 7 academic resource counts.
-- 3. Add a single shared concurrency-safe trigger function
--    private.enforce_academic_resource_entitlement_limit() attached to all 7 tables.
-- 4. Publish immutable successor annual versions across Trial (30d), Starter, Growth, and
--    Professional preserving all existing prices, billing intervals, trial duration, Boolean
--    features, and previously implemented resource limits.

-- ---------------------------------------------------------------------------
-- 1. Register Institute-Scoped Academic Numeric Entitlements
-- ---------------------------------------------------------------------------
insert into public.platform_features (
  key, name, description, feature_type, entitlement_scope, unit, status
)
values
  (
    'academic_sessions.limit',
    'Academic Session Limit',
    'Maximum number of non-archived academic sessions per institute',
    'limit',
    'institute',
    'sessions',
    'active'
  ),
  (
    'courses.limit',
    'Course Limit',
    'Maximum number of active courses per institute',
    'limit',
    'institute',
    'courses',
    'active'
  ),
  (
    'subjects.limit',
    'Subject Limit',
    'Maximum number of active subjects per institute',
    'limit',
    'institute',
    'subjects',
    'active'
  ),
  (
    'batches.limit',
    'Batch Limit',
    'Maximum number of upcoming or active batches per institute',
    'limit',
    'institute',
    'batches',
    'active'
  ),
  (
    'classrooms.limit',
    'Classroom Limit',
    'Maximum number of active classrooms per institute',
    'limit',
    'institute',
    'classrooms',
    'active'
  ),
  (
    'assignments.limit',
    'Assignment Limit',
    'Maximum number of draft or published assignments per institute',
    'limit',
    'institute',
    'assignments',
    'active'
  ),
  (
    'examinations.limit',
    'Examination Limit',
    'Maximum number of draft, scheduled, or in-progress examinations per institute',
    'limit',
    'institute',
    'examinations',
    'active'
  )
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Extend Resource Counting & Entitlement Snapshot Helpers
-- ---------------------------------------------------------------------------
create or replace function private.get_institute_resource_count(
  p_institute_id uuid,
  p_feature_key text
)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count bigint := 0;
begin
  if p_feature_key = 'branches.limit' then
    select count(*)::bigint into v_count
    from public.institute_branches b
    where b.institute_id = p_institute_id
      and b.status = 'active';
    return v_count;
  elsif p_feature_key = 'employees.limit' then
    select count(*)::bigint into v_count
    from public.institute_employees e
    where e.institute_id = p_institute_id
      and e.status = 'active';
    return v_count;
  elsif p_feature_key = 'professors.limit' then
    select count(*)::bigint into v_count
    from public.institute_professors p
    where p.institute_id = p_institute_id
      and p.status = 'active';
    return v_count;
  elsif p_feature_key = 'custom_roles.limit' then
    select count(*)::bigint into v_count
    from public.institute_roles r
    where r.institute_id = p_institute_id
      and r.system_key is null
      and r.status = 'active';
    return v_count;
  elsif p_feature_key = 'students.limit' then
    if to_regclass('public.students') is not null then
      execute 'select count(*)::bigint from public.students where institute_id = $1 and status = ''active'''
        into v_count
        using p_institute_id;
    end if;
    return coalesce(v_count, 0);
  elsif p_feature_key = 'academic_sessions.limit' then
    select count(*)::bigint into v_count
    from public.academic_sessions s
    where s.institute_id = p_institute_id
      and s.status in ('upcoming', 'active', 'completed');
    return v_count;
  elsif p_feature_key = 'courses.limit' then
    select count(*)::bigint into v_count
    from public.academic_courses c
    where c.institute_id = p_institute_id
      and c.status = 'active';
    return v_count;
  elsif p_feature_key = 'subjects.limit' then
    select count(*)::bigint into v_count
    from public.academic_subjects s
    where s.institute_id = p_institute_id
      and s.status = 'active';
    return v_count;
  elsif p_feature_key = 'batches.limit' then
    select count(*)::bigint into v_count
    from public.academic_batches b
    where b.institute_id = p_institute_id
      and b.status in ('upcoming', 'active');
    return v_count;
  elsif p_feature_key = 'classrooms.limit' then
    select count(*)::bigint into v_count
    from public.institute_classrooms c
    where c.institute_id = p_institute_id
      and c.status = 'active';
    return v_count;
  elsif p_feature_key = 'assignments.limit' then
    select count(*)::bigint into v_count
    from public.academic_assignments a
    where a.institute_id = p_institute_id
      and a.status in ('draft', 'published');
    return v_count;
  elsif p_feature_key = 'examinations.limit' then
    select count(*)::bigint into v_count
    from public.academic_exams e
    where e.institute_id = p_institute_id
      and e.status in ('draft', 'scheduled', 'in_progress');
    return v_count;
  end if;

  -- staff_accounts.limit intentionally returns null until counting policy is approved.
  return null;
end;
$$;

revoke all on function private.get_institute_resource_count(uuid, text) from public, anon, authenticated;

create or replace function private.build_institute_entitlement_snapshot(p_institute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_auth_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_latest public.platform_subscriptions%rowtype;
  v_plan_code text;
  v_plan_name text;
  v_derived_status text := 'unsubscribed';
  v_is_effective boolean := false;
  v_entitlements jsonb := '[]'::jsonb;
  v_branches_used bigint := 0;
  v_employees_used bigint := 0;
  v_professors_used bigint := 0;
  v_custom_roles_used bigint := 0;
  v_students_used bigint := 0;
  v_sessions_used bigint := 0;
  v_courses_used bigint := 0;
  v_subjects_used bigint := 0;
  v_batches_used bigint := 0;
  v_classrooms_used bigint := 0;
  v_assignments_used bigint := 0;
  v_examinations_used bigint := 0;
begin
  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id;

  if not found or v_inst_status = 'deactivated' then
    raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_owner_auth_id := private.resolve_institute_owner_auth_id(p_institute_id);

  if v_owner_auth_id is not null then
    select * into v_sub
    from private.resolve_owner_effective_subscription(v_owner_auth_id);

    if v_sub.id is not null then
      v_is_effective := true;
      v_derived_status := 'active';

      select p.code, p.name into v_plan_code, v_plan_name
      from public.platform_plan_versions pv
      inner join public.platform_plans p on p.id = pv.plan_id
      where pv.id = v_sub.plan_version_id;

      select coalesce(jsonb_agg(
        jsonb_build_object(
          'feature_id', f.id,
          'feature_key', f.key,
          'feature_name', f.name,
          'feature_type', f.feature_type,
          'entitlement_scope', f.entitlement_scope,
          'unit', f.unit,
          'is_enabled', coalesce(o.is_enabled, pe.is_enabled, false),
          'limit_value', case
            when not coalesce(o.is_enabled, pe.is_enabled, false) then null
            when o.feature_id is not null then o.limit_value
            else pe.limit_value
          end,
          'unlimited', (
            f.feature_type = 'limit'
            and coalesce(o.is_enabled, pe.is_enabled, false)
            and (
              case
                when o.feature_id is not null then o.limit_value
                else pe.limit_value
              end
            ) is null
          ),
          'source', case
            when o.feature_id is not null then 'override'
            when pe.feature_id is not null then 'plan'
            else 'default_disabled'
          end
        ) order by f.key
      ), '[]'::jsonb)
      into v_entitlements
      from public.platform_features f
      left join public.platform_subscription_overrides o
        on o.subscription_id = v_sub.id
       and o.feature_id = f.id
      left join public.platform_plan_entitlements pe
        on pe.plan_version_id = v_sub.plan_version_id
       and pe.feature_id = f.id
      where f.status = 'active';
    else
      select s.* into v_latest
      from public.platform_subscriptions s
      where s.owner_auth_id = v_owner_auth_id
        and s.starts_at <= now()
      order by s.ends_at desc, s.created_at desc
      limit 1;

      if v_latest.id is not null then
        if v_latest.status = 'cancelled' then
          v_derived_status := 'cancelled';
        elsif v_latest.ends_at <= now() or v_latest.status = 'expired' then
          v_derived_status := 'expired';
        end if;
      end if;

      select coalesce(jsonb_agg(
        jsonb_build_object(
          'feature_id', f.id,
          'feature_key', f.key,
          'feature_name', f.name,
          'feature_type', f.feature_type,
          'entitlement_scope', f.entitlement_scope,
          'unit', f.unit,
          'is_enabled', false,
          'limit_value', null,
          'unlimited', false,
          'source', 'default_disabled'
        ) order by f.key
      ), '[]'::jsonb)
      into v_entitlements
      from public.platform_features f
      where f.status = 'active';
    end if;
  end if;

  v_branches_used := coalesce(private.get_institute_resource_count(p_institute_id, 'branches.limit'), 0);
  v_employees_used := coalesce(private.get_institute_resource_count(p_institute_id, 'employees.limit'), 0);
  v_professors_used := coalesce(private.get_institute_resource_count(p_institute_id, 'professors.limit'), 0);
  v_custom_roles_used := coalesce(private.get_institute_resource_count(p_institute_id, 'custom_roles.limit'), 0);
  v_students_used := coalesce(private.get_institute_resource_count(p_institute_id, 'students.limit'), 0);
  v_sessions_used := coalesce(private.get_institute_resource_count(p_institute_id, 'academic_sessions.limit'), 0);
  v_courses_used := coalesce(private.get_institute_resource_count(p_institute_id, 'courses.limit'), 0);
  v_subjects_used := coalesce(private.get_institute_resource_count(p_institute_id, 'subjects.limit'), 0);
  v_batches_used := coalesce(private.get_institute_resource_count(p_institute_id, 'batches.limit'), 0);
  v_classrooms_used := coalesce(private.get_institute_resource_count(p_institute_id, 'classrooms.limit'), 0);
  v_assignments_used := coalesce(private.get_institute_resource_count(p_institute_id, 'assignments.limit'), 0);
  v_examinations_used := coalesce(private.get_institute_resource_count(p_institute_id, 'examinations.limit'), 0);

  return jsonb_build_object(
    'institute_id', p_institute_id,
    'institute_status', v_inst_status,
    'owner_auth_id', v_owner_auth_id,
    'subscription_status', v_derived_status,
    'is_effective', v_is_effective,
    'business_operations_enabled', (v_is_effective and v_inst_status = 'active'),
    'subscription', case
      when v_sub.id is null then null
      else jsonb_build_object(
        'id', v_sub.id,
        'billing_interval', v_sub.billing_interval,
        'starts_at', v_sub.starts_at,
        'ends_at', v_sub.ends_at,
        'status', v_derived_status,
        'plan', jsonb_build_object(
          'code', v_plan_code,
          'name', v_plan_name
        )
      )
    end,
    'entitlements', v_entitlements,
    'usage', jsonb_build_object(
      'branches.limit', v_branches_used,
      'employees.limit', v_employees_used,
      'professors.limit', v_professors_used,
      'custom_roles.limit', v_custom_roles_used,
      'students.limit', v_students_used,
      'academic_sessions.limit', v_sessions_used,
      'courses.limit', v_courses_used,
      'subjects.limit', v_subjects_used,
      'batches.limit', v_batches_used,
      'classrooms.limit', v_classrooms_used,
      'assignments.limit', v_assignments_used,
      'examinations.limit', v_examinations_used
    )
  );
end;
$$;

revoke all on function private.build_institute_entitlement_snapshot(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Shared Concurrency-Safe Academic Quota Trigger
--    Arguments: tg_argv[0] = feature_key, tg_argv[1..] = counted status values
-- ---------------------------------------------------------------------------
create or replace function private.enforce_academic_resource_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_feature_key text := tg_argv[0];
  v_new_counted boolean := false;
  v_old_counted boolean := false;
  v_idx integer;
begin
  for v_idx in 1..(tg_nargs - 1) loop
    if new.status = tg_argv[v_idx] then
      v_new_counted := true;
    end if;
    if tg_op = 'UPDATE' and old.status = tg_argv[v_idx] then
      v_old_counted := true;
    end if;
  end loop;

  if not v_new_counted then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and v_old_counted
     and old.institute_id = new.institute_id then
    return new;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, v_feature_key, 1);
  return new;
end;
$$;

revoke all on function private.enforce_academic_resource_entitlement_limit()
  from public, anon, authenticated;

drop trigger if exists trg_academic_sessions_enforce_limit on public.academic_sessions;
create trigger trg_academic_sessions_enforce_limit
  before insert or update of status, institute_id on public.academic_sessions
  for each row
  execute function private.enforce_academic_resource_entitlement_limit(
    'academic_sessions.limit', 'upcoming', 'active', 'completed'
  );

drop trigger if exists trg_academic_courses_enforce_limit on public.academic_courses;
create trigger trg_academic_courses_enforce_limit
  before insert or update of status, institute_id on public.academic_courses
  for each row
  execute function private.enforce_academic_resource_entitlement_limit(
    'courses.limit', 'active'
  );

drop trigger if exists trg_academic_subjects_enforce_limit on public.academic_subjects;
create trigger trg_academic_subjects_enforce_limit
  before insert or update of status, institute_id on public.academic_subjects
  for each row
  execute function private.enforce_academic_resource_entitlement_limit(
    'subjects.limit', 'active'
  );

drop trigger if exists trg_academic_batches_enforce_limit on public.academic_batches;
create trigger trg_academic_batches_enforce_limit
  before insert or update of status, institute_id on public.academic_batches
  for each row
  execute function private.enforce_academic_resource_entitlement_limit(
    'batches.limit', 'upcoming', 'active'
  );

drop trigger if exists trg_institute_classrooms_enforce_limit on public.institute_classrooms;
create trigger trg_institute_classrooms_enforce_limit
  before insert or update of status, institute_id on public.institute_classrooms
  for each row
  execute function private.enforce_academic_resource_entitlement_limit(
    'classrooms.limit', 'active'
  );

drop trigger if exists trg_academic_assignments_enforce_limit on public.academic_assignments;
create trigger trg_academic_assignments_enforce_limit
  before insert or update of status, institute_id on public.academic_assignments
  for each row
  execute function private.enforce_academic_resource_entitlement_limit(
    'assignments.limit', 'draft', 'published'
  );

drop trigger if exists trg_academic_exams_enforce_limit on public.academic_exams;
create trigger trg_academic_exams_enforce_limit
  before insert or update of status, institute_id on public.academic_exams
  for each row
  execute function private.enforce_academic_resource_entitlement_limit(
    'examinations.limit', 'draft', 'scheduled', 'in_progress'
  );

-- ---------------------------------------------------------------------------
-- 4. Publish Successor Plan Versions with Approved Academic Resource Limits
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_spec record;
  v_plan_id uuid;
  v_plan_status text;
  v_actor_id uuid;
  v_version_id uuid;
  v_version_number integer;
  v_expected jsonb;
  v_feature_count integer;
  v_expected_count integer;
begin
  select a.id
    into v_actor_id
  from public.platform_auth a
  join public.platform_auth_roles ar on ar.auth_id = a.id
  join public.platform_roles r on r.id = ar.role_id
  where r.system_key = 'super_admin'
  order by a.created_at, a.id
  limit 1;

  if v_actor_id is null then
    raise exception 'SUB_BE_07_PLATFORM_ACTOR_MISSING: Cannot attribute successor plan versions without a super_admin account';
  end if;

  for v_spec in
    select *
    from jsonb_to_recordset(
      '[
        {"code":"trial","price":0,"trial_days":30,"branch_limit":1,"student_limit":100,"employee_limit":3,"staff_account_limit":3,"professor_limit":3,"custom_role_limit":3,"session_limit":10,"course_limit":3,"subject_limit":3,"batch_limit":1,"classroom_limit":1,"assignment_limit":5,"exam_limit":1,"email_allowance":null},
        {"code":"starter","price":14999,"trial_days":0,"branch_limit":1,"student_limit":200,"employee_limit":5,"staff_account_limit":10,"professor_limit":10,"custom_role_limit":20,"session_limit":20,"course_limit":null,"subject_limit":null,"batch_limit":10,"classroom_limit":10,"assignment_limit":null,"exam_limit":null,"email_allowance":500},
        {"code":"growth","price":29999,"trial_days":0,"branch_limit":2,"student_limit":400,"employee_limit":10,"staff_account_limit":20,"professor_limit":20,"custom_role_limit":30,"session_limit":30,"course_limit":null,"subject_limit":null,"batch_limit":null,"classroom_limit":null,"assignment_limit":null,"exam_limit":null,"email_allowance":1000},
        {"code":"professional","price":59999,"trial_days":0,"branch_limit":3,"student_limit":500,"employee_limit":20,"staff_account_limit":20,"professor_limit":30,"custom_role_limit":40,"session_limit":40,"course_limit":null,"subject_limit":null,"batch_limit":null,"classroom_limit":null,"assignment_limit":null,"exam_limit":null,"email_allowance":2000}
      ]'::jsonb
    ) as x(
      code text,
      price numeric,
      trial_days integer,
      branch_limit bigint,
      student_limit bigint,
      employee_limit bigint,
      staff_account_limit bigint,
      professor_limit bigint,
      custom_role_limit bigint,
      session_limit bigint,
      course_limit bigint,
      subject_limit bigint,
      batch_limit bigint,
      classroom_limit bigint,
      assignment_limit bigint,
      exam_limit bigint,
      email_allowance bigint
    )
  loop
    select p.id, p.status
      into v_plan_id, v_plan_status
    from public.platform_plans p
    where p.code = v_spec.code
    for update;

    if not found then
      raise exception 'SUB_BE_07_PLAN_MISSING: Expected plan % does not exist', v_spec.code;
    end if;

    if v_plan_status = 'archived' then
      raise exception 'SUB_BE_07_PLAN_ARCHIVED: Plan % is archived', v_spec.code;
    end if;

    select jsonb_agg(x.value order by x.value ->> 'key')
      into v_expected
    from jsonb_array_elements(
      jsonb_build_array(
        jsonb_build_object('key','institutes.limit','is_enabled',true,'limit_value',1),
        jsonb_build_object('key','branches.limit','is_enabled',true,'limit_value',v_spec.branch_limit),
        jsonb_build_object('key','students.limit','is_enabled',true,'limit_value',v_spec.student_limit),
        jsonb_build_object('key','employees.limit','is_enabled',true,'limit_value',v_spec.employee_limit),
        jsonb_build_object('key','staff_accounts.limit','is_enabled',true,'limit_value',v_spec.staff_account_limit),
        jsonb_build_object('key','professors.limit','is_enabled',true,'limit_value',v_spec.professor_limit),
        jsonb_build_object('key','custom_roles.limit','is_enabled',true,'limit_value',v_spec.custom_role_limit),
        jsonb_build_object('key','academic_sessions.limit','is_enabled',true,'limit_value',v_spec.session_limit),
        jsonb_build_object('key','courses.limit','is_enabled',true,'limit_value',v_spec.course_limit),
        jsonb_build_object('key','subjects.limit','is_enabled',true,'limit_value',v_spec.subject_limit),
        jsonb_build_object('key','batches.limit','is_enabled',true,'limit_value',v_spec.batch_limit),
        jsonb_build_object('key','classrooms.limit','is_enabled',true,'limit_value',v_spec.classroom_limit),
        jsonb_build_object('key','assignments.limit','is_enabled',true,'limit_value',v_spec.assignment_limit),
        jsonb_build_object('key','examinations.limit','is_enabled',true,'limit_value',v_spec.exam_limit),
        jsonb_build_object('key','academic.enabled','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','fees.enabled','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','student_portal.enabled','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','website.enabled','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','website.custom_domain','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.email.enabled','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.sms.enabled','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.whatsapp.enabled','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.email.managed_provider','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.sms.managed_provider','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.whatsapp.managed_provider','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.email.institute_provider','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.sms.institute_provider','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.whatsapp.institute_provider','is_enabled',true,'limit_value',null),
        jsonb_build_object('key','communication.sms.monthly_allowance','is_enabled',true,'limit_value',0),
        jsonb_build_object('key','communication.whatsapp.monthly_allowance','is_enabled',true,'limit_value',0),
        jsonb_build_object('key','communication.prepaid_credits.enabled','is_enabled',true,'limit_value',null)
      ) || case
        when v_spec.email_allowance is not null then
          jsonb_build_array(
            jsonb_build_object('key','communication.email.monthly_allowance','is_enabled',true,'limit_value',v_spec.email_allowance)
          )
        else '[]'::jsonb
      end
    ) as x(value);

    v_expected_count := jsonb_array_length(v_expected);

    select count(*)
      into v_feature_count
    from public.platform_features f
    where f.status = 'active'
      and f.key in (
        select x.value ->> 'key'
        from jsonb_array_elements(v_expected) as x(value)
      );

    if v_feature_count <> v_expected_count then
      raise exception 'SUB_BE_07_FEATURE_CATALOG_INCOMPLETE: Required entitlement keys missing or inactive for %', v_spec.code;
    end if;

    -- Idempotency: reuse exact published version if already present.
    select v.id
      into v_version_id
    from public.platform_plan_versions v
    where v.plan_id = v_plan_id
      and v.billing_interval = 'annual'
      and v.price = v_spec.price
      and v.currency = 'INR'
      and v.trial_days = v_spec.trial_days
      and v.status = 'published'
      and (
        select coalesce(jsonb_agg(jsonb_build_object(
          'key', f.key,
          'is_enabled', e.is_enabled,
          'limit_value', e.limit_value
        ) order by f.key), '[]'::jsonb)
        from public.platform_plan_entitlements e
        join public.platform_features f on f.id = e.feature_id
        where e.plan_version_id = v.id
      ) = v_expected
    order by v.version_number desc
    limit 1;

    if v_version_id is not null then
      continue;
    end if;

    select coalesce(max(v.version_number), 0) + 1
      into v_version_number
    from public.platform_plan_versions v
    where v.plan_id = v_plan_id
      and v.billing_interval = 'annual';

    insert into public.platform_plan_versions (
      plan_id, version_number, billing_interval, price, currency,
      trial_days, effective_from, status, created_by
    ) values (
      v_plan_id, v_version_number, 'annual', v_spec.price, 'INR',
      v_spec.trial_days, clock_timestamp(), 'draft', v_actor_id
    ) returning id into v_version_id;

    insert into public.platform_plan_entitlements (plan_version_id, feature_id, is_enabled, limit_value)
    select v_version_id, f.id, (x.value ->> 'is_enabled')::boolean,
      nullif(x.value ->> 'limit_value', '')::bigint
    from jsonb_array_elements(v_expected) as x(value)
    join public.platform_features f on f.key = x.value ->> 'key'
    where f.status = 'active';

    -- Retire prior published annual version(s); existing subscriptions keep immutable plan_version_id.
    update public.platform_plan_versions
    set status = 'retired'
    where plan_id = v_plan_id
      and billing_interval = 'annual'
      and status = 'published'
      and id <> v_version_id;

    update public.platform_plan_versions
    set status = 'published'
    where id = v_version_id
      and status = 'draft';
  end loop;
end;
$migration$;
