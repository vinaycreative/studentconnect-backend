-- SUB-BE-03 lifecycle compatibility: a paid plan purchased during an active
-- trial must be scheduled at the trial's stored expiry boundary.
create or replace function private.renew_owner_subscription_core(
  p_actor_id uuid,
  p_subscription_id uuid,
  p_plan_version_id uuid default null,
  p_payment_confirmed boolean default false,
  p_payment_reference text default null,
  p_agreed_price numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.platform_subscriptions%rowtype;
  v_auth_status text;
  v_latest public.platform_subscriptions%rowtype;
  v_plan_version_id uuid;
  v_version public.platform_plan_versions%rowtype;
  v_plan_status text;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_prev_id uuid;
  v_status text;
  v_code text;
  v_created public.platform_subscriptions%rowtype;
begin
  if p_payment_confirmed is not true or nullif(btrim(coalesce(p_payment_reference, '')), '') is null then
    raise exception 'PAYMENT_CONFIRMATION_REQUIRED: Confirmed payment is required before subscription renewal'
      using errcode = '42501';
  end if;

  select s.* into v_target
  from public.platform_subscriptions s
  where s.id = p_subscription_id;
  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select a.status into v_auth_status
  from public.institute_auth a
  where a.id = v_target.owner_auth_id
  for update;
  if not found or v_auth_status <> 'active' then
    raise exception 'OWNER_ACCOUNT_NOT_ACTIVE: Active owner authentication account is required'
      using errcode = '42501';
  end if;

  perform private.sync_owner_subscription_lifecycle(v_target.owner_auth_id);

  select s.* into v_target
  from public.platform_subscriptions s
  where s.id = p_subscription_id;
  if v_target.status in ('cancelled', 'superseded') then
    raise exception 'SUBSCRIPTION_NOT_RENEWABLE: Cancelled or superseded subscriptions cannot be renewed directly; activate a new subscription'
      using errcode = '42501';
  end if;

  select s.* into v_latest
  from public.platform_subscriptions s
  where s.owner_auth_id = v_target.owner_auth_id
    and s.status in ('active', 'scheduled', 'trial')
    and s.ends_at > now()
  order by s.ends_at desc, s.created_at desc
  limit 1;

  if v_latest.id is not null then
    if v_target.status = 'expired' then
      raise exception 'STALE_SUBSCRIPTION_REFERENCE: Renew from the current active or scheduled subscription'
        using errcode = '23505';
    end if;
    v_starts_at := v_latest.ends_at;
    v_prev_id := v_latest.id;
    v_status := 'scheduled';
  else
    v_starts_at := now();
    v_prev_id := v_target.id;
    v_status := 'active';
  end if;

  v_plan_version_id := coalesce(p_plan_version_id, v_target.plan_version_id);
  select v.* into v_version
  from public.platform_plan_versions v
  where v.id = v_plan_version_id;
  if not found then
    raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select p.status into v_plan_status
  from public.platform_plans p
  where p.id = v_version.plan_id;
  if v_plan_status <> 'active' or v_version.status <> 'published' or v_version.effective_from > now() then
    raise exception 'PLAN_VERSION_NOT_ELIGIBLE: Renewal requires an active plan and effective published plan version'
      using errcode = '23514';
  end if;

  v_ends_at := case
    when v_version.billing_interval = 'monthly' then v_starts_at + interval '1 month'
    else v_starts_at + interval '1 year'
  end;
  v_code := private.allocate_subscription_code();

  insert into public.platform_subscriptions (
    owner_auth_id, plan_version_id, previous_subscription_id, subscription_code,
    agreed_price, currency, billing_interval, starts_at, ends_at, trial_ends_at,
    grace_ends_at, auto_renew, status, created_by
  ) values (
    v_target.owner_auth_id, v_version.id, v_prev_id, v_code,
    coalesce(p_agreed_price, v_version.price), v_version.currency,
    v_version.billing_interval, v_starts_at, v_ends_at, null, null,
    false, v_status, p_actor_id
  ) returning * into v_created;

  return to_jsonb(v_created);
end;
$$;
