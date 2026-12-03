-- Migration 11: Strict Role Isolation for SECURITY DEFINER Subscription & Snapshot RPCs
-- Separates authenticated (RLS/permission-checked) RPCs from service_role-only internal RPCs
-- so SECURITY DEFINER functions never rely on current_user inside PostgreSQL.

-- ---------------------------------------------------------------------------
-- 1. Core Internal Helpers (private schema, never exposed)
-- ---------------------------------------------------------------------------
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
  v_students_used bigint := 0;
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
  v_students_used := coalesce(private.get_institute_resource_count(p_institute_id, 'students.limit'), 0);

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
      'students.limit', v_students_used
    )
  );
end;
$$;

revoke all on function private.build_institute_entitlement_snapshot(uuid)
  from public, anon, authenticated;

create or replace function private.activate_owner_subscription_core(
  p_actor_id uuid,
  p_owner_auth_id uuid,
  p_plan_version_id uuid,
  p_payment_confirmed boolean,
  p_payment_reference text,
  p_agreed_price numeric default null,
  p_starts_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth_status text;
  v_version public.platform_plan_versions%rowtype;
  v_plan_status text;
  v_existing_effective uuid;
  v_prev_id uuid;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_code text;
  v_sub public.platform_subscriptions%rowtype;
begin
  if p_payment_confirmed is not true or nullif(btrim(coalesce(p_payment_reference, '')), '') is null then
    raise exception 'PAYMENT_CONFIRMATION_REQUIRED: Confirmed payment is required before subscription activation'
      using errcode = '42501';
  end if;

  select a.status into v_auth_status
  from public.institute_auth a
  where a.id = p_owner_auth_id
  for update;

  if not found then
    raise exception 'OWNER_ACCOUNT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_auth_status <> 'active' then
    raise exception 'OWNER_ACCOUNT_NOT_ACTIVE: Active owner authentication account is required'
      using errcode = '42501';
  end if;

  perform private.sync_owner_subscription_lifecycle(p_owner_auth_id);

  select s.id into v_existing_effective
  from public.platform_subscriptions s
  where s.owner_auth_id = p_owner_auth_id
    and s.status in ('active', 'scheduled')
    and s.ends_at > now()
  limit 1;

  if v_existing_effective is not null then
    raise exception 'ACTIVE_SUBSCRIPTION_EXISTS: Owner already has an active or scheduled subscription; renew instead'
      using errcode = '23505';
  end if;

  select v.* into v_version
  from public.platform_plan_versions v
  where v.id = p_plan_version_id;

  if not found then
    raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select p.status into v_plan_status
  from public.platform_plans p
  where p.id = v_version.plan_id;

  if v_plan_status <> 'active' or v_version.status <> 'published' or v_version.effective_from > now() then
    raise exception 'PLAN_VERSION_NOT_ELIGIBLE: Plan must be active and version must be published and effective'
      using errcode = '23514';
  end if;

  v_starts_at := coalesce(p_starts_at, now());
  v_ends_at := case
    when v_version.billing_interval = 'monthly' then v_starts_at + interval '1 month'
    else v_starts_at + interval '1 year'
  end;

  if v_ends_at <= now() then
    raise exception 'INVALID_SUBSCRIPTION_PERIOD: Subscription end time must be in the future'
      using errcode = '23514';
  end if;

  select s.id into v_prev_id
  from public.platform_subscriptions s
  where s.owner_auth_id = p_owner_auth_id
  order by s.ends_at desc, s.created_at desc
  limit 1;

  v_code := private.allocate_subscription_code();

  insert into public.platform_subscriptions (
    owner_auth_id,
    plan_version_id,
    previous_subscription_id,
    subscription_code,
    agreed_price,
    currency,
    billing_interval,
    starts_at,
    ends_at,
    trial_ends_at,
    grace_ends_at,
    auto_renew,
    status,
    created_by
  ) values (
    p_owner_auth_id,
    v_version.id,
    v_prev_id,
    v_code,
    coalesce(p_agreed_price, v_version.price),
    v_version.currency,
    v_version.billing_interval,
    v_starts_at,
    v_ends_at,
    null,
    null,
    false,
    case when v_starts_at > now() then 'scheduled' else 'active' end,
    p_actor_id
  )
  returning * into v_sub;

  return to_jsonb(v_sub);
end;
$$;

revoke all on function private.activate_owner_subscription_core(
  uuid, uuid, uuid, boolean, text, numeric, timestamptz
) from public, anon, authenticated;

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
    and s.status in ('active', 'scheduled')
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
    owner_auth_id,
    plan_version_id,
    previous_subscription_id,
    subscription_code,
    agreed_price,
    currency,
    billing_interval,
    starts_at,
    ends_at,
    trial_ends_at,
    grace_ends_at,
    auto_renew,
    status,
    created_by
  ) values (
    v_target.owner_auth_id,
    v_version.id,
    v_prev_id,
    v_code,
    coalesce(p_agreed_price, v_version.price),
    v_version.currency,
    v_version.billing_interval,
    v_starts_at,
    v_ends_at,
    null,
    null,
    false,
    v_status,
    p_actor_id
  )
  returning * into v_created;

  return to_jsonb(v_created);
