-- SUB-BE-11: Communication Allowance & Trial Consumption
--
-- Scope:
-- 1. Register institute-scoped numeric entitlement communication.email.trial_allowance
--    (100 email recipients across the entire 30-day trial, never resetting monthly).
-- 2. Extend public.communication_usage_periods with period_type ('calendar_month' | 'trial_period')
--    and a unique index scoping trial allowance periods per (institute_id, channel, subscription_id, is_test).
-- 3. Update public.service_resolve_communication_usage_period with backward-compatible optional
--    parameters (p_period_type, p_period_start, p_period_end) so trial usage spans the full
--    subscription period regardless of calendar month, calendar year, or timezone changes.
-- 4. Publish successor Trial (30d) plan version adding communication.email.trial_allowance = 100
--    while preserving all paid plans (Starter 500/mo, Growth 1,000/mo, Professional 2,000/mo),
--    zero SMS/WhatsApp included allowances, prices, billing intervals, and historical versions.

-- ---------------------------------------------------------------------------
-- 1. Register Trial Email Allowance Entitlement
-- ---------------------------------------------------------------------------
insert into public.platform_features (
  key, name, description, feature_type, entitlement_scope, unit, status
)
values
  (
    'communication.email.trial_allowance',
    'Trial Email Allowance',
    'Total included managed email recipients across the entire 30-day trial period (no monthly reset)',
    'limit',
    'institute',
    'email_recipients',
    'active'
  )
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Extend communication_usage_periods with period_type
-- ---------------------------------------------------------------------------
alter table public.communication_usage_periods
  add column if not exists period_type text not null default 'calendar_month';

alter table public.communication_usage_periods
  drop constraint if exists chk_communication_usage_period_type;

alter table public.communication_usage_periods
  add constraint chk_communication_usage_period_type
  check (period_type in ('calendar_month', 'trial_period'));

create unique index if not exists uq_communication_usage_period_trial_scope
  on public.communication_usage_periods (institute_id, channel, subscription_id, is_test)
  where period_type = 'trial_period';

-- ---------------------------------------------------------------------------
-- 3. Backward-Compatible service_resolve_communication_usage_period
-- ---------------------------------------------------------------------------
drop function if exists public.service_resolve_communication_usage_period(uuid, text, timestamptz, bigint, uuid, uuid, boolean);

create or replace function public.service_resolve_communication_usage_period(
  p_institute_id uuid,
  p_channel text,
  p_at timestamptz,
  p_included_allowance_limit bigint,
  p_subscription_id uuid,
  p_plan_version_id uuid,
  p_is_test boolean,
  p_period_type text default 'calendar_month',
  p_period_start timestamptz default null,
  p_period_end timestamptz default null
) returns public.communication_usage_periods
language plpgsql security definer set search_path = '' as $$
declare
  v_timezone text;
  v_status text;
  v_start timestamptz;
  v_end timestamptz;
  v_period public.communication_usage_periods%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_channel not in ('email', 'sms', 'whatsapp')
     or p_period_type not in ('calendar_month', 'trial_period')
     or (p_included_allowance_limit is not null and p_included_allowance_limit < 0) then
    raise exception 'COMMUNICATION_USAGE_PERIOD_INVALID' using errcode = '22023';
  end if;

  select i.timezone, i.status into v_timezone, v_status
  from public.institutes i
  where i.id = p_institute_id;
  if not found then raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'INSTITUTE_UNAVAILABLE' using errcode = '42501'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'communication-usage:' || p_institute_id::text || ':' || p_channel || ':' || p_is_test::text, 0));

  if p_period_type = 'trial_period' then
    if p_subscription_id is null or p_period_start is null or p_period_end is null or p_period_end <= p_period_start then
      raise exception 'COMMUNICATION_USAGE_PERIOD_INVALID' using errcode = '22023';
    end if;

    -- Trial allowance period is keyed strictly to the trial subscription ID;
    -- calendar month/year crossings and institute timezone changes never reset it.
    select * into v_period
    from public.communication_usage_periods up
    where up.institute_id = p_institute_id
      and up.channel = p_channel
      and up.period_type = 'trial_period'
      and up.subscription_id = p_subscription_id
      and up.is_test = p_is_test
    for update;

    if found then
      if v_period.included_allowance_limit is distinct from p_included_allowance_limit then
        raise exception 'COMMUNICATION_ALLOWANCE_CHANGED_DURING_PERIOD' using errcode = '23514';
      end if;
      if v_period.plan_version_id is distinct from p_plan_version_id then
        raise exception 'COMMUNICATION_SUBSCRIPTION_CHANGED_DURING_PERIOD' using errcode = '23514';
      end if;
      return v_period;
    end if;

    insert into public.communication_usage_periods (
      institute_id, channel, period_type, period_start, period_end, timezone_snapshot,
      subscription_id, plan_version_id, included_allowance_limit, is_test
    ) values (
      p_institute_id, p_channel, 'trial_period', p_period_start, p_period_end, v_timezone,
      p_subscription_id, p_plan_version_id, p_included_allowance_limit, p_is_test
    ) returning * into v_period;
    return v_period;
  end if;

  -- Default: institute-local calendar month (paid plans)
  select b.period_start, b.period_end into v_start, v_end
  from public.service_communication_usage_period_bounds(v_timezone, coalesce(p_at, clock_timestamp())) b;

  select * into v_period
  from public.communication_usage_periods up
  where up.institute_id = p_institute_id
    and up.channel = p_channel
    and up.period_type = 'calendar_month'
    and up.is_test = p_is_test
    and up.period_start < v_end
    and up.period_end > v_start
  for update;

  if found then
    if v_period.period_start <> v_start or v_period.period_end <> v_end or v_period.timezone_snapshot <> v_timezone then
      raise exception 'COMMUNICATION_USAGE_TIMEZONE_CHANGED_DURING_PERIOD' using errcode = '23514';
    end if;
    if v_period.included_allowance_limit is distinct from p_included_allowance_limit then
      raise exception 'COMMUNICATION_ALLOWANCE_CHANGED_DURING_PERIOD' using errcode = '23514';
    end if;
    if v_period.subscription_id is distinct from p_subscription_id or v_period.plan_version_id is distinct from p_plan_version_id then
      raise exception 'COMMUNICATION_SUBSCRIPTION_CHANGED_DURING_PERIOD' using errcode = '23514';
    end if;
    return v_period;
  end if;

  insert into public.communication_usage_periods (
    institute_id, channel, period_type, period_start, period_end, timezone_snapshot,
    subscription_id, plan_version_id, included_allowance_limit, is_test
  ) values (
    p_institute_id, p_channel, 'calendar_month', v_start, v_end, v_timezone,
    p_subscription_id, p_plan_version_id, p_included_allowance_limit, p_is_test
  ) returning * into v_period;
  return v_period;
