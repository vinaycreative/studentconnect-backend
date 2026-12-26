-- COM-BE-15 — durable authenticated provider events and status reconciliation.
-- Provider callbacks are committed with a shared outbox wake-up in one transaction.

alter table public.institute_notification_deliveries
  add column read_at timestamptz;
alter table public.communication_delivery_attempts
  add constraint uq_communication_delivery_attempts_tenant_id unique (institute_id, id);

create table public.communication_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider_config_id uuid not null references public.communication_provider_configs(id) on delete restrict,
  institute_id uuid references public.institutes(id) on delete restrict,
  provider text not null,
  channel text not null,
  event_key text not null,
  provider_event_id text,
  provider_message_id text,
  provider_request_id text,
  provider_account_ref text,
  provider_sender_ref text,
  event_type text not null,
  normalized_status text not null,
  occurred_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  payload_hash text not null,
  safe_payload jsonb not null default '{}'::jsonb,
  billing_evidence jsonb not null default '{}'::jsonb,
  verification_method text not null,
  is_verified boolean not null default true,
  recipient_hash text,
  recipient_alt_hash text,
  delivery_id uuid,
  attempt_id uuid,
  processing_status text not null default 'pending',
  processing_attempt_count integer not null default 0,
  next_processing_at timestamptz not null default clock_timestamp(),
  last_error_code text,
  last_reconciliation_requested_by_member_id uuid,
  last_reconciliation_reason text,
  last_reconciliation_requested_at timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),

  constraint uq_communication_provider_events_scope_key unique (provider_config_id, event_key),
  constraint uq_communication_provider_events_tenant_id unique (institute_id, id),
  constraint fk_communication_provider_events_delivery
    foreign key (institute_id, delivery_id)
    references public.institute_notification_deliveries(institute_id, id) on delete restrict,
  constraint fk_communication_provider_events_attempt
    foreign key (institute_id, attempt_id)
    references public.communication_delivery_attempts(institute_id, id) on delete restrict,
  constraint fk_communication_provider_events_reconciliation_actor
    foreign key (institute_id, last_reconciliation_requested_by_member_id)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_communication_provider_events_provider check (provider in ('resend', 'msg91', 'meta_cloud')),
  constraint chk_communication_provider_events_channel check (channel in ('email', 'sms', 'whatsapp')),
  constraint chk_communication_provider_events_pair check (
    (provider = 'resend' and channel = 'email')
    or (provider = 'msg91' and channel in ('sms', 'whatsapp'))
    or (provider = 'meta_cloud' and channel = 'whatsapp')
  ),
  constraint chk_communication_provider_events_key check (length(event_key) between 1 and 200),
  constraint chk_communication_provider_events_hash check (payload_hash ~ '^[0-9a-f]{64}$'),
  constraint chk_communication_provider_events_event_type check (length(event_type) between 1 and 100),
  constraint chk_communication_provider_events_status check (normalized_status in ('accepted', 'sent', 'delivered', 'read', 'delayed', 'failed', 'bounced', 'complained', 'ignored')),
  constraint chk_communication_provider_events_verification check (verification_method in ('resend_svix', 'meta_app_secret', 'msg91_shared_header')),
  constraint chk_communication_provider_events_processing check (processing_status in ('pending', 'unmatched', 'processed', 'ignored', 'failed')),
  constraint chk_communication_provider_events_attempts check (processing_attempt_count >= 0),
  constraint chk_communication_provider_events_safe_json check (
    jsonb_typeof(safe_payload) = 'object'
    and jsonb_typeof(billing_evidence) = 'object'
    and octet_length(safe_payload::text) <= 8192
    and octet_length(billing_evidence::text) <= 2048
  ),
  constraint chk_communication_provider_events_error_code check (last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{0,79}$'),
  constraint chk_communication_provider_events_reconciliation_reason check (last_reconciliation_reason is null or length(btrim(last_reconciliation_reason)) between 10 and 500),
  constraint chk_communication_provider_events_processed_at check (
    (processing_status in ('processed', 'ignored') and processed_at is not null)
    or (processing_status not in ('processed', 'ignored') and processed_at is null)
  )
);

