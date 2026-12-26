create or replace function public.service_communication_usage_period_bounds(p_timezone text, p_at timestamptz)
returns table(period_start timestamptz, period_end timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_local_start timestamp;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'COMMUNICATION_ACCOUNTING_TIMEZONE_INVALID' using errcode = '22023';
  end if;
  v_local_start := date_trunc('month', p_at at time zone p_timezone);
  return query select v_local_start at time zone p_timezone, (v_local_start + interval '1 month') at time zone p_timezone;
end;
$$;
revoke all on function public.service_communication_usage_period_bounds(text,timestamptz) from public, anon, authenticated;
grant execute on function public.service_communication_usage_period_bounds(text,timestamptz) to service_role;

create or replace function public.service_resolve_communication_usage_period(
  p_institute_id uuid,
  p_channel text,
  p_at timestamptz,
  p_included_allowance_limit bigint,
  p_subscription_id uuid,
  p_plan_version_id uuid,
  p_is_test boolean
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
  if p_channel not in ('email', 'sms', 'whatsapp') or (p_included_allowance_limit is not null and p_included_allowance_limit < 0) then
    raise exception 'COMMUNICATION_USAGE_PERIOD_INVALID' using errcode = '22023';
  end if;
  select i.timezone, i.status into v_timezone, v_status from public.institutes i where i.id = p_institute_id;
  if not found then raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'INSTITUTE_UNAVAILABLE' using errcode = '42501'; end if;
  select b.period_start, b.period_end into v_start, v_end
    from public.service_communication_usage_period_bounds(v_timezone, coalesce(p_at, clock_timestamp())) b;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'communication-usage:' || p_institute_id::text || ':' || p_channel || ':' || p_is_test::text, 0));
  select * into v_period from public.communication_usage_periods up
   where up.institute_id = p_institute_id and up.channel = p_channel and up.is_test = p_is_test
     and up.period_start < v_end and up.period_end > v_start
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
    institute_id, channel, period_start, period_end, timezone_snapshot,
    subscription_id, plan_version_id, included_allowance_limit, is_test
  ) values (
    p_institute_id, p_channel, v_start, v_end, v_timezone,
    p_subscription_id, p_plan_version_id, p_included_allowance_limit, p_is_test
  ) returning * into v_period;
  return v_period;
end;
$$;
revoke all on function public.service_resolve_communication_usage_period(uuid,text,timestamptz,bigint,uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.service_resolve_communication_usage_period(uuid,text,timestamptz,bigint,uuid,uuid,boolean) to service_role;

create or replace function public.service_record_communication_credit_funding(
  p_institute_id uuid,
  p_actor_platform_auth_id uuid,
  p_funding_type text,
  p_amount_micro_paise bigint,
  p_reason text,
  p_evidence_reference text,
  p_idempotency_key text
) returns public.communication_credit_ledger
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.communication_credit_ledger%rowtype;
  v_test boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_funding_type not in ('verified_purchase', 'test_fixture') or p_amount_micro_paise is null
     or p_amount_micro_paise <= 0 or p_amount_micro_paise > 9007199254740991
     or nullif(btrim(p_reason), '') is null or length(btrim(p_reason)) > 500
     or nullif(btrim(p_evidence_reference), '') is null or length(btrim(p_evidence_reference)) > 500
     or p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$' then
    raise exception 'COMMUNICATION_CREDIT_FUNDING_INVALID' using errcode = '22023';
  end if;
  if not exists (select 1 from public.platform_auth where id = p_actor_platform_auth_id and status = 'active') then
    raise exception 'COMMUNICATION_CREDIT_ACTOR_INVALID' using errcode = '42501';
  end if;
  if not exists (select 1 from public.institutes where id = p_institute_id) then
    raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_test := p_funding_type = 'test_fixture';
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('communication-credit:' || p_institute_id::text || ':' || v_test::text, 0));
  select * into v_entry from public.communication_credit_ledger
   where institute_id = p_institute_id and is_test = v_test and idempotency_key = p_idempotency_key;
  if found then
    if v_entry.transaction_type <> (case when v_test then 'test_funding' else 'verified_funding' end)
       or v_entry.amount_micro_paise <> p_amount_micro_paise or v_entry.evidence_reference <> p_evidence_reference then
      raise exception 'COMMUNICATION_CREDIT_IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    return v_entry;
  end if;
  insert into public.communication_credit_ledger (
    institute_id, transaction_type, amount_micro_paise, available_balance_delta_micro_paise,
    reserved_balance_delta_micro_paise, idempotency_key, reason, actor_platform_auth_id,
    evidence_reference, is_test
  ) values (
    p_institute_id, case when v_test then 'test_funding' else 'verified_funding' end,
    p_amount_micro_paise, p_amount_micro_paise, 0, p_idempotency_key,
    btrim(p_reason), p_actor_platform_auth_id, btrim(p_evidence_reference), v_test
  ) returning * into v_entry;
  return v_entry;
