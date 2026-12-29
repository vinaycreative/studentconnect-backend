-- COM-BE-43A. Existing references already carry manual-request recipient and
-- accounting context; no durable context column or data backfill is necessary.
-- The prior boolean claim RPC could claim every due real delivery when false.
-- Keep its signature for compatibility, but make its only supported behavior
-- simulated-only. The scope-aware function below handles managed Resend rows.
create or replace function public.service_claim_due_deliveries(
  p_worker_id text, p_batch_size integer default 20,
  p_lease_seconds integer default 60, p_only_simulated boolean default true
) returns table (
  id uuid, institute_id uuid, request_id uuid, channel text, provider text,
  provider_config_id uuid, provider_ownership_model text, sender_identity_id uuid,
  template_id uuid, template_approval_id uuid, recipient_type text, student_id uuid,
  member_id uuid, guardian_slot integer, enquiry_id uuid, destination_snapshot text,
  destination_masked text, rendered_subject text, rendered_content jsonb,
  is_simulated boolean, attempt_count integer, max_attempts integer,
  fencing_token bigint, idempotency_key text
)
language plpgsql security definer set search_path = '' as $$
begin
  if p_only_simulated is distinct from true then
    raise exception using errcode = '42501', message = 'UNRESTRICTED_REAL_DELIVERY_CLAIM_DISABLED';
  end if;
  return query
  select d.id, d.institute_id, d.request_id, d.channel, d.provider,
    d.provider_config_id, d.provider_ownership_model, d.sender_identity_id,
    d.template_id, d.template_approval_id, d.recipient_type, d.student_id,
    d.member_id, d.guardian_slot, d.enquiry_id, d.destination_snapshot,
    d.destination_masked, d.rendered_subject, d.rendered_content, d.is_simulated,
    d.attempt_count, d.max_attempts, d.fencing_token, d.idempotency_key
  from public.service_claim_due_deliveries_scoped(p_worker_id, p_batch_size, p_lease_seconds, 'simulated', null) d;
end;
$$;

