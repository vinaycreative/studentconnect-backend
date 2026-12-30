-- SUB-BE-09: Communication Resource Quotas (Templates & Senders)
--
-- Scope:
-- 1. Register institute-scoped numeric entitlements in public.platform_features:
--      - communication.templates.limit  (distinct logical institute templates with status in ('draft', 'active'))
--      - communication.senders.limit    (institute senders with activation_status in ('inactive', 'active'))
-- 2. Extend private.get_institute_resource_count and private.build_institute_entitlement_snapshot
--    to include communication.templates.limit and communication.senders.limit.
-- 3. Add concurrency-safe triggers on public.communication_templates (deduplicated by logical
--    template key + channel + language so new versions never consume extra quota) and
--    public.communication_sender_identities (skipping managed senders and verification updates).
-- 4. Publish immutable successor annual versions across Trial (30d: 5/5) and Starter/Growth/
--    Professional (Unlimited/Unlimited), preserving all existing prices, intervals, trial
--    duration, Boolean entitlements, communication allowances, and previously implemented quotas.

-- ---------------------------------------------------------------------------
-- 1. Register Institute-Scoped Communication Resource Entitlements
-- ---------------------------------------------------------------------------
insert into public.platform_features (
  key, name, description, feature_type, entitlement_scope, unit, status
)
values
  (
    'communication.templates.limit',
    'Communication Template Limit',
    'Maximum number of logical institute-owned communication templates per institute',
    'limit',
    'institute',
    'templates',
    'active'
  ),
  (
    'communication.senders.limit',
    'Communication Sender Limit',
    'Maximum number of institute-owned communication sender identities per institute',
    'limit',
    'institute',
    'senders',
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
  elsif p_feature_key = 'enquiries.limit' then
    select count(*)::bigint into v_count
    from public.student_enquiries e
    where e.institute_id = p_institute_id
      and e.status in ('new', 'contacted', 'interested', 'follow_up');
    return v_count;
  elsif p_feature_key = 'enrollments.limit' then
    select count(*)::bigint into v_count
    from public.student_enrollments e
    where e.institute_id = p_institute_id
      and e.status in ('active', 'on_hold');
    return v_count;
  elsif p_feature_key = 'communication.templates.limit' then
    -- Count logical institute-owned templates (distinct key + channel + language), never versions.
    select count(*)::bigint into v_count
    from (
      select distinct t.template_key, t.channel, t.language
      from public.communication_templates t
      where t.ownership_model = 'institute'
        and t.institute_id = p_institute_id
        and t.status in ('draft', 'active')
    ) logical_templates;
    return v_count;
  elsif p_feature_key = 'communication.senders.limit' then
    -- Count institute-owned sender identities (managed platform senders excluded).
    select count(*)::bigint into v_count
    from public.communication_sender_identities s
    where s.ownership_model = 'institute'
      and s.institute_id = p_institute_id
      and s.activation_status in ('inactive', 'active');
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
  v_enquiries_used bigint := 0;
  v_enrollments_used bigint := 0;
  v_comm_templates_used bigint := 0;
  v_comm_senders_used bigint := 0;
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
  v_enquiries_used := coalesce(private.get_institute_resource_count(p_institute_id, 'enquiries.limit'), 0);
  v_enrollments_used := coalesce(private.get_institute_resource_count(p_institute_id, 'enrollments.limit'), 0);
  v_comm_templates_used := coalesce(private.get_institute_resource_count(p_institute_id, 'communication.templates.limit'), 0);
  v_comm_senders_used := coalesce(private.get_institute_resource_count(p_institute_id, 'communication.senders.limit'), 0);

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
      'examinations.limit', v_examinations_used,
      'enquiries.limit', v_enquiries_used,
      'enrollments.limit', v_enrollments_used,
      'communication.templates.limit', v_comm_templates_used,
      'communication.senders.limit', v_comm_senders_used
    )
  );
end;
$$;

revoke all on function private.build_institute_entitlement_snapshot(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Concurrency-Safe Triggers for Logical Templates & Sender Identities
-- ---------------------------------------------------------------------------
create or replace function private.enforce_comm_template_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_already_counted boolean := false;
begin
  -- Platform/system templates never consume institute template quota.
  if new.ownership_model <> 'institute' or new.institute_id is null then
    return new;
  end if;

  if new.status not in ('draft', 'active') then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.ownership_model = 'institute'
     and old.institute_id = new.institute_id
     and old.template_key = new.template_key
     and old.channel = new.channel
     and old.language = new.language
     and old.status in ('draft', 'active') then
    return new;
  end if;

  -- Lock parent institute row BEFORE checking logical-template existence so concurrent
  -- new-template inserts cannot both observe 0 existing versions and bypass quota.
  perform 1
  from public.institutes i
  where i.id = new.institute_id
  for update;

  select exists (
    select 1
    from public.communication_templates t
    where t.ownership_model = 'institute'
      and t.institute_id = new.institute_id
      and t.template_key = new.template_key
      and t.channel = new.channel
      and t.language = new.language
      and t.status in ('draft', 'active')
      and (tg_op = 'INSERT' or t.id <> new.id)
  ) into v_already_counted;

  if v_already_counted then
    return new;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, 'communication.templates.limit', 1);
  return new;