end;
$$;
revoke all on function public.service_record_communication_credit_funding(uuid,uuid,text,bigint,text,text,text) from public, anon, authenticated;
grant execute on function public.service_record_communication_credit_funding(uuid,uuid,text,bigint,text,text,text) to service_role;

create or replace function public.service_reserve_communication_usage_batch(
  p_institute_id uuid,
  p_is_test boolean,
  p_prepaid_credits_eligible boolean,
  p_items jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_delivery public.institute_notification_deliveries%rowtype;
  v_price public.communication_prices%rowtype;
  v_period public.communication_usage_periods%rowtype;
  v_reservation public.communication_usage_reservations%rowtype;
  v_result jsonb := '[]'::jsonb;
  v_seen uuid[] := array[]::uuid[];
  v_units bigint;
  v_delivery_id uuid;
  v_allowance_units bigint;
  v_paid_units bigint;
  v_gross numeric;
  v_credit bigint;
  v_available numeric;
  v_now timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 500 then
    raise exception 'COMMUNICATION_RESERVATION_BATCH_INVALID' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('communication-credit:' || p_institute_id::text || ':' || p_is_test::text, 0));
  perform up.id from public.communication_usage_periods up
   where up.institute_id = p_institute_id and up.is_test = p_is_test
     and up.id in (select (x->>'usage_period_id')::uuid from jsonb_array_elements(p_items) x)
   order by up.id for update;
  select coalesce(sum(l.available_balance_delta_micro_paise), 0) into v_available
    from public.communication_credit_ledger l where l.institute_id = p_institute_id and l.is_test = p_is_test;

  for v_item in select x from jsonb_array_elements(p_items) x order by (x->>'delivery_id')::uuid loop
    if not (v_item ? 'delivery_id' and v_item ? 'usage_period_id' and v_item ? 'price_id' and v_item ? 'billable_unit' and v_item ? 'estimated_units') then
      raise exception 'COMMUNICATION_RESERVATION_ITEM_INVALID' using errcode = '22023';
    end if;
    v_delivery_id := (v_item->>'delivery_id')::uuid;
    if v_delivery_id = any(v_seen) then raise exception 'COMMUNICATION_RESERVATION_DUPLICATE_DELIVERY' using errcode = '22023'; end if;
    v_seen := array_append(v_seen, v_delivery_id);
    select * into v_reservation from public.communication_usage_reservations r
     where r.institute_id = p_institute_id and r.delivery_id = v_delivery_id;
    if found then
      if v_reservation.is_test <> p_is_test then raise exception 'COMMUNICATION_RESERVATION_SCOPE_CONFLICT' using errcode = 'P0001'; end if;
      v_result := v_result || jsonb_build_array(jsonb_build_object('reservation_id', v_reservation.id, 'delivery_id', v_delivery_id, 'already_reserved', true));
      continue;
    end if;
    select * into v_delivery from public.institute_notification_deliveries d
     where d.institute_id = p_institute_id and d.id = v_delivery_id for update;
    if not found then raise exception 'COMMUNICATION_DELIVERY_NOT_FOUND' using errcode = 'P0002'; end if;
    if v_delivery.provider_ownership_model <> 'managed' or v_delivery.channel = 'in_app'
       or v_delivery.is_simulated <> p_is_test or v_delivery.status not in ('queued', 'deferred', 'retry_scheduled') then
      raise exception 'COMMUNICATION_DELIVERY_NOT_RESERVABLE' using errcode = '23514';
    end if;
    select * into v_price from public.communication_prices p
     where p.id = (v_item->>'price_id')::uuid and p.channel = v_delivery.channel
       and p.provider = v_delivery.provider and p.provider_ownership_model = 'managed'
       and p.billable_unit = v_item->>'billable_unit' and p.currency = 'INR'
       and p.status in ('active', 'scheduled') and p.effective_from <= v_now
       and (p.effective_to is null or p.effective_to > v_now);
    if not found or v_price.selling_price_micro_paise is null then
      raise exception 'COMMUNICATION_PRICE_NOT_EFFECTIVE' using errcode = '23514';
    end if;
    select * into v_period from public.communication_usage_periods up
     where up.id = (v_item->>'usage_period_id')::uuid and up.institute_id = p_institute_id
       and up.channel = v_delivery.channel and up.is_test = p_is_test for update;
    if not found then raise exception 'COMMUNICATION_USAGE_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    v_units := (v_item->>'estimated_units')::bigint;
    if v_units < 0 or v_units > 9007199254740991 then raise exception 'COMMUNICATION_ESTIMATE_INVALID' using errcode = '22023'; end if;
    if v_period.included_allowance_limit is null then
      v_allowance_units := v_units;
    else
      v_allowance_units := least(v_units, greatest(v_period.included_allowance_limit - v_period.reserved_units - v_period.consumed_units, 0));
    end if;
    v_paid_units := v_units - v_allowance_units;
    v_gross := v_units::numeric * v_price.selling_price_micro_paise::numeric;
    if v_gross > 9007199254740991 then raise exception 'COMMUNICATION_AMOUNT_RANGE_EXCEEDED' using errcode = '22003'; end if;
    v_gross := v_paid_units::numeric * v_price.selling_price_micro_paise::numeric;
    if v_gross > 9007199254740991 then raise exception 'COMMUNICATION_AMOUNT_RANGE_EXCEEDED' using errcode = '22003'; end if;
    v_credit := v_gross::bigint;
    if v_paid_units > 0 and not p_prepaid_credits_eligible then
      raise exception 'COMMUNICATION_PREPAID_CREDITS_NOT_ENTITLED' using errcode = '42501';
    end if;
    if v_available < v_credit then raise exception 'COMMUNICATION_CREDITS_INSUFFICIENT' using errcode = 'P0001'; end if;
    insert into public.communication_usage_reservations (
      institute_id, request_id, delivery_id, usage_period_id, price_id, price_version, channel, billable_unit,
      price_micro_paise, estimated_units, reserved_allowance_units, reserved_credit_micro_paise,
      status, is_test, idempotency_key, pricing_resolved_at
    ) values (
      p_institute_id, v_delivery.request_id, v_delivery.id, v_period.id, v_price.id, v_price.version, v_delivery.channel,
      v_price.billable_unit, v_price.selling_price_micro_paise, v_units, v_allowance_units, v_credit,
      'reserved', p_is_test, 'delivery:' || v_delivery.id::text, v_now
    ) returning * into v_reservation;
    update public.communication_usage_periods set reserved_units = reserved_units + v_allowance_units
     where id = v_period.id and institute_id = p_institute_id;
    if v_credit > 0 then
      insert into public.communication_credit_ledger (
        institute_id, transaction_type, amount_micro_paise, available_balance_delta_micro_paise,
        reserved_balance_delta_micro_paise, reservation_id, delivery_id, request_id, idempotency_key,
        reason, evidence_reference, is_test
      ) values (
        p_institute_id, 'reservation', v_credit, -v_credit, v_credit, v_reservation.id,
        v_delivery.id, v_delivery.request_id, 'reserve:' || v_reservation.id::text,
        'Prepaid funds reserved for managed communication delivery', 'reservation:' || v_reservation.id::text, p_is_test
      );
      v_available := v_available - v_credit;
    end if;
    update public.institute_notification_deliveries set
      usage_reservation_id = v_reservation.id,
      price_id = v_price.id,
      price_version = v_price.version,
      estimated_units = v_units,
      price_micro_paise = v_price.selling_price_micro_paise,
      estimated_amount_micro_paise = (v_units::numeric * v_price.selling_price_micro_paise::numeric)::bigint,
      currency = v_price.currency,
      billable_unit = v_price.billable_unit,
      provider_ownership_model = 'managed',
      pricing_resolved_at = v_now,
      reserved_allowance_units = v_allowance_units,
      reserved_credit_micro_paise = v_credit,
      released_allowance_units = 0,
      released_credit_micro_paise = 0,
      reservation_status = 'reserved',
      reserved_at = v_now
    where institute_id = p_institute_id and id = v_delivery.id;
    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'reservation_id', v_reservation.id, 'delivery_id', v_delivery.id, 'already_reserved', false,
      'reserved_allowance_units', v_allowance_units, 'reserved_credit_micro_paise', v_credit
    ));
  end loop;
  return v_result;
