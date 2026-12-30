-- COM-BE-46 follow-up: preserve COM-BE-45A automatic fee reminder eligibility while allowing executed scheduled manual requests.
create or replace function public.service_start_managed_resend_delivery_attempt(
  p_delivery_id uuid, p_worker_id text, p_fencing_token bigint, p_correlation_id text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_institute_id uuid;
  v_request_id uuid;
  v_request_status text;
  v_request_type text;
  v_request_scheduled_at timestamptz;
  v_request_executed_at timestamptz;
  v_request_channels jsonb;
  v_request_audience_criteria jsonb;
  v_request_idempotency_key text;
  v_reservation_id uuid;
  v_reservation public.communication_usage_reservations%rowtype;
  v_delivery public.institute_notification_deliveries%rowtype;
  v_attempt_id uuid;
  v_attempt_num integer;
  v_now timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'DELIVERY_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  select d.institute_id, d.request_id, d.usage_reservation_id
    into v_institute_id, v_request_id, v_reservation_id
    from public.institute_notification_deliveries d where d.id = p_delivery_id;
  if not found or v_request_id is null or v_reservation_id is null then
    return jsonb_build_object('started', false, 'reason', 'ACCOUNTING_RESERVATION_INVALID');
  end if;
  select r.status, r.request_type, r.scheduled_at, r.executed_at, r.channels, r.audience_criteria, r.idempotency_key
    into v_request_status, v_request_type, v_request_scheduled_at, v_request_executed_at, v_request_channels,
      v_request_audience_criteria, v_request_idempotency_key
    from public.communication_requests r
    where r.institute_id = v_institute_id and r.id = v_request_id for update;
  if not found
    or (v_request_type not in ('individual', 'bulk') and not (v_request_type = 'automated'
      and private.is_safe_automatic_fee_reminder_request(v_institute_id, v_request_id,
        v_request_idempotency_key, v_request_audience_criteria)))
    or v_request_status not in ('published', 'processing', 'partially_completed', 'completed', 'queued')
    or (v_request_status = 'queued' and v_request_executed_at is null)
    or (v_request_scheduled_at is not null and v_request_executed_at is null)
    or not (v_request_channels ? 'email') then
    return jsonb_build_object('started', false, 'reason', 'REQUEST_NOT_ELIGIBLE');
  end if;
  select * into v_reservation from public.communication_usage_reservations r
    where r.institute_id = v_institute_id and r.id = v_reservation_id for update;
  if not found then return jsonb_build_object('started', false, 'reason', 'ACCOUNTING_RESERVATION_INVALID'); end if;
  select * into v_delivery from public.institute_notification_deliveries d where d.id = p_delivery_id for update;
  if not found or v_delivery.status <> 'processing' or v_delivery.locked_by is distinct from p_worker_id
    or v_delivery.fencing_token <> p_fencing_token or v_delivery.locked_until is null
    or v_delivery.locked_until <= v_now then
    return jsonb_build_object('started', false, 'reason', 'STALE_DELIVERY_LEASE');
  end if;
  if v_delivery.usage_reservation_id is distinct from v_reservation.id
    or v_reservation.institute_id <> v_delivery.institute_id
    or v_reservation.delivery_id <> v_delivery.id
    or v_reservation.request_id is distinct from v_delivery.request_id
    or v_reservation.status <> 'reserved' or v_reservation.is_test
    or v_delivery.channel <> 'email' or v_delivery.provider <> 'resend'
    or v_delivery.provider_ownership_model <> 'managed' or v_delivery.is_simulated
    or v_delivery.reservation_status <> 'reserved'
    or v_delivery.price_id is null or v_delivery.price_version is null
    or v_delivery.price_micro_paise is null or v_delivery.estimated_amount_micro_paise is null
    or v_delivery.currency <> 'INR' or v_delivery.billable_unit <> 'email_recipient'
    or v_delivery.estimated_units <> 1 or v_delivery.pricing_resolved_at is null
    or v_reservation.channel <> 'email' or v_reservation.billable_unit <> 'email_recipient'
    or v_reservation.price_id <> v_delivery.price_id or v_reservation.price_version <> v_delivery.price_version
    or v_reservation.price_micro_paise <> v_delivery.price_micro_paise
    or v_reservation.currency <> v_delivery.currency or v_reservation.estimated_units <> v_delivery.estimated_units
    or v_reservation.reserved_allowance_units <> v_delivery.reserved_allowance_units
    or v_reservation.reserved_credit_micro_paise <> v_delivery.reserved_credit_micro_paise
    or v_reservation.reserved_allowance_units < 0
    or v_reservation.reserved_allowance_units > v_reservation.estimated_units
    or v_reservation.reserved_credit_micro_paise::numeric <>
      (v_reservation.estimated_units - v_reservation.reserved_allowance_units)::numeric * v_reservation.price_micro_paise::numeric
    or v_reservation.released_allowance_units <> 0 or v_reservation.released_credit_micro_paise <> 0
    or v_delivery.estimated_amount_micro_paise::numeric <>
      v_delivery.estimated_units::numeric * v_delivery.price_micro_paise::numeric then
    return jsonb_build_object('started', false, 'reason', 'ACCOUNTING_RESERVATION_INVALID');
  end if;
  if not exists (
    select 1 from public.communication_provider_configs pc
    where pc.id = v_delivery.provider_config_id and pc.ownership_model = 'managed'
      and pc.institute_id is null and pc.channel = 'email' and pc.provider = 'resend'
      and pc.status = 'active' and pc.verification_mode = 'remote'
      and pc.is_simulated = false and pc.credentials_configured = true
  ) or not exists (
    select 1 from public.communication_sender_identities si
    join public.communication_sender_assignments sa
      on sa.sender_identity_id = si.id and sa.institute_id = v_delivery.institute_id
    where si.id = v_delivery.sender_identity_id and si.ownership_model = 'managed'
      and si.institute_id is null and si.channel = 'email'
      and si.provider_config_id = v_delivery.provider_config_id
      and si.activation_status = 'active' and si.verification_status = 'verified'
      and si.verification_mode = 'remote' and si.is_simulated = false
  ) then return jsonb_build_object('started', false, 'reason', 'PROVIDER_OR_SENDER_UNAVAILABLE'); end if;
  v_attempt_num := v_delivery.attempt_count + 1;
  update public.institute_notification_deliveries set attempt_count = v_attempt_num where id = v_delivery.id;
  insert into public.communication_delivery_attempts (
    institute_id, delivery_id, attempt_number, provider_config_id, provider,
    worker_id, fencing_token, status, request_correlation_id, is_simulated
  ) values (v_delivery.institute_id, v_delivery.id, v_attempt_num, v_delivery.provider_config_id,
    v_delivery.provider, p_worker_id, p_fencing_token, 'started', p_correlation_id, false)
  returning id into v_attempt_id;
  return jsonb_build_object('started', true, 'attempt_id', v_attempt_id, 'attempt_number', v_attempt_num);
end;
$$;

revoke all on function public.service_start_managed_resend_delivery_attempt(uuid, text, bigint, text) from public, anon, authenticated;
grant execute on function public.service_start_managed_resend_delivery_attempt(uuid, text, bigint, text) to service_role;