end;
$$;

revoke all on function private.enforce_comm_template_entitlement_limit()
  from public, anon, authenticated;

drop trigger if exists trg_comm_templates_enforce_limit on public.communication_templates;
create trigger trg_comm_templates_enforce_limit
  before insert or update of status, institute_id, ownership_model, template_key, channel, language
  on public.communication_templates
  for each row
  execute function private.enforce_comm_template_entitlement_limit();

create or replace function private.enforce_comm_sender_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Shared managed platform senders never consume institute sender quota.
  if new.ownership_model <> 'institute' or new.institute_id is null then
    return new;
  end if;

  if new.activation_status not in ('inactive', 'active') then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.ownership_model = 'institute'
     and old.institute_id = new.institute_id
     and old.activation_status in ('inactive', 'active') then
    return new;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, 'communication.senders.limit', 1);
  return new;
end;
$$;

revoke all on function private.enforce_comm_sender_entitlement_limit()
  from public, anon, authenticated;

drop trigger if exists trg_comm_sender_identities_enforce_limit on public.communication_sender_identities;
create trigger trg_comm_sender_identities_enforce_limit
  before insert or update of activation_status, institute_id, ownership_model
  on public.communication_sender_identities
  for each row
  execute function private.enforce_comm_sender_entitlement_limit();

-- ---------------------------------------------------------------------------
-- 4. Publish Successor Plan Versions with Approved Template & Sender Limits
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
    raise exception 'SUB_BE_09_PLATFORM_ACTOR_MISSING: Cannot attribute successor plan versions without a super_admin account';
  end if;

  for v_spec in
    select *
    from jsonb_to_recordset(
      '[
        {"code":"trial","price":0,"trial_days":30,"branch_limit":1,"student_limit":100,"employee_limit":3,"staff_account_limit":3,"professor_limit":3,"custom_role_limit":3,"session_limit":10,"course_limit":3,"subject_limit":3,"batch_limit":1,"classroom_limit":1,"assignment_limit":5,"exam_limit":1,"enquiry_limit":100,"enrollment_limit":100,"template_limit":5,"sender_limit":5,"email_allowance":null},
        {"code":"starter","price":14999,"trial_days":0,"branch_limit":1,"student_limit":200,"employee_limit":5,"staff_account_limit":10,"professor_limit":10,"custom_role_limit":20,"session_limit":20,"course_limit":null,"subject_limit":null,"batch_limit":10,"classroom_limit":10,"assignment_limit":null,"exam_limit":null,"enquiry_limit":null,"enrollment_limit":null,"template_limit":null,"sender_limit":null,"email_allowance":500},
        {"code":"growth","price":29999,"trial_days":0,"branch_limit":2,"student_limit":400,"employee_limit":10,"staff_account_limit":20,"professor_limit":20,"custom_role_limit":30,"session_limit":30,"course_limit":null,"subject_limit":null,"batch_limit":null,"classroom_limit":null,"assignment_limit":null,"exam_limit":null,"enquiry_limit":null,"enrollment_limit":null,"template_limit":null,"sender_limit":null,"email_allowance":1000},
        {"code":"professional","price":59999,"trial_days":0,"branch_limit":3,"student_limit":500,"employee_limit":20,"staff_account_limit":20,"professor_limit":30,"custom_role_limit":40,"session_limit":40,"course_limit":null,"subject_limit":null,"batch_limit":null,"classroom_limit":null,"assignment_limit":null,"exam_limit":null,"enquiry_limit":null,"enrollment_limit":null,"template_limit":null,"sender_limit":null,"email_allowance":2000}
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
      enquiry_limit bigint,
      enrollment_limit bigint,
      template_limit bigint,
      sender_limit bigint,
      email_allowance bigint
    )
  loop
    select p.id, p.status
      into v_plan_id, v_plan_status
    from public.platform_plans p
    where p.code = v_spec.code
    for update;

    if not found then
      raise exception 'SUB_BE_09_PLAN_MISSING: Expected plan % does not exist', v_spec.code;
    end if;

    if v_plan_status = 'archived' then
      raise exception 'SUB_BE_09_PLAN_ARCHIVED: Plan % is archived', v_spec.code;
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
        jsonb_build_object('key','enquiries.limit','is_enabled',true,'limit_value',v_spec.enquiry_limit),
        jsonb_build_object('key','enrollments.limit','is_enabled',true,'limit_value',v_spec.enrollment_limit),
        jsonb_build_object('key','communication.templates.limit','is_enabled',true,'limit_value',v_spec.template_limit),
        jsonb_build_object('key','communication.senders.limit','is_enabled',true,'limit_value',v_spec.sender_limit),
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
      raise exception 'SUB_BE_09_FEATURE_CATALOG_INCOMPLETE: Required entitlement keys missing or inactive for %', v_spec.code;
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