end;
$$;
revoke all on function public.service_reserve_communication_usage_batch(uuid,boolean,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.service_reserve_communication_usage_batch(uuid,boolean,boolean,jsonb) to service_role;

create or replace function public.service_resolve_communication_usage_reservation(
  p_institute_id uuid,
  p_reservation_id uuid,
  p_outcome text,
  p_actual_units bigint,
  p_evidence_reference text,
  p_is_test boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_reservation public.communication_usage_reservations%rowtype;
  v_period public.communication_usage_periods%rowtype;
  v_delivery public.institute_notification_deliveries%rowtype;
  v_settled_allowance bigint;
  v_settled_credit bigint;
  v_refund bigint;
  v_target text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_outcome not in ('billable', 'non_billable', 'uncertain')
     or nullif(btrim(p_evidence_reference), '') is null or length(btrim(p_evidence_reference)) > 500 then
    raise exception 'COMMUNICATION_SETTLEMENT_INVALID' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('communication-credit:' || p_institute_id::text || ':' || p_is_test::text, 0));
  select * into v_reservation from public.communication_usage_reservations r
   where r.institute_id = p_institute_id and r.id = p_reservation_id for update;
  if not found then raise exception 'COMMUNICATION_RESERVATION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_reservation.is_test <> p_is_test then raise exception 'COMMUNICATION_RESERVATION_SCOPE_CONFLICT' using errcode = 'P0001'; end if;
  if v_reservation.status in ('settled', 'released') then
    v_target := case when p_outcome = 'billable' then 'settled' when p_outcome = 'non_billable' then 'released' else 'uncertain' end;
    if v_reservation.status = v_target
       and (p_outcome <> 'billable' or v_reservation.settled_units = p_actual_units) then
      return jsonb_build_object('reservation_id', v_reservation.id, 'status', v_reservation.status, 'already_resolved', true);
    end if;
    raise exception 'COMMUNICATION_RESERVATION_ALREADY_RESOLVED' using errcode = 'P0001';
  end if;
  select * into v_delivery from public.institute_notification_deliveries d
   where d.institute_id = p_institute_id and d.id = v_reservation.delivery_id for update;
  select * into v_period from public.communication_usage_periods up
   where up.institute_id = p_institute_id and up.id = v_reservation.usage_period_id for update;
  if p_outcome = 'uncertain' then
    update public.communication_usage_reservations set status = 'uncertain', outcome_evidence_reference = btrim(p_evidence_reference)
     where id = v_reservation.id;
    update public.institute_notification_deliveries set reservation_status = 'uncertain'
     where institute_id = p_institute_id and id = v_reservation.delivery_id;
    return jsonb_build_object('reservation_id', v_reservation.id, 'status', 'uncertain', 'already_resolved', false);
  end if;
  if p_outcome = 'billable' then
    if p_actual_units is null or p_actual_units < 0 or p_actual_units > v_reservation.estimated_units then
      raise exception 'COMMUNICATION_SETTLEMENT_EXCEEDS_RESERVATION' using errcode = '23514';
    end if;
    v_settled_allowance := least(p_actual_units, v_reservation.reserved_allowance_units);
    v_settled_credit := ((p_actual_units - v_settled_allowance)::numeric * v_reservation.price_micro_paise::numeric)::bigint;
    if v_settled_credit > v_reservation.reserved_credit_micro_paise then
      raise exception 'COMMUNICATION_SETTLEMENT_EXCEEDS_RESERVED_CREDIT' using errcode = '23514';
    end if;
    v_refund := v_reservation.reserved_credit_micro_paise - v_settled_credit;
    update public.communication_usage_periods set
      reserved_units = reserved_units - v_reservation.reserved_allowance_units,
      consumed_units = consumed_units + v_settled_allowance
     where id = v_period.id and institute_id = p_institute_id;
    if v_reservation.reserved_credit_micro_paise > 0 then
      insert into public.communication_credit_ledger (
        institute_id, transaction_type, amount_micro_paise, available_balance_delta_micro_paise,
        reserved_balance_delta_micro_paise, reservation_id, delivery_id, request_id, idempotency_key,
        reason, evidence_reference, is_test
      ) values (
        p_institute_id, 'settlement', v_settled_credit, v_refund, -v_reservation.reserved_credit_micro_paise,
        v_reservation.id, v_reservation.delivery_id, v_reservation.request_id, 'settle:' || v_reservation.id::text,
        'Provider evidence settled reserved communication usage', btrim(p_evidence_reference), p_is_test
      );
    end if;
    update public.communication_usage_reservations set
      status = 'settled', settled_units = p_actual_units, settled_allowance_units = v_settled_allowance,
      settled_credit_micro_paise = v_settled_credit,
      released_allowance_units = v_reservation.reserved_allowance_units - v_settled_allowance,
      released_credit_micro_paise = v_refund, settled_at = clock_timestamp(), outcome_evidence_reference = btrim(p_evidence_reference)
     where id = v_reservation.id;
    update public.institute_notification_deliveries set
      settled_units = p_actual_units, settled_amount_micro_paise = v_settled_credit,
      released_allowance_units = v_reservation.reserved_allowance_units - v_settled_allowance,
      released_credit_micro_paise = v_refund, reservation_status = 'settled', settled_at = clock_timestamp()
     where institute_id = p_institute_id and id = v_reservation.delivery_id;
    return jsonb_build_object('reservation_id', v_reservation.id, 'status', 'settled', 'settled_units', p_actual_units,
      'settled_allowance_units', v_settled_allowance, 'settled_credit_micro_paise', v_settled_credit, 'already_resolved', false);
  end if;
  update public.communication_usage_periods set reserved_units = reserved_units - v_reservation.reserved_allowance_units
   where id = v_period.id and institute_id = p_institute_id;
  if v_reservation.reserved_credit_micro_paise > 0 then
    insert into public.communication_credit_ledger (
      institute_id, transaction_type, amount_micro_paise, available_balance_delta_micro_paise,
      reserved_balance_delta_micro_paise, reservation_id, delivery_id, request_id, idempotency_key,
      reason, evidence_reference, is_test
    ) values (
      p_institute_id, 'release', 0, v_reservation.reserved_credit_micro_paise, -v_reservation.reserved_credit_micro_paise,
      v_reservation.id, v_reservation.delivery_id, v_reservation.request_id, 'release:' || v_reservation.id::text,
      'Confirmed non-billable communication usage released', btrim(p_evidence_reference), p_is_test
    );
  end if;
  update public.communication_usage_reservations set
    status = 'released', released_allowance_units = v_reservation.reserved_allowance_units,
    released_credit_micro_paise = v_reservation.reserved_credit_micro_paise, released_at = clock_timestamp(),
    outcome_evidence_reference = btrim(p_evidence_reference)
   where id = v_reservation.id;
  update public.institute_notification_deliveries set
    released_allowance_units = v_reservation.reserved_allowance_units,
    released_credit_micro_paise = v_reservation.reserved_credit_micro_paise, reservation_status = 'released', released_at = clock_timestamp()
   where institute_id = p_institute_id and id = v_reservation.delivery_id;
  return jsonb_build_object('reservation_id', v_reservation.id, 'status', 'released', 'already_resolved', false);
end;
$$;
revoke all on function public.service_resolve_communication_usage_reservation(uuid,uuid,text,bigint,text,boolean) from public, anon, authenticated;
grant execute on function public.service_resolve_communication_usage_reservation(uuid,uuid,text,bigint,text,boolean) to service_role;

create or replace function public.service_get_communication_accounting_reconciliation(p_institute_id uuid, p_is_test boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_available numeric;
  v_reserved numeric;
  v_outstanding numeric;
  v_period_mismatches bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  select coalesce(sum(l.available_balance_delta_micro_paise), 0), coalesce(sum(l.reserved_balance_delta_micro_paise), 0)
    into v_available, v_reserved from public.communication_credit_ledger l
   where l.institute_id = p_institute_id and l.is_test = p_is_test;
  select coalesce(sum(r.reserved_credit_micro_paise), 0) into v_outstanding
    from public.communication_usage_reservations r
   where r.institute_id = p_institute_id and r.is_test = p_is_test and r.status in ('reserved', 'uncertain');
  select count(*) into v_period_mismatches from public.communication_usage_periods p
   where p.institute_id = p_institute_id and p.is_test = p_is_test and (
     p.reserved_units <> coalesce((select sum(r.reserved_allowance_units) from public.communication_usage_reservations r
       where r.institute_id = p.institute_id and r.usage_period_id = p.id and r.is_test = p_is_test and r.status in ('reserved', 'uncertain')), 0)
     or p.consumed_units <> coalesce((select sum(r.settled_allowance_units) from public.communication_usage_reservations r
       where r.institute_id = p.institute_id and r.usage_period_id = p.id and r.is_test = p_is_test and r.status = 'settled'), 0)
   );
  return jsonb_build_object(
    'available_balance_micro_paise', v_available::text,
    'reserved_balance_micro_paise', v_reserved::text,
    'outstanding_reservation_micro_paise', v_outstanding::text,
    'ledger_reserved_matches_reservations', v_reserved = v_outstanding,
    'usage_period_mismatches', v_period_mismatches,
    'consistent', v_available >= 0 and v_reserved >= 0 and v_reserved = v_outstanding and v_period_mismatches = 0,
    'checked_at', clock_timestamp()
  );
end;
$$;
revoke all on function public.service_get_communication_accounting_reconciliation(uuid,boolean) from public, anon, authenticated;
grant execute on function public.service_get_communication_accounting_reconciliation(uuid,boolean) to service_role;
