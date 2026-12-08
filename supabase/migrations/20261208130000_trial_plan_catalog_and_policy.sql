-- Add the no-card 14-day trial offering to the authoritative commercial catalog.
-- Trial assignment/checkout orchestration remains a later subscription workflow.

do $$
declare
  v_plan_id uuid;
  v_version_id uuid;
  v_created_by uuid;
begin
  select id into v_created_by
  from public.platform_auth
  order by created_at
  limit 1;

  if v_created_by is null then
    raise exception 'PLATFORM_AUTH_BOOTSTRAP_REQUIRED: A platform account is required to seed plan versions';
  end if;

  insert into public.platform_plans (code, name, description, sort_order, status)
  values (
    'trial',
    '14-Day Trial',
    'Explore StudentConnect for 14 days with limited workspace capacity. No payment method required.',
    0,
    'active'
  )
  on conflict (code) do update
    set name = excluded.name,
        description = excluded.description,
        sort_order = excluded.sort_order,
        status = excluded.status
  returning id into v_plan_id;

  if v_plan_id is null then
    select id into v_plan_id from public.platform_plans where code = 'trial';
  end if;

  insert into public.platform_plan_versions (
    plan_id,
    version_number,
    billing_interval,
    price,
    currency,
    trial_days,
    effective_from,
    status,
    created_by
  )
  values (
    v_plan_id,
    1,
    'annual',
    0,
    'INR',
    14,
    now(),
    'draft',
    v_created_by
  )
  on conflict (plan_id, billing_interval, version_number) do nothing
  returning id into v_version_id;

  if v_version_id is null then
    select id into v_version_id
    from public.platform_plan_versions
    where plan_id = v_plan_id
      and billing_interval = 'annual'
      and version_number = 1;
  end if;

  insert into public.platform_plan_entitlements (plan_version_id, feature_id, is_enabled, limit_value)
  select
    v_version_id,
    f.id,
    case f.key
      when 'website.custom_domain' then false
      else true
    end,
    case f.key
      when 'institutes.limit' then 1
      when 'branches.limit' then 1
      when 'students.limit' then 50
      when 'employees.limit' then 2
      else null
    end
  from public.platform_features f
  where f.status = 'active'
  on conflict (plan_version_id, feature_id) do nothing;

  update public.platform_plan_versions
  set status = 'published'
  where id = v_version_id
    and status = 'draft';
end $$;

