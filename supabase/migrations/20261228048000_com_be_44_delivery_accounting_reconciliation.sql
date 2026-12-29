-- COM-BE-44: reconcile managed Resend acceptance and safe pre-acceptance release
-- through COM-BE-17's existing resolver. The worker acceptance outbox entry is
-- committed with attempt completion, so accounting retries never repeat sends.

create or replace function public.service_correlate_resend_event_by_delivery_tag(p_event_id uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.communication_provider_events%rowtype;
  v_delivery public.institute_notification_deliveries%rowtype;
  v_delivery_id uuid;
  v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'PROVIDER_EVENT_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  select * into v_event from public.communication_provider_events where id = p_event_id;
  if not found or v_event.provider <> 'resend' or v_event.channel <> 'email'
    or v_event.processing_status in ('processed', 'ignored') then return 'not_applicable'; end if;
  begin
    v_delivery_id := (v_event.safe_payload ->> 'studentconnect_delivery_id')::uuid;
  exception when invalid_text_representation then
    return 'not_applicable';
  end;
  if v_delivery_id is null or v_event.provider_message_id is null or v_event.recipient_hash is null then
    return 'not_applicable';
  end if;
  select count(*)::integer into v_count
    from public.institute_notification_deliveries d
   where d.id = v_delivery_id and d.provider_config_id = v_event.provider_config_id
     and d.provider = 'resend' and d.channel = 'email'
     and encode(extensions.digest(convert_to(lower(btrim(d.destination_snapshot)), 'UTF8'), 'sha256'), 'hex') = v_event.recipient_hash;
  if v_count <> 1 then return 'not_applicable'; end if;
  select * into v_delivery from public.institute_notification_deliveries
   where id = v_delivery_id and provider_config_id = v_event.provider_config_id for update;
  if v_delivery.provider_message_id is not null and v_delivery.provider_message_id <> v_event.provider_message_id then
    return 'conflict';
  end if;
  update public.institute_notification_deliveries
     set provider_message_id = v_event.provider_message_id
   where institute_id = v_delivery.institute_id and id = v_delivery.id;
  return 'correlated';
end;
$$;
revoke all on function public.service_correlate_resend_event_by_delivery_tag(uuid) from public, anon, authenticated;
grant execute on function public.service_correlate_resend_event_by_delivery_tag(uuid) to service_role;

-- Stale-lease recovery also changes a started attempt to uncertain. A trigger
-- makes that transition durable for accounting reconciliation in both scoped
-- and legacy recovery RPCs without altering their established recovery logic.
create or replace function private.enqueue_managed_resend_uncertain_accounting()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_delivery public.institute_notification_deliveries%rowtype;
begin
  if old.status = 'started' and new.status = 'uncertain' and new.provider = 'resend' and not new.is_simulated then
    select * into v_delivery from public.institute_notification_deliveries
     where institute_id = new.institute_id and id = new.delivery_id;
    if found and v_delivery.channel = 'email' and v_delivery.provider = 'resend'
      and v_delivery.provider_ownership_model = 'managed' and not v_delivery.is_simulated
      and v_delivery.usage_reservation_id is not null then
      perform * from private.enqueue_shared_outbox_event(v_delivery.institute_id,
        'communication.delivery_accounting_reconcile', 'delivery_attempt', new.id,
        1, '{}'::jsonb, 'delivery-accounting:attempt:' || new.id::text, clock_timestamp());
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.enqueue_managed_resend_uncertain_accounting() from public, anon, authenticated;
drop trigger if exists trg_managed_resend_uncertain_accounting on public.communication_delivery_attempts;
create trigger trg_managed_resend_uncertain_accounting
  after update of status on public.communication_delivery_attempts
  for each row execute function private.enqueue_managed_resend_uncertain_accounting();

-- Cancellation/suppression before the first attempt is also a durable terminal
-- outcome. The consumer rechecks status and empty attempt history before release.
create or replace function private.enqueue_managed_resend_pre_execution_accounting()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status is distinct from new.status and new.status in ('cancelled', 'suppressed', 'failed')
    and new.channel = 'email' and new.provider = 'resend'
    and new.provider_ownership_model = 'managed' and not new.is_simulated
    and new.usage_reservation_id is not null
    and not exists (select 1 from public.communication_delivery_attempts a where a.delivery_id = new.id) then
    perform * from private.enqueue_shared_outbox_event(new.institute_id,
      'communication.delivery_accounting_reconcile', 'delivery', new.id,
      1, '{}'::jsonb, 'delivery-accounting:pre-execution:' || new.id::text, clock_timestamp());
  end if;
  return new;
end;
$$;
revoke all on function private.enqueue_managed_resend_pre_execution_accounting() from public, anon, authenticated;
drop trigger if exists trg_managed_resend_pre_execution_accounting on public.institute_notification_deliveries;
create trigger trg_managed_resend_pre_execution_accounting
  after update of status on public.institute_notification_deliveries
  for each row execute function private.enqueue_managed_resend_pre_execution_accounting();

create or replace function public.service_reconcile_managed_resend_accounting(
  p_institute_id uuid,
  p_delivery_id uuid,
  p_evidence_kind text,
  p_attempt_id uuid default null,
  p_provider_event_id uuid default null,
  p_reason_code text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_delivery public.institute_notification_deliveries%rowtype;
  v_reservation public.communication_usage_reservations%rowtype;
  v_attempt public.communication_delivery_attempts%rowtype;
  v_event public.communication_provider_events%rowtype;
  v_outcome text;
  v_evidence text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_evidence_kind is null or p_evidence_kind not in ('accepted_attempt', 'accepted_event', 'uncertain_attempt', 'pre_execution_release', 'terminal_rejection') then
    raise exception 'COMMUNICATION_RECONCILIATION_INVALID' using errcode = '22023';
  end if;
  select * into v_delivery from public.institute_notification_deliveries
   where institute_id = p_institute_id and id = p_delivery_id;
  if not found or v_delivery.channel <> 'email' or v_delivery.provider <> 'resend'
    or v_delivery.provider_ownership_model <> 'managed' or v_delivery.is_simulated
    or v_delivery.provider_config_id is null or v_delivery.usage_reservation_id is null then
    raise exception 'MANAGED_RESEND_DELIVERY_NOT_ACCOUNTABLE' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('communication-credit:' || p_institute_id::text || ':false', 0));
  select * into v_reservation from public.communication_usage_reservations
   where institute_id = p_institute_id and id = v_delivery.usage_reservation_id for update;
  if not found then raise exception 'COMMUNICATION_RESERVATION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into v_delivery from public.institute_notification_deliveries
   where institute_id = p_institute_id and id = p_delivery_id for update;
  if v_delivery.usage_reservation_id is distinct from v_reservation.id
    or v_reservation.delivery_id <> v_delivery.id or v_reservation.request_id is distinct from v_delivery.request_id
    or v_reservation.is_test or v_reservation.channel <> 'email'
    or v_reservation.billable_unit <> 'email_recipient' or v_reservation.estimated_units <> 1
    or v_delivery.billable_unit <> 'email_recipient' or v_delivery.estimated_units <> 1
    or v_reservation.price_id is distinct from v_delivery.price_id
    or v_reservation.price_version is distinct from v_delivery.price_version
    or v_reservation.price_micro_paise is distinct from v_delivery.price_micro_paise
    or v_reservation.currency is distinct from v_delivery.currency
    or v_reservation.reserved_allowance_units is distinct from v_delivery.reserved_allowance_units
    or v_reservation.reserved_credit_micro_paise is distinct from v_delivery.reserved_credit_micro_paise
    or v_delivery.estimated_amount_micro_paise::numeric <> v_delivery.estimated_units::numeric * v_delivery.price_micro_paise::numeric
    or not exists (select 1 from public.communication_prices cp where cp.id = v_delivery.price_id
      and cp.channel = 'email' and cp.provider = 'resend' and cp.provider_ownership_model = 'managed'
      and cp.billable_unit = 'email_recipient' and cp.currency = v_delivery.currency
      and cp.version = v_delivery.price_version and cp.selling_price_micro_paise = v_delivery.price_micro_paise)
    or (v_reservation.status in ('reserved', 'uncertain') and (
      v_reservation.reserved_allowance_units not between 0 and v_reservation.estimated_units
      or v_reservation.reserved_credit_micro_paise::numeric <>
        (v_reservation.estimated_units - v_reservation.reserved_allowance_units)::numeric * v_reservation.price_micro_paise::numeric
      or v_reservation.released_allowance_units <> 0 or v_reservation.released_credit_micro_paise <> 0
    )) then
    raise exception 'MANAGED_RESEND_ACCOUNTING_SNAPSHOT_MISMATCH' using errcode = '23514';
  end if;
  if p_evidence_kind = 'accepted_attempt' or p_evidence_kind = 'uncertain_attempt' then
    select * into v_attempt from public.communication_delivery_attempts
     where institute_id = p_institute_id and id = p_attempt_id and delivery_id = p_delivery_id;
    if not found or v_attempt.provider <> 'resend' or v_attempt.provider_config_id is distinct from v_delivery.provider_config_id or v_attempt.is_simulated
      or (p_evidence_kind = 'accepted_attempt' and (v_attempt.status not in ('accepted', 'delivered') or v_attempt.provider_message_id is null))
      or (p_evidence_kind = 'uncertain_attempt' and (v_attempt.status <> 'uncertain' or v_attempt.provider_message_id is not null)) then
      raise exception 'RESEND_ACCEPTANCE_ATTEMPT_EVIDENCE_INVALID' using errcode = '23514';
    end if;
    if p_evidence_kind = 'uncertain_attempt' and v_reservation.status in ('settled', 'released') then
      return jsonb_build_object('reservation_id', v_reservation.id, 'status', v_reservation.status, 'already_resolved', true);
    end if;
    v_outcome := case when p_evidence_kind = 'accepted_attempt' then 'billable' else 'uncertain' end;
    v_evidence := 'delivery-attempt:' || v_attempt.id::text;
  elsif p_evidence_kind = 'accepted_event' then
    select * into v_event from public.communication_provider_events
     where id = p_provider_event_id and institute_id = p_institute_id and delivery_id = p_delivery_id;
    if not found or v_event.provider <> 'resend' or v_event.channel <> 'email' or not v_event.is_verified
      or v_event.processing_status <> 'processed' or v_event.provider_message_id is null
      or v_event.normalized_status not in ('accepted', 'sent', 'delivered', 'delayed', 'bounced', 'complained')
      or v_event.provider_config_id is distinct from v_delivery.provider_config_id
      or v_event.provider_message_id is distinct from v_delivery.provider_message_id then
      raise exception 'RESEND_ACCEPTANCE_EVENT_EVIDENCE_INVALID' using errcode = '23514';
    end if;
    v_outcome := 'billable'; v_evidence := 'provider-event:' || v_event.id::text;
  elsif p_evidence_kind = 'terminal_rejection' then
    select * into v_attempt from public.communication_delivery_attempts
     where institute_id = p_institute_id and id = p_attempt_id and delivery_id = p_delivery_id;
    if not found or v_attempt.provider <> 'resend' or v_attempt.provider_config_id is distinct from v_delivery.provider_config_id or v_attempt.is_simulated
      or v_attempt.status not in ('permanent_failed', 'config_failed')
      or (coalesce((v_attempt.safe_response_meta ->> 'status_code')::integer, 0) not in (400, 401, 403, 422)
        and not (v_attempt.safe_response_meta ->> 'status_code' = '429'
          and v_attempt.error_code in ('DAILY_QUOTA_EXCEEDED', 'MONTHLY_QUOTA_EXCEEDED')))
      or exists (select 1 from public.communication_delivery_attempts a where a.delivery_id = p_delivery_id
        and a.status in ('started', 'uncertain', 'accepted', 'delivered')) then
      raise exception 'RESEND_TERMINAL_REJECTION_EVIDENCE_INVALID' using errcode = '23514';
    end if;
    v_outcome := 'non_billable'; v_evidence := 'delivery-attempt:' || v_attempt.id::text;
  else
    if p_reason_code is null or p_reason_code not in ('REQUEST_CANCELLED', 'REQUEST_NOT_ELIGIBLE', 'RECIPIENT_UNAVAILABLE',
      'RECIPIENT_CONTEXT_CHANGED', 'RECIPIENT_CONTEXT_INVALID', 'REAL_DELIVERY_DISABLED',
      'PROVIDER_UNAVAILABLE', 'PROVIDER_CONFIG_INVALID', 'PROVIDER_CREDENTIALS_INVALID',
      'PROVIDER_RUNTIME_VALIDATION_FAILED', 'EMAIL_ENTITLEMENT_DISABLED', 'GUARDIAN_DISABLED',
      'CONSENT_REVOKED', 'CONSENT_MISSING', 'OPTED_OUT', 'CONTACT_CHANGED', 'CHANNEL_DISABLED',
      'CATEGORY_DISABLED', 'CATEGORY_CHANNEL_DISABLED', 'POLICY_DISABLED', 'TARGET_DISABLED',
      'PREFERENCE_DISABLED', 'EXTERNAL_POLICY_PENDING')
      or v_delivery.status not in ('cancelled', 'suppressed', 'failed')
      or exists (select 1 from public.communication_delivery_attempts a where a.delivery_id = p_delivery_id) then
      raise exception 'PRE_EXECUTION_RELEASE_EVIDENCE_INVALID' using errcode = '23514';
    end if;
    v_outcome := 'non_billable'; v_evidence := 'pre-execution:' || p_reason_code;
  end if;
  return public.service_resolve_communication_usage_reservation(
    p_institute_id, v_reservation.id, v_outcome,
    case when v_outcome = 'billable' then 1 else null end,
    v_evidence, v_reservation.is_test
  );
end;
$$;
revoke all on function public.service_reconcile_managed_resend_accounting(uuid,uuid,text,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.service_reconcile_managed_resend_accounting(uuid,uuid,text,uuid,uuid,text) to service_role;

-- The acceptance/rejection evidence and its outbox wake-up commit with the
-- attempt transition. The outbox handler performs only accounting work.
create or replace function public.service_finish_delivery_attempt(
  p_delivery_id uuid, p_attempt_id uuid, p_worker_id text, p_fencing_token bigint,
  p_attempt_status text, p_delivery_status text, p_provider_message_id text default null,
  p_error_code text default null, p_error_message text default null,
  p_safe_meta jsonb default '{}'::jsonb, p_retryable boolean default false,
  p_uncertain boolean default false, p_next_retry_at timestamptz default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_del public.institute_notification_deliveries%rowtype;
  v_attempt public.communication_delivery_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_del from public.institute_notification_deliveries where id = p_delivery_id for update;
  if not found or v_del.status <> 'processing' or v_del.locked_by is distinct from p_worker_id
    or v_del.fencing_token <> p_fencing_token then return false; end if;
  update public.communication_delivery_attempts set status = p_attempt_status, completed_at = v_now,
    provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
    safe_response_meta = coalesce(p_safe_meta, '{}'::jsonb), error_code = nullif(btrim(p_error_code), ''),
    error_message = nullif(left(btrim(coalesce(p_error_message, '')), 500), ''), retryable = p_retryable,
    uncertain = p_uncertain, next_retry_at = p_next_retry_at
   where id = p_attempt_id and delivery_id = p_delivery_id and status = 'started';
  if not found then return false; end if;
  select * into v_attempt from public.communication_delivery_attempts where id = p_attempt_id;
  update public.institute_notification_deliveries set status = p_delivery_status, locked_by = null, locked_until = null,
    provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
    last_error_code = case when p_delivery_status in ('provider_accepted', 'delivered') then null else nullif(btrim(p_error_code), '') end,
    last_error_message = case when p_delivery_status in ('provider_accepted', 'delivered') then null else nullif(left(btrim(coalesce(p_error_message, '')), 500), '') end,
    accepted_at = case when p_delivery_status in ('provider_accepted', 'delivered') then coalesce(accepted_at, v_now) else accepted_at end,
    delivered_at = case when p_delivery_status = 'delivered' then coalesce(delivered_at, v_now) else delivered_at end,
    next_attempt_at = coalesce(p_next_retry_at, next_attempt_at)
   where id = p_delivery_id;
  if v_del.provider = 'resend' and v_del.channel = 'email' and v_del.provider_ownership_model = 'managed'
    and not v_del.is_simulated and v_del.usage_reservation_id is not null
    and p_attempt_status in ('accepted', 'delivered', 'uncertain', 'permanent_failed', 'config_failed') then
    perform * from private.enqueue_shared_outbox_event(v_del.institute_id,
      'communication.delivery_accounting_reconcile', 'delivery_attempt', v_attempt.id,
      1, '{}'::jsonb, 'delivery-accounting:attempt:' || v_attempt.id::text, v_now);
  end if;
  return true;
end;
$$;
revoke all on function public.service_finish_delivery_attempt(uuid,uuid,text,bigint,text,text,text,text,text,jsonb,boolean,boolean,timestamptz) from public, anon, authenticated;
grant execute on function public.service_finish_delivery_attempt(uuid,uuid,text,bigint,text,text,text,text,text,jsonb,boolean,boolean,timestamptz) to service_role;
