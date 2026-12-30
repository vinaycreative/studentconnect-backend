-- SUB-BE-03: Publish a new independent no-card trial version. Existing trial
-- subscription and claim rows continue to reference their original version.
do $migration$
declare
  v_plan_id uuid;
  v_plan_status text;
  v_actor_id uuid;
  v_version_id uuid;
  v_version_number integer;
  v_expected jsonb;
  v_actual jsonb;
  v_feature_count integer;
  v_expected_count integer := 21;
begin
  select a.id into v_actor_id
  from public.platform_auth a
  join public.platform_auth_roles ar on ar.auth_id = a.id
  join public.platform_roles r on r.id = ar.role_id
  where r.system_key = 'super_admin'
  order by a.created_at, a.id
  limit 1;

  if v_actor_id is null then
    raise exception 'SUB_BE_03_PLATFORM_ACTOR_MISSING: Cannot attribute the trial version without a super_admin account';
  end if;

  select p.id, p.status into v_plan_id, v_plan_status
  from public.platform_plans p
  where p.code = 'trial'
  for update;

  if not found then
    raise exception 'SUB_BE_03_TRIAL_PLAN_MISSING: Preserve the existing trial identity and resolve catalog setup first';
  end if;
  if v_plan_status = 'archived' then
    raise exception 'SUB_BE_03_TRIAL_PLAN_ARCHIVED: Preserve the archived identity and resolve through an authorized catalog operation';
  end if;

  update public.platform_plans
  set name = '30-Day Free Trial',
      description = 'Explore the complete StudentConnect application for 30 days, subject to trial resource and communication allowances. No payment method required.',
      sort_order = 0,
      status = 'active'
  where id = v_plan_id
    and (name is distinct from '30-Day Free Trial'
      or description is distinct from 'Explore the complete StudentConnect application for 30 days, subject to trial resource and communication allowances. No payment method required.'
      or sort_order is distinct from 0
      or status is distinct from 'active');

  select jsonb_agg(x.value order by x.value ->> 'key') into v_expected
  from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('key','institutes.limit','is_enabled',true,'limit_value',1),
    jsonb_build_object('key','branches.limit','is_enabled',true,'limit_value',1),
    jsonb_build_object('key','students.limit','is_enabled',true,'limit_value',100),
    jsonb_build_object('key','employees.limit','is_enabled',true,'limit_value',3),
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
  )) as x(value);

  select count(*) into v_feature_count
  from public.platform_features f
  where f.status = 'active'
    and f.key in (select x.value ->> 'key' from jsonb_array_elements(v_expected) as x(value));
  if v_feature_count <> v_expected_count then
    raise exception 'SUB_BE_03_FEATURE_CATALOG_INCOMPLETE: Required existing trial entitlement keys are missing or inactive';
  end if;

  -- Reuse an exact published version on replay; never rewrite published terms.
  select v.id into v_version_id
  from public.platform_plan_versions v
  where v.plan_id = v_plan_id
    and v.billing_interval = 'annual'
    and v.price = 0
    and v.currency = 'INR'
    and v.trial_days = 30
    and v.status = 'published'
    and (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'is_enabled', e.is_enabled, 'limit_value', e.limit_value) order by f.key), '[]'::jsonb)
         from public.platform_plan_entitlements e join public.platform_features f on f.id = e.feature_id
         where e.plan_version_id = v.id) = v_expected
  order by v.version_number desc limit 1;

  if v_version_id is not null then
    return;
  end if;

  if exists (select 1 from public.platform_plan_versions v
             where v.plan_id = v_plan_id and v.billing_interval = 'annual'
               and v.status = 'published' and v.effective_from > clock_timestamp()) then
    raise exception 'SUB_BE_03_FUTURE_VERSION_CONFLICT: A future published trial version exists; preserve it and resolve sequencing explicitly';
  end if;

  select v.id into v_version_id
  from public.platform_plan_versions v
  where v.plan_id = v_plan_id and v.billing_interval = 'annual'
    and v.price = 0 and v.currency = 'INR' and v.trial_days = 30 and v.status = 'draft'
    and (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'is_enabled', e.is_enabled, 'limit_value', e.limit_value) order by f.key), '[]'::jsonb)
         from public.platform_plan_entitlements e join public.platform_features f on f.id = e.feature_id
         where e.plan_version_id = v.id) = v_expected
  order by v.version_number desc limit 1;

  if v_version_id is null then
    select coalesce(max(v.version_number), 0) + 1 into v_version_number
    from public.platform_plan_versions v
    where v.plan_id = v_plan_id and v.billing_interval = 'annual';

    insert into public.platform_plan_versions (
      plan_id, version_number, billing_interval, price, currency, trial_days,
      effective_from, status, created_by
    ) values (
      v_plan_id, v_version_number, 'annual', 0, 'INR', 30,
      clock_timestamp(), 'draft', v_actor_id
    ) returning id into v_version_id;

    insert into public.platform_plan_entitlements (plan_version_id, feature_id, is_enabled, limit_value)
    select v_version_id, f.id, (x.value ->> 'is_enabled')::boolean,
      nullif(x.value ->> 'limit_value', '')::bigint
    from jsonb_array_elements(v_expected) as x(value)
    join public.platform_features f on f.key = x.value ->> 'key' and f.status = 'active';
  end if;

  update public.platform_plan_versions set status = 'published'
  where id = v_version_id and status = 'draft';
end;
$migration$;