-- Trial subscriptions are valid commercial records when their terms match the
-- dedicated trial plan. Paid plans still require payment-confirmed workflows.
create or replace function private.protect_and_validate_platform_subscription()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_version public.platform_plan_versions%rowtype;
  v_plan_status text;
  v_plan_code text;
  v_has_cycle boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'SUBSCRIPTION_HISTORY_IMMUTABLE: Subscription records cannot be deleted'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    select v.* into v_version
    from public.platform_plan_versions v
    where v.id = new.plan_version_id;

    if not found then
      raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
    end if;

    select p.status, p.code into v_plan_status, v_plan_code
    from public.platform_plans p
    where p.id = v_version.plan_id;

    if v_plan_status <> 'active' or v_version.status <> 'published' or v_version.effective_from > now() then
      raise exception 'PLAN_VERSION_NOT_ELIGIBLE: Subscription requires an active plan and an effective published version'
        using errcode = '23514';
    end if;

    if new.grace_ends_at is not null then
      raise exception 'GRACE_PERIOD_NOT_SUPPORTED: Grace periods are not enabled under current policy'
        using errcode = '23514';
    end if;

    if new.auto_renew is distinct from false then
      raise exception 'AUTO_RENEW_NOT_SUPPORTED: Only manual renewal is enabled under current policy'
        using errcode = '23514';
    end if;

    if v_plan_code = 'trial' then
      if new.status <> 'trial'
         or new.trial_ends_at is null
         or new.trial_ends_at <= new.starts_at
         or new.trial_ends_at > new.ends_at
         or new.agreed_price <> 0 then
        raise exception 'INVALID_TRIAL_TERMS: Trial subscriptions require zero price, trial status, and a valid trial period'
          using errcode = '23514';
      end if;
    else
      if new.trial_ends_at is not null or new.status not in ('active', 'scheduled') then
        raise exception 'INVALID_PAID_SUBSCRIPTION_TERMS: Paid subscriptions cannot use trial terms and must start active or scheduled'
          using errcode = '23514';
      end if;
    end if;

    if new.currency <> v_version.currency or new.billing_interval <> v_version.billing_interval then
      raise exception 'COMMERCIAL_TERMS_MISMATCH: Subscription terms must match the plan version'
        using errcode = '23514';
    end if;

    if new.previous_subscription_id is not null then
      with recursive chain as (
        select s.id, s.previous_subscription_id, array[s.id] as visited
        from public.platform_subscriptions s
        where s.id = new.previous_subscription_id
        union all
        select s.id, s.previous_subscription_id, c.visited || s.id
        from public.platform_subscriptions s
        inner join chain c on c.previous_subscription_id = s.id
        where not (s.id = any(c.visited))
      )
      select exists (select 1 from chain where id = new.id) into v_has_cycle;

      if v_has_cycle then
        raise exception 'CIRCULAR_SUBSCRIPTION_HISTORY: Circular previous_subscription_id detected'
          using errcode = '23514';
      end if;
    end if;

    return new;
  end if;

  if new.id is distinct from old.id
     or new.owner_auth_id is distinct from old.owner_auth_id
     or new.plan_version_id is distinct from old.plan_version_id
     or new.previous_subscription_id is distinct from old.previous_subscription_id
     or new.subscription_code is distinct from old.subscription_code
     or new.agreed_price is distinct from old.agreed_price
     or new.currency is distinct from old.currency
     or new.billing_interval is distinct from old.billing_interval
     or new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.trial_ends_at is distinct from old.trial_ends_at
     or new.grace_ends_at is distinct from old.grace_ends_at
     or new.auto_renew is distinct from old.auto_renew
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'SUBSCRIPTION_TERMS_IMMUTABLE: Commercial terms and period bounds cannot be altered'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if old.status in ('expired', 'cancelled', 'superseded') then
      raise exception 'SUBSCRIPTION_TERMINAL_STATUS: Terminal subscriptions cannot transition'
        using errcode = '42501';
    end if;

    if old.status = 'scheduled' and new.status not in ('active', 'trial', 'expired', 'cancelled', 'superseded') then
      raise exception 'INVALID_SUBSCRIPTION_TRANSITION: Invalid transition from scheduled'
        using errcode = '23514';
    end if;

    if old.status in ('active', 'trial', 'past_due') and new.status not in ('active', 'trial', 'expired', 'cancelled', 'superseded') then
      raise exception 'INVALID_SUBSCRIPTION_TRANSITION: Invalid transition from current subscription state'
        using errcode = '23514';
    end if;

    if new.status = 'trial' then
      select p.code into v_plan_code
      from public.platform_plan_versions v
      inner join public.platform_plans p on p.id = v.plan_id
      where v.id = old.plan_version_id;

      if v_plan_code <> 'trial' then
        raise exception 'INVALID_TRIAL_TERMS: Only the dedicated trial plan can use trial status'
          using errcode = '23514';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.resolve_owner_effective_subscription(p_owner_auth_id uuid)
returns public.platform_subscriptions
language sql
stable
security definer
set search_path = ''
as $$
  select s.*
  from public.platform_subscriptions s
  where s.owner_auth_id = p_owner_auth_id
    and s.status in ('active', 'trial', 'scheduled')
    and s.starts_at <= now()
    and s.ends_at > now()
  order by s.starts_at desc, s.created_at desc
  limit 1;
$$;