create or replace function public.service_claim_due_deliveries_scoped(
  p_worker_id text, p_batch_size integer, p_lease_seconds integer,
  p_claim_scope text, p_institute_id uuid default null
) returns table (
  id uuid, institute_id uuid, request_id uuid, request_recipient_id uuid,
  request_type text, request_status text, request_category text, channel text,
  provider text, provider_config_id uuid, provider_ownership_model text,
  sender_identity_id uuid, template_id uuid, template_approval_id uuid,
  recipient_type text, student_id uuid, member_id uuid, guardian_slot integer,
  enquiry_id uuid, destination_hash text, destination_snapshot text,
  destination_masked text, rendered_subject text, rendered_content jsonb,
  is_simulated boolean, usage_reservation_id uuid, reservation_status text,
  reserved_allowance_units bigint, reserved_credit_micro_paise bigint,
  price_id uuid, price_version integer, price_micro_paise bigint,
  estimated_amount_micro_paise bigint, currency text, billable_unit text,
  estimated_units bigint, attempt_count integer, max_attempts integer,
  fencing_token bigint, idempotency_key text
)
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_limit integer := least(greatest(coalesce(p_batch_size, 20), 1), 200);
  v_lease interval := make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 10), 600));
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'DELIVERY_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$'
    or p_claim_scope not in ('simulated', 'managed_resend_email') then
    raise exception using errcode = '22023', message = 'DELIVERY_WORKER_ARGUMENT_INVALID';
  end if;
  return query
  with eligible as (
    select d.id, r.request_type, r.status as request_status, r.category as request_category
    from public.institute_notification_deliveries d
    left join public.communication_requests r on r.institute_id = d.institute_id and r.id = d.request_id
    where d.status in ('queued', 'deferred', 'retry_scheduled')
      and d.next_attempt_at <= v_now
      and (p_institute_id is null or d.institute_id = p_institute_id)
      and (
        (p_claim_scope = 'simulated' and d.is_simulated = true
          and (d.provider_config_id is null or exists (
            select 1 from public.communication_provider_configs pc
            where pc.id = d.provider_config_id and pc.is_simulated = true
              and pc.channel = d.channel and pc.provider = d.provider
          ))
          and (d.sender_identity_id is null or exists (
            select 1 from public.communication_sender_identities si
            where si.id = d.sender_identity_id and si.is_simulated = true
              and si.channel = d.channel and si.provider_config_id = d.provider_config_id
          )))
        or (p_claim_scope = 'managed_resend_email'
          and d.is_simulated = false and d.channel = 'email'
          and d.provider = 'resend' and d.provider_ownership_model = 'managed'
          and d.request_id is not null and d.request_recipient_id is not null
          and d.provider_config_id is not null and d.sender_identity_id is not null
          and d.usage_reservation_id is not null
          and d.price_id is not null and d.price_version > 0 and d.price_micro_paise is not null
          and d.estimated_amount_micro_paise is not null and d.currency = 'INR'
          and d.billable_unit = 'email_recipient' and d.estimated_units = 1
          and d.pricing_resolved_at is not null and d.reservation_status = 'reserved'
          and r.request_type in ('individual', 'bulk') and r.status in ('published', 'processing')
          and r.scheduled_at is null and r.channels ? 'email'
          and exists (
            select 1 from public.communication_request_recipients rr
            where rr.institute_id = d.institute_id and rr.id = d.request_recipient_id
              and rr.request_id = d.request_id and rr.recipient_type = d.recipient_type
              and rr.student_id is not distinct from d.student_id
              and rr.member_id is not distinct from d.member_id
              and rr.guardian_slot is not distinct from d.guardian_slot
              and rr.destination_hash = d.destination_hash
              and rr.channel_summary -> 'email' ->> 'status' = 'eligible'
          )
          and exists (
            select 1 from public.communication_provider_configs pc
            where pc.id = d.provider_config_id and pc.ownership_model = 'managed'
              and pc.institute_id is null and pc.channel = 'email' and pc.provider = 'resend'
              and pc.status = 'active' and pc.verification_mode = 'remote'
              and pc.is_simulated = false and pc.credentials_configured = true
          )
          and exists (
            select 1 from public.communication_sender_identities si
            join public.communication_sender_assignments sa
              on sa.sender_identity_id = si.id and sa.institute_id = d.institute_id
            where si.id = d.sender_identity_id and si.ownership_model = 'managed'
              and si.institute_id is null and si.channel = 'email'
              and si.provider_config_id = d.provider_config_id
              and si.activation_status = 'active' and si.verification_status = 'verified'
              and si.verification_mode = 'remote' and si.is_simulated = false
          )
          and exists (
            select 1 from public.communication_usage_reservations ur
            join public.communication_prices cp on cp.id = ur.price_id
            where ur.id = d.usage_reservation_id and ur.institute_id = d.institute_id
              and ur.delivery_id = d.id and ur.request_id = d.request_id
              and ur.status = 'reserved' and ur.is_test = false
              and ur.channel = 'email' and ur.billable_unit = 'email_recipient'
              and ur.estimated_units = d.estimated_units and ur.estimated_units = 1
              and ur.price_id = d.price_id and ur.price_version = d.price_version
              and ur.price_micro_paise = d.price_micro_paise and ur.currency = d.currency
              and ur.reserved_allowance_units = d.reserved_allowance_units
              and ur.reserved_credit_micro_paise = d.reserved_credit_micro_paise
              and cp.channel = 'email' and cp.provider = 'resend'
              and cp.provider_ownership_model = 'managed' and cp.billable_unit = 'email_recipient'
              and cp.currency = d.currency and cp.version = d.price_version
              and cp.selling_price_micro_paise = d.price_micro_paise
              and d.estimated_amount_micro_paise::numeric = d.estimated_units::numeric * d.price_micro_paise::numeric
              and ur.reserved_allowance_units between 0 and ur.estimated_units
              and ur.reserved_credit_micro_paise::numeric =
                (ur.estimated_units - ur.reserved_allowance_units)::numeric * ur.price_micro_paise::numeric
              and ur.released_allowance_units = 0 and ur.released_credit_micro_paise = 0
          )
        )
      )
    order by d.next_attempt_at, d.created_at, d.id
    limit v_limit for update of d skip locked
  ), claimed as (
    update public.institute_notification_deliveries d
    set status = 'processing', locked_by = p_worker_id, locked_until = v_now + v_lease,
      fencing_token = d.fencing_token + 1
    from eligible e where d.id = e.id
    returning d.*
  )
  select d.id, d.institute_id, d.request_id, d.request_recipient_id,
    e.request_type, e.request_status, e.request_category, d.channel, d.provider,
    d.provider_config_id, d.provider_ownership_model, d.sender_identity_id,
    d.template_id, d.template_approval_id, d.recipient_type, d.student_id,
    d.member_id, d.guardian_slot, d.enquiry_id, d.destination_hash,
    d.destination_snapshot, d.destination_masked, d.rendered_subject, d.rendered_content,
    d.is_simulated, d.usage_reservation_id, d.reservation_status,
    d.reserved_allowance_units, d.reserved_credit_micro_paise, d.price_id, d.price_version,
    d.price_micro_paise, d.estimated_amount_micro_paise, d.currency, d.billable_unit,
    d.estimated_units::bigint, d.attempt_count, d.max_attempts, d.fencing_token, d.idempotency_key
  from claimed d join eligible e on e.id = d.id;
