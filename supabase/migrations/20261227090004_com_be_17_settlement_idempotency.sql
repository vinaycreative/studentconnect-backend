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
grant execute on function public.service_resolve_communication_usage_reservation(uuid,uuid,text,bigint,text,boolean) to service_role;;
