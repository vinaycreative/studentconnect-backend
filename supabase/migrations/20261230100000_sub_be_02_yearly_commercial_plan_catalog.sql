-- SUB-BE-02: Provision the approved annual commercial plans using the existing
-- versioned platform catalog. Prices are stored as INR rupees (numeric(14,2)).
-- Existing trial identities/versions and subscription references are untouched.
do $migration$
declare
  v_spec record;
  v_plan_id uuid;
  v_plan_status text;
  v_actor_id uuid;
  v_version_id uuid;
  v_version_number integer;
  v_expected jsonb;
  v_actual jsonb;
  v_feature_count integer;
  v_expected_count integer := 22;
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
    raise exception 'SUB_BE_02_PLATFORM_ACTOR_MISSING: Cannot attribute catalog versions without the seeded super_admin account';
  end if;

  for v_spec in
    select *
    from jsonb_to_recordset(
      '[
        {"code":"starter","name":"Starter","sort_order":10,"price":14999,"description":"Annual plan for one small coaching institute with a single branch.","branch_limit":1,"student_limit":200,"employee_limit":5,"email_allowance":500},
        {"code":"growth","name":"Growth","sort_order":20,"price":29999,"description":"Annual plan for one growing coaching institute with capacity for two branches.","branch_limit":2,"student_limit":400,"employee_limit":10,"email_allowance":1000},
        {"code":"professional","name":"Professional","sort_order":30,"price":59999,"description":"Annual plan for one established coaching institute with capacity for three branches.","branch_limit":3,"student_limit":500,"employee_limit":20,"email_allowance":2000}
      ]'::jsonb
    ) as x(
      code text,
      name text,
      sort_order integer,
      price numeric,
      description text,
      branch_limit bigint,
      student_limit bigint,
      employee_limit bigint,
      email_allowance bigint
    )
  loop
    insert into public.platform_plans (code, name, description, sort_order, status)
    values (v_spec.code, v_spec.name, v_spec.description, v_spec.sort_order, 'active')
    on conflict (code) do nothing;

    select p.id, p.status
      into v_plan_id, v_plan_status
    from public.platform_plans p
    where p.code = v_spec.code
    for update;

    if v_plan_status = 'archived' then
      raise exception 'SUB_BE_02_PLAN_ARCHIVED: Plan code % already exists as archived; preserve it and resolve through an authorized catalog operation', v_spec.code;
    end if;

    -- Identity metadata may change; published version terms never do.
    update public.platform_plans
    set name = v_spec.name,
        description = v_spec.description,
        sort_order = v_spec.sort_order,
        status = 'active'
    where id = v_plan_id
      and (name is distinct from v_spec.name
        or description is distinct from v_spec.description
        or sort_order is distinct from v_spec.sort_order
        or status is distinct from 'active');

    select jsonb_agg(x.value order by x.value ->> 'key')
      into v_expected
    from jsonb_array_elements(jsonb_build_array(
      jsonb_build_object('key','institutes.limit','is_enabled',true,'limit_value',1),
      jsonb_build_object('key','branches.limit','is_enabled',true,'limit_value',v_spec.branch_limit),
      jsonb_build_object('key','students.limit','is_enabled',true,'limit_value',v_spec.student_limit),
      jsonb_build_object('key','employees.limit','is_enabled',true,'limit_value',v_spec.employee_limit),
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
      jsonb_build_object('key','communication.email.monthly_allowance','is_enabled',true,'limit_value',v_spec.email_allowance),
      jsonb_build_object('key','communication.sms.monthly_allowance','is_enabled',true,'limit_value',0),
      jsonb_build_object('key','communication.whatsapp.monthly_allowance','is_enabled',true,'limit_value',0),
      jsonb_build_object('key','communication.prepaid_credits.enabled','is_enabled',true,'limit_value',null)
    )) as x(value);

    select count(*)
      into v_feature_count
    from public.platform_features f
    where f.status = 'active'
      and f.key in (
        select x.value ->> 'key'
        from jsonb_array_elements(v_expected) as x(value)
      );

    if v_feature_count <> v_expected_count then
      raise exception 'SUB_BE_02_FEATURE_CATALOG_INCOMPLETE: Required existing entitlement keys are missing or inactive';
    end if;

    -- A version matches only when all approved existing entitlements match exactly.
    select v.id
      into v_version_id
    from public.platform_plan_versions v
    where v.plan_id = v_plan_id
      and v.billing_interval = 'annual'
      and v.price = v_spec.price
      and v.currency = 'INR'
      and v.trial_days = 0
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

    if exists (
      select 1 from public.platform_plan_versions v
      where v.plan_id = v_plan_id
        and v.billing_interval = 'annual'
        and v.status = 'published'
        and v.effective_from > clock_timestamp()
    ) then
      raise exception 'SUB_BE_02_FUTURE_VERSION_CONFLICT: Plan % has a future published annual version; preserve it and resolve catalog sequencing explicitly', v_spec.code;
    end if;

    -- Reuse only an already complete draft. Leave unrelated or incomplete drafts intact.
    select v.id
      into v_version_id
    from public.platform_plan_versions v
    where v.plan_id = v_plan_id
      and v.billing_interval = 'annual'
      and v.price = v_spec.price
      and v.currency = 'INR'
      and v.trial_days = 0
      and v.status = 'draft'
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

    if v_version_id is null then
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
        0, clock_timestamp(), 'draft', v_actor_id
      ) returning id into v_version_id;

      insert into public.platform_plan_entitlements (plan_version_id, feature_id, is_enabled, limit_value)
      select v_version_id, f.id, (x.value ->> 'is_enabled')::boolean,
        nullif(x.value ->> 'limit_value', '')::bigint
      from jsonb_array_elements(v_expected) as x(value)
      join public.platform_features f on f.key = x.value ->> 'key'
      where f.status = 'active';
    end if;

    -- Publish the complete annual version and retire prior annual catalog terms.
    -- Existing subscriptions keep their immutable plan_version_id and agreed price.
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