end;
$$;
revoke all on function public.service_claim_due_deliveries(text, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.service_claim_due_deliveries_scoped(text, integer, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.service_claim_due_deliveries(text, integer, integer, boolean) to service_role;
grant execute on function public.service_claim_due_deliveries_scoped(text, integer, integer, text, uuid) to service_role;

-- Reservation is locked before the delivery to match COM-BE-17's resolution
-- lock order. Validation and attempt creation commit as one transaction.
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
  v_request_channels jsonb;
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
  select r.status, r.request_type, r.scheduled_at, r.channels
    into v_request_status, v_request_type, v_request_scheduled_at, v_request_channels
    from public.communication_requests r
    where r.institute_id = v_institute_id and r.id = v_request_id for update;
  if not found or v_request_type not in ('individual', 'bulk')
    or v_request_status not in ('published', 'processing') or v_request_scheduled_at is not null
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

create or replace function public.service_recover_stale_deliveries_scoped(
  p_batch_size integer, p_institute_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_requeued integer := 0;
  v_uncertain integer := 0;
  v_rec record;
  v_has_started boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_institute_id is null then
    raise exception using errcode = '42501', message = 'DELIVERY_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  for v_rec in
    select d.id from public.institute_notification_deliveries d
    where d.institute_id = p_institute_id and d.status = 'processing'
      and d.locked_until is not null and d.locked_until <= v_now
    order by d.locked_until, d.id
    limit least(greatest(coalesce(p_batch_size, 50), 1), 200)
    for update skip locked
  loop
    select exists (
      select 1 from public.communication_delivery_attempts a
      where a.delivery_id = v_rec.id and a.status = 'started'
    ) into v_has_started;
    if v_has_started then
      update public.communication_delivery_attempts
      set status = 'uncertain', completed_at = v_now,
        error_code = 'WORKER_CRASH_UNKNOWN_OUTCOME',
        error_message = 'Worker lease expired after provider attempt started; manual reconciliation required',
        uncertain = true, retryable = false
      where delivery_id = v_rec.id and status = 'started';
      update public.institute_notification_deliveries
      set status = 'uncertain', locked_by = null, locked_until = null,
        last_error_code = 'WORKER_CRASH_UNKNOWN_OUTCOME',
        last_error_message = 'Worker lease expired after provider attempt started'
      where id = v_rec.id;
      v_uncertain := v_uncertain + 1;
    else
      update public.institute_notification_deliveries
      set status = 'queued', locked_by = null, locked_until = null, next_attempt_at = v_now
      where id = v_rec.id;
      v_requeued := v_requeued + 1;
    end if;
  end loop;
  return jsonb_build_object('requeued', v_requeued, 'marked_uncertain', v_uncertain);
end;
$$;
revoke all on function public.service_recover_stale_deliveries_scoped(integer, uuid) from public, anon, authenticated;
grant execute on function public.service_recover_stale_deliveries_scoped(integer, uuid) to service_role;

-- Integration-test-only scopes prevent test workers/recovery sweeps from touching
-- unrelated shared-outbox rows while preserving production RPC behavior.
create or replace function public.service_claim_shared_outbox_events_scoped(
  p_worker_id text, p_batch_size integer, p_lease_seconds integer,
  p_max_attempts integer, p_event_ids uuid[]
) returns setof public.shared_outbox_events
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$'
    or p_batch_size is null or p_batch_size not between 1 and 500
    or p_lease_seconds is null or p_lease_seconds not between 1 and 3600
    or p_max_attempts is null or p_max_attempts not between 1 and 100
    or p_event_ids is null or cardinality(p_event_ids) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'OUTBOX_WORKER_ARGUMENT_INVALID';
  end if;
  return query
  with candidates as (
    select event.id from public.shared_outbox_events event
    where event.id = any(p_event_ids) and event.status = 'pending'
      and event.available_at <= clock_timestamp() and event.attempt_count < p_max_attempts
    order by event.available_at, event.created_at, event.id
    for update of event skip locked limit p_batch_size
  ), claimed as (
    update public.shared_outbox_events event
    set status = 'processing', locked_by = p_worker_id,
      locked_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
      fencing_token = event.fencing_token + 1, attempt_count = event.attempt_count + 1
    from candidates where event.id = candidates.id and event.status = 'pending'
    returning event.*
  ) select claimed.* from claimed order by claimed.available_at, claimed.created_at, claimed.id;
end;
$$;

create or replace function public.service_recover_expired_shared_outbox_events_scoped(
  p_batch_size integer, p_max_attempts integer, p_event_ids uuid[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_requeued integer;
  v_failed integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_batch_size is null or p_batch_size not between 1 and 500
    or p_max_attempts is null or p_max_attempts not between 1 and 100
    or p_event_ids is null or cardinality(p_event_ids) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'OUTBOX_WORKER_ARGUMENT_INVALID';
  end if;
  with candidates as (
    select event.id from public.shared_outbox_events event
    where event.id = any(p_event_ids) and event.status = 'processing'
      and event.locked_until <= clock_timestamp()
    order by event.locked_until, event.created_at, event.id
    for update of event skip locked limit p_batch_size
  ), recovered as (
    update public.shared_outbox_events event
    set status = case when event.attempt_count >= p_max_attempts then 'failed' else 'pending' end,
      available_at = case when event.attempt_count >= p_max_attempts then event.available_at else clock_timestamp() end,
      locked_by = null, locked_until = null,
      last_error = case when event.attempt_count >= p_max_attempts then 'LEASE_EXPIRED_RETRY_EXHAUSTED' else 'LEASE_EXPIRED_REQUEUED' end
    from candidates where event.id = candidates.id and event.status = 'processing'
    returning event.status
  ) select count(*) filter (where status = 'pending')::integer,
      count(*) filter (where status = 'failed')::integer into v_requeued, v_failed
    from recovered;
  return jsonb_build_object('requeued_count', coalesce(v_requeued, 0), 'failed_count', coalesce(v_failed, 0));
end;
$$;
revoke all on function public.service_claim_shared_outbox_events_scoped(text, integer, integer, integer, uuid[]) from public, anon, authenticated;
revoke all on function public.service_recover_expired_shared_outbox_events_scoped(integer, integer, uuid[]) from public, anon, authenticated;
grant execute on function public.service_claim_shared_outbox_events_scoped(text, integer, integer, integer, uuid[]) to service_role;
grant execute on function public.service_recover_expired_shared_outbox_events_scoped(integer, integer, uuid[]) to service_role;