create index idx_communication_provider_events_message
  on public.communication_provider_events(provider_config_id, channel, provider_message_id, received_at desc)
  where provider_message_id is not null;
create index idx_communication_provider_events_request
  on public.communication_provider_events(provider_config_id, channel, provider_request_id, received_at desc)
  where provider_request_id is not null;
create index idx_communication_provider_events_unmatched
  on public.communication_provider_events(processing_status, next_processing_at, received_at)
  where processing_status = 'unmatched';
create index idx_communication_provider_events_delivery
  on public.communication_provider_events(institute_id, delivery_id, received_at desc)
  where delivery_id is not null;
create index idx_communication_provider_events_config_created
  on public.communication_provider_events(provider_config_id, created_at desc);

create trigger trg_communication_provider_events_updated_at
  before update on public.communication_provider_events
  for each row execute function private.set_updated_at();

alter table public.communication_provider_events enable row level security;
revoke all on public.communication_provider_events from public, anon, authenticated, service_role;
grant select, insert, update on public.communication_provider_events to service_role;
revoke all on public.institute_notification_deliveries from service_role;
grant select, insert, update on public.institute_notification_deliveries to service_role;

-- Persist only authenticated, normalized fields. The raw request and recipient address
-- are never stored. The raw destination is transiently hashed at ingestion for exact matching.
create or replace function public.service_ingest_communication_provider_event(
  p_provider_config_id uuid,
  p_provider text,
  p_channel text,
  p_event_key text,
  p_provider_event_id text,
  p_provider_message_id text,
  p_provider_request_id text,
  p_provider_account_ref text,
  p_provider_sender_ref text,
  p_event_type text,
  p_normalized_status text,
  p_occurred_at timestamptz,
  p_payload_hash text,
  p_safe_payload jsonb,
  p_billing_evidence jsonb,
  p_verification_method text,
  p_recipient text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text := coalesce(auth.role(), '');
  v_cfg public.communication_provider_configs%rowtype;
  v_id uuid;
  v_inserted boolean := false;
  v_recipient_hash text;
begin
  if v_role <> 'service_role' then raise exception 'PROVIDER_EVENT_SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if p_event_key is null or length(p_event_key) not between 1 and 200
     or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(coalesce(p_safe_payload, '{}'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_billing_evidence, '{}'::jsonb)) <> 'object' then
    raise exception 'PROVIDER_EVENT_INVALID' using errcode = '22023';
  end if;
  select * into v_cfg from public.communication_provider_configs where id = p_provider_config_id for share;
  if not found or v_cfg.provider <> p_provider or v_cfg.channel <> p_channel
     or v_cfg.status <> 'active' or v_cfg.is_simulated then
    raise exception 'PROVIDER_WEBHOOK_CONFIG_UNAVAILABLE' using errcode = '42501';
  end if;

  if nullif(btrim(p_recipient), '') is not null then
    v_recipient_hash := encode(extensions.digest(convert_to(case when p_channel = 'email' then lower(btrim(p_recipient)) else regexp_replace(p_recipient, '\D', '', 'g') end, 'UTF8'), 'sha256'), 'hex');
  end if;

  insert into public.communication_provider_events (
    provider_config_id, provider, channel, event_key, provider_event_id,
    provider_message_id, provider_request_id, provider_account_ref, provider_sender_ref,
    event_type, normalized_status, occurred_at, payload_hash, safe_payload,
    billing_evidence, verification_method, recipient_hash
  ) values (
    p_provider_config_id, p_provider, p_channel, p_event_key, nullif(left(p_provider_event_id, 200), ''),
    nullif(left(p_provider_message_id, 300), ''), nullif(left(p_provider_request_id, 300), ''),
    nullif(left(p_provider_account_ref, 160), ''), nullif(left(p_provider_sender_ref, 160), ''),
    left(p_event_type, 100), p_normalized_status, p_occurred_at, p_payload_hash,
    coalesce(p_safe_payload, '{}'::jsonb), coalesce(p_billing_evidence, '{}'::jsonb),
    p_verification_method, v_recipient_hash
  ) on conflict (provider_config_id, event_key) do nothing
  returning id into v_id;
  v_inserted := v_id is not null;

  if not v_inserted then
    select id into v_id from public.communication_provider_events
     where provider_config_id = p_provider_config_id and event_key = p_event_key for update;
    if not found then raise exception 'PROVIDER_EVENT_DEDUPE_RETRY' using errcode = '40001'; end if;
    if not exists (select 1 from public.communication_provider_events where id = v_id and event_type = left(p_event_type, 100) and normalized_status = p_normalized_status and provider_message_id is not distinct from nullif(left(p_provider_message_id, 300), '') and provider_request_id is not distinct from nullif(left(p_provider_request_id, 300), '') and safe_payload = coalesce(p_safe_payload, '{}'::jsonb) and billing_evidence = coalesce(p_billing_evidence, '{}'::jsonb)) then
      raise exception 'PROVIDER_EVENT_IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
  else
    if p_channel in ('sms', 'whatsapp') and p_recipient is not null and regexp_replace(p_recipient, '\D', '', 'g') ~ '^91[6-9][0-9]{9}$' then
      update public.communication_provider_events
         set recipient_alt_hash = encode(extensions.digest(convert_to(substr(regexp_replace(p_recipient, '\D', '', 'g'), 3), 'UTF8'), 'sha256'), 'hex')
       where id = v_id;
    end if;
    perform * from private.enqueue_shared_outbox_event(
      null, 'platform.communication.provider_event_received', 'provider_event', v_id,
      1, '{}'::jsonb, 'provider-event:' || v_id::text, clock_timestamp()
    );
  end if;
  return jsonb_build_object('event_id', v_id, 'inserted', v_inserted);
end;
$$;
revoke all on function public.service_ingest_communication_provider_event(uuid,text,text,text,text,text,text,text,text,text,text,timestamptz,text,jsonb,jsonb,text,text)
  from public, anon, authenticated;
grant execute on function public.service_ingest_communication_provider_event(uuid,text,text,text,text,text,text,text,text,text,text,timestamptz,text,jsonb,jsonb,text,text)
  to service_role;

create or replace function public.service_apply_communication_provider_event(p_event_id uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.communication_provider_events%rowtype;
  v_delivery public.institute_notification_deliveries%rowtype;
  v_count integer;
  v_now timestamptz := clock_timestamp();
  v_target text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'PROVIDER_EVENT_SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  select * into v_event from public.communication_provider_events where id = p_event_id for update;
  if not found then return 'missing'; end if;
  if v_event.processing_status in ('processed', 'ignored') then return v_event.processing_status; end if;
  update public.communication_provider_events set processing_attempt_count = processing_attempt_count + 1 where id = v_event.id;
  if v_event.normalized_status = 'ignored' then
    update public.communication_provider_events set processing_status = 'ignored', processed_at = v_now, last_error_code = null where id = v_event.id;
    return 'ignored';
  end if;

  select count(*)::integer into v_count
    from public.institute_notification_deliveries d
   where d.provider_config_id = v_event.provider_config_id
     and d.provider = v_event.provider and d.channel = v_event.channel
     and ((v_event.provider_message_id is not null and d.provider_message_id = v_event.provider_message_id)
       or (v_event.provider_request_id is not null and d.provider_message_id = v_event.provider_request_id))
     and (v_event.recipient_hash is null
       or encode(extensions.digest(convert_to(case when v_event.channel = 'email' then lower(btrim(d.destination_snapshot)) else regexp_replace(d.destination_snapshot, '\D', '', 'g') end, 'UTF8'), 'sha256'), 'hex') = v_event.recipient_hash
       or (v_event.recipient_alt_hash is not null and encode(extensions.digest(convert_to(regexp_replace(d.destination_snapshot, '\D', '', 'g'), 'UTF8'), 'sha256'), 'hex') = v_event.recipient_alt_hash));
  if v_count <> 1 then
    update public.communication_provider_events set processing_status = 'unmatched', next_processing_at = v_now + interval '1 minute', last_error_code = 'DELIVERY_NOT_UNIQUELY_MATCHED'
     where id = v_event.id;
    return 'unmatched';
  end if;

  select d.* into v_delivery
    from public.institute_notification_deliveries d
   where d.provider_config_id = v_event.provider_config_id
     and d.provider = v_event.provider and d.channel = v_event.channel
     and ((v_event.provider_message_id is not null and d.provider_message_id = v_event.provider_message_id)
       or (v_event.provider_request_id is not null and d.provider_message_id = v_event.provider_request_id))
     and (v_event.recipient_hash is null
       or encode(extensions.digest(convert_to(case when v_event.channel = 'email' then lower(btrim(d.destination_snapshot)) else regexp_replace(d.destination_snapshot, '\D', '', 'g') end, 'UTF8'), 'sha256'), 'hex') = v_event.recipient_hash
       or (v_event.recipient_alt_hash is not null and encode(extensions.digest(convert_to(regexp_replace(d.destination_snapshot, '\D', '', 'g'), 'UTF8'), 'sha256'), 'hex') = v_event.recipient_alt_hash))
   for update;

  v_target := case v_event.normalized_status when 'accepted' then 'provider_accepted' when 'sent' then 'provider_accepted' when 'delivered' then 'delivered' when 'read' then 'delivered' when 'failed' then 'failed' when 'bounced' then 'failed' else null end;

  update public.communication_provider_events
     set institute_id = v_delivery.institute_id, delivery_id = v_delivery.id,
         attempt_id = (select a.id from public.communication_delivery_attempts a where a.institute_id = v_delivery.institute_id and a.delivery_id = v_delivery.id order by a.attempt_number desc limit 1),
         processing_status = case when v_event.normalized_status = 'ignored' then 'ignored' else 'processed' end,
         processed_at = v_now, last_error_code = null
   where id = v_event.id;

  if v_target is not null and v_delivery.status not in ('cancelled', 'suppressed') then
    if v_event.normalized_status = 'read' then
      update public.institute_notification_deliveries
         set status = case when status in ('delivered', 'provider_accepted', 'uncertain', 'processing') then 'delivered' else status end,
             accepted_at = coalesce(accepted_at, v_now), delivered_at = coalesce(delivered_at, v_now), read_at = coalesce(read_at, v_event.occurred_at, v_now),
             locked_by = null, locked_until = null
       where institute_id = v_delivery.institute_id and id = v_delivery.id and status in ('delivered', 'provider_accepted', 'uncertain', 'processing', 'queued', 'retry_scheduled', 'deferred');
    elsif v_target = 'delivered' then
      update public.institute_notification_deliveries
         set status = 'delivered', accepted_at = coalesce(accepted_at, v_now), delivered_at = coalesce(delivered_at, v_event.occurred_at, v_now), locked_by = null, locked_until = null
       where institute_id = v_delivery.institute_id and id = v_delivery.id and status in ('uncertain', 'provider_accepted', 'processing', 'queued', 'retry_scheduled', 'deferred');
    elsif v_target = 'provider_accepted' then
      update public.institute_notification_deliveries
         set status = 'provider_accepted', accepted_at = coalesce(accepted_at, v_event.occurred_at, v_now), locked_by = null, locked_until = null
       where institute_id = v_delivery.institute_id and id = v_delivery.id and status in ('uncertain', 'processing', 'queued', 'provider_accepted');
    elsif v_target = 'failed' then
      update public.institute_notification_deliveries
         set status = 'failed', last_error_code = 'PROVIDER_DELIVERY_FAILED', last_error_message = 'Provider reported final delivery failure', locked_by = null, locked_until = null
       where institute_id = v_delivery.institute_id and id = v_delivery.id and status <> 'delivered';
    end if;
    update public.communication_delivery_attempts a
       set status = case when v_event.normalized_status in ('delivered', 'read') then 'delivered' when v_event.normalized_status in ('accepted','sent') then 'accepted' else 'permanent_failed' end,
           completed_at = coalesce(a.completed_at, v_now), provider_message_id = coalesce(a.provider_message_id, v_event.provider_message_id),
           error_code = case when v_event.normalized_status in ('failed','bounced') then 'PROVIDER_DELIVERY_FAILED' else null end,
           retryable = false, uncertain = false
     where a.institute_id = v_delivery.institute_id and a.delivery_id = v_delivery.id and a.status = 'started';
  end if;
  return 'processed';
end;
$$;
revoke all on function public.service_apply_communication_provider_event(uuid) from public, anon, authenticated;
grant execute on function public.service_apply_communication_provider_event(uuid) to service_role;

create or replace function public.service_requeue_provider_events_for_delivery(p_institute_id uuid, p_delivery_id uuid, p_actor_member_id uuid, p_reason text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_delivery public.institute_notification_deliveries%rowtype;
  v_event record;
  v_count integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'PROVIDER_EVENT_SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500
     or not exists (select 1 from public.institute_members where institute_id = p_institute_id and id = p_actor_member_id and status = 'active') then
    raise exception 'RECONCILIATION_ACTOR_OR_REASON_INVALID' using errcode = '42501';
  end if;
  select * into v_delivery from public.institute_notification_deliveries where institute_id = p_institute_id and id = p_delivery_id for update;
  if not found then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_delivery.status <> 'uncertain' then raise exception 'DELIVERY_RECONCILIATION_NOT_REQUIRED' using errcode = '23514'; end if;
  for v_event in
    select e.id, e.processing_attempt_count
      from public.communication_provider_events e
     where e.provider_config_id = v_delivery.provider_config_id
       and e.provider = v_delivery.provider and e.channel = v_delivery.channel
       and e.processing_status in ('unmatched', 'failed')
       and ((e.provider_message_id is not null and e.provider_message_id = v_delivery.provider_message_id)
         or (e.provider_request_id is not null and e.provider_request_id = v_delivery.provider_message_id))
       and (e.recipient_hash is null
         or encode(extensions.digest(convert_to(case when e.channel = 'email' then lower(btrim(v_delivery.destination_snapshot)) else regexp_replace(v_delivery.destination_snapshot, '\D', '', 'g') end, 'UTF8'), 'sha256'), 'hex') in (e.recipient_hash, e.recipient_alt_hash))
     for update of e
  loop
    update public.communication_provider_events
       set institute_id = p_institute_id, delivery_id = p_delivery_id,
           processing_status = 'pending', processed_at = null, last_error_code = null, next_processing_at = clock_timestamp(),
           last_reconciliation_requested_by_member_id = p_actor_member_id,
           last_reconciliation_reason = left(btrim(p_reason), 500), last_reconciliation_requested_at = clock_timestamp()
     where id = v_event.id;
    perform * from private.enqueue_shared_outbox_event(
      null, 'platform.communication.provider_event_received', 'provider_event', v_event.id,
      1, '{}'::jsonb, 'provider-event-reconcile:' || v_event.id::text || ':' || gen_random_uuid()::text, clock_timestamp()
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.service_requeue_provider_events_for_delivery(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.service_requeue_provider_events_for_delivery(uuid,uuid,uuid,text) to service_role;