end;
$$;

revoke all on function public.service_resolve_communication_usage_period(uuid, text, timestamptz, bigint, uuid, uuid, boolean, text, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_resolve_communication_usage_period(uuid, text, timestamptz, bigint, uuid, uuid, boolean, text, timestamptz, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. Publish Successor Trial Version with communication.email.trial_allowance = 100
--    Paid plans (Starter, Growth, Professional) already carry monthly allowances.
-- ---------------------------------------------------------------------------
do $migration$
declare
  v_plan_id uuid;
  v_actor_id uuid;
  v_current_version_id uuid;
  v_new_version_id uuid;
  v_version_number integer;
  v_trial_feature_id uuid;
begin
  select a.id into v_actor_id
  from public.platform_auth a
  join public.platform_auth_roles ar on ar.auth_id = a.id
  join public.platform_roles r on r.id = ar.role_id
  where r.system_key = 'super_admin'
  order by a.created_at, a.id
  limit 1;

  if v_actor_id is null then
    raise exception 'SUB_BE_11_PLATFORM_ACTOR_MISSING: Super admin actor not found';
  end if;

  select f.id into v_trial_feature_id
  from public.platform_features f
  where f.key = 'communication.email.trial_allowance' and f.status = 'active';
  if v_trial_feature_id is null then
    raise exception 'SUB_BE_11_FEATURE_MISSING: communication.email.trial_allowance missing or inactive';
  end if;

  select p.id into v_plan_id
  from public.platform_plans p
  where p.code = 'trial' and p.status <> 'archived'
  for update;
  if v_plan_id is null then
    raise exception 'SUB_BE_11_TRIAL_PLAN_MISSING: Trial plan missing or archived';
  end if;

  select v.id into v_current_version_id
  from public.platform_plan_versions v
  where v.plan_id = v_plan_id
    and v.billing_interval = 'annual'
    and v.price = 0
    and v.trial_days = 30
    and v.status = 'published'
  order by v.version_number desc
  limit 1;
  if v_current_version_id is null then
    raise exception 'SUB_BE_11_TRIAL_VERSION_MISSING: Published 30-day trial version not found';
  end if;

  -- Idempotency: skip if current published trial version already has trial_allowance = 100
  if exists (
    select 1
    from public.platform_plan_entitlements e
    where e.plan_version_id = v_current_version_id
      and e.feature_id = v_trial_feature_id
      and e.is_enabled = true
      and e.limit_value = 100
  ) then
    return;
  end if;

  select coalesce(max(v.version_number), 0) + 1 into v_version_number
  from public.platform_plan_versions v
  where v.plan_id = v_plan_id
    and v.billing_interval = 'annual';

  insert into public.platform_plan_versions (
    plan_id, version_number, billing_interval, price, currency,
    trial_days, effective_from, status, created_by
  ) values (
    v_plan_id, v_version_number, 'annual', 0, 'INR',
    30, clock_timestamp(), 'draft', v_actor_id
  ) returning id into v_new_version_id;

  -- Copy all entitlements from current published 30-day trial version verbatim
  insert into public.platform_plan_entitlements (plan_version_id, feature_id, is_enabled, limit_value)
  select v_new_version_id, e.feature_id, e.is_enabled, e.limit_value
  from public.platform_plan_entitlements e
  where e.plan_version_id = v_current_version_id;

  -- Add trial-wide email allowance (100 recipients for entire 30-day trial)
  insert into public.platform_plan_entitlements (plan_version_id, feature_id, is_enabled, limit_value)
  values (v_new_version_id, v_trial_feature_id, true, 100)
  on conflict (plan_version_id, feature_id) do update
    set is_enabled = true, limit_value = 100;

  -- Retire previous published version; existing trials keep immutable plan_version_id
  update public.platform_plan_versions
  set status = 'retired'
  where plan_id = v_plan_id
    and billing_interval = 'annual'
    and status = 'published'
    and id <> v_new_version_id;

  update public.platform_plan_versions
  set status = 'published'
  where id = v_new_version_id
    and status = 'draft';
end;
$migration$;