end;
$$;

revoke all on function private.renew_owner_subscription_core(
  uuid, uuid, uuid, boolean, text, numeric
) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Authenticated Member/Admin RPCs (Strict JWT & Permission Checks)
-- ---------------------------------------------------------------------------
create or replace function public.get_institute_entitlement_snapshot(p_institute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true then
    raise exception 'INSTITUTE_ACCESS_DENIED' using errcode = '42501';
  end if;

  return private.build_institute_entitlement_snapshot(p_institute_id);
end;
$$;

revoke all on function public.get_institute_entitlement_snapshot(uuid) from public, anon, service_role;
grant execute on function public.get_institute_entitlement_snapshot(uuid) to authenticated;

create or replace function public.activate_owner_subscription(
  p_owner_auth_id uuid,
  p_plan_version_id uuid,
  p_payment_confirmed boolean,
  p_payment_reference text,
  p_agreed_price numeric default null,
  p_starts_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('subscriptions.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  return private.activate_owner_subscription_core(
    v_actor_id,
    p_owner_auth_id,
    p_plan_version_id,
    p_payment_confirmed,
    p_payment_reference,
    p_agreed_price,
    p_starts_at
  );
end;
$$;

revoke all on function public.activate_owner_subscription(
  uuid, uuid, boolean, text, numeric, timestamptz
) from public, anon;
grant execute on function public.activate_owner_subscription(
  uuid, uuid, boolean, text, numeric, timestamptz
) to authenticated;

create or replace function public.renew_owner_subscription(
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
  v_actor_id uuid;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('subscriptions.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  return private.renew_owner_subscription_core(
    v_actor_id,
    p_subscription_id,
    p_plan_version_id,
    p_payment_confirmed,
    p_payment_reference,
    p_agreed_price
  );
end;
$$;

revoke all on function public.renew_owner_subscription(
  uuid, uuid, boolean, text, numeric
) from public, anon;
grant execute on function public.renew_owner_subscription(
  uuid, uuid, boolean, text, numeric
) to authenticated;

create or replace function public.cancel_owner_subscription(
  p_subscription_id uuid,
  p_reason text,
  p_cancel_scheduled_renewals boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_updated public.platform_subscriptions%rowtype;
  v_clean_reason text;
  v_now timestamptz := now();
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('subscriptions.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  v_clean_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_clean_reason is null then
    raise exception 'CANCELLATION_REASON_REQUIRED' using errcode = '22023';
  end if;

  select s.* into v_sub
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform 1
  from public.institute_auth a
  where a.id = v_sub.owner_auth_id
  for update;

  perform private.sync_owner_subscription_lifecycle(v_sub.owner_auth_id);

  select s.* into v_sub
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if v_sub.status not in ('active', 'scheduled') then
    raise exception 'SUBSCRIPTION_NOT_CANCELLABLE: Only active or scheduled subscriptions can be cancelled'
      using errcode = '42501';
  end if;

  if v_sub.status = 'active' then
    if exists (
      select 1
      from public.platform_subscriptions s
      where s.owner_auth_id = v_sub.owner_auth_id
        and s.status = 'scheduled'
        and s.id <> v_sub.id
    ) then
      if p_cancel_scheduled_renewals is not true then
        raise exception 'SCHEDULED_RENEWAL_EXISTS: Cancel scheduled renewals explicitly or pass cancel_scheduled_renewals=true'
          using errcode = '23505';
      end if;

      update public.platform_subscriptions s
      set status = 'cancelled',
          cancelled_at = v_now,
          cancellation_reason = v_clean_reason
      where s.owner_auth_id = v_sub.owner_auth_id
        and s.status = 'scheduled'
        and s.id <> v_sub.id;
    end if;
  end if;

  update public.platform_subscriptions
  set status = 'cancelled',
      cancelled_at = v_now,
      cancellation_reason = v_clean_reason
  where id = p_subscription_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

revoke all on function public.cancel_owner_subscription(uuid, text, boolean) from public, anon;
grant execute on function public.cancel_owner_subscription(uuid, text, boolean) to authenticated;

create or replace function public.sync_platform_subscription_lifecycles(
  p_owner_auth_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_owner uuid;
  v_total_expired integer := 0;
  v_total_activated integer := 0;
  v_res jsonb;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('subscriptions.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_owner_auth_id is not null then
    perform 1 from public.institute_auth a where a.id = p_owner_auth_id for update;
    if not found then
      raise exception 'OWNER_ACCOUNT_NOT_FOUND' using errcode = 'P0002';
    end if;
    return private.sync_owner_subscription_lifecycle(p_owner_auth_id);
  end if;

  for v_owner in
    select distinct s.owner_auth_id
    from public.platform_subscriptions s
    where (s.status in ('active', 'trial', 'past_due') and s.ends_at <= now())
       or (s.status = 'scheduled' and s.starts_at <= now())
  loop
    perform 1 from public.institute_auth a where a.id = v_owner for update;
    v_res := private.sync_owner_subscription_lifecycle(v_owner);
    v_total_expired := v_total_expired + coalesce((v_res ->> 'expired_count')::integer, 0);
    v_total_activated := v_total_activated + coalesce((v_res ->> 'activated_count')::integer, 0);
  end loop;

  return jsonb_build_object(
    'expired_count', v_total_expired,
    'activated_count', v_total_activated
  );
end;
$$;

revoke all on function public.sync_platform_subscription_lifecycles(uuid) from public, anon;
grant execute on function public.sync_platform_subscription_lifecycles(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Service-Role-Only Trusted Server RPCs (Zero Client/Authenticated Access)
-- ---------------------------------------------------------------------------
create or replace function public.get_institute_entitlement_snapshot_internal(p_institute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return private.build_institute_entitlement_snapshot(p_institute_id);
end;
$$;

revoke all on function public.get_institute_entitlement_snapshot_internal(uuid)
  from public, anon, authenticated;
grant execute on function public.get_institute_entitlement_snapshot_internal(uuid)
  to service_role;

create or replace function public.service_activate_owner_subscription(
  p_owner_auth_id uuid,
  p_plan_version_id uuid,
  p_payment_confirmed boolean,
  p_payment_reference text,
  p_agreed_price numeric default null,
  p_starts_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return private.activate_owner_subscription_core(
    null,
    p_owner_auth_id,
    p_plan_version_id,
    p_payment_confirmed,
    p_payment_reference,
    p_agreed_price,
    p_starts_at
  );
end;
$$;

revoke all on function public.service_activate_owner_subscription(
  uuid, uuid, boolean, text, numeric, timestamptz
) from public, anon, authenticated;
grant execute on function public.service_activate_owner_subscription(
  uuid, uuid, boolean, text, numeric, timestamptz
) to service_role;

create or replace function public.service_renew_owner_subscription(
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
begin
  return private.renew_owner_subscription_core(
    null,
    p_subscription_id,
    p_plan_version_id,
    p_payment_confirmed,
    p_payment_reference,
    p_agreed_price
  );
end;
$$;

revoke all on function public.service_renew_owner_subscription(
  uuid, uuid, boolean, text, numeric
) from public, anon, authenticated;
grant execute on function public.service_renew_owner_subscription(
  uuid, uuid, boolean, text, numeric
) to service_role;
