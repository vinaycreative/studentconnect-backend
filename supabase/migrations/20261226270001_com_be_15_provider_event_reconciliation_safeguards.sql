-- COM-BE-15 additive reconciliation refinements. This migration is separate so local
-- development databases that already applied 20261226270000 can advance without reset.
alter table public.communication_provider_events
  add column if not exists recipient_alt_hash text,
  add column if not exists last_reconciliation_requested_by_member_id uuid,
  add column if not exists last_reconciliation_reason text,
  add column if not exists last_reconciliation_requested_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fk_communication_provider_events_reconciliation_actor') then
    alter table public.communication_provider_events
      add constraint fk_communication_provider_events_reconciliation_actor
      foreign key (institute_id, last_reconciliation_requested_by_member_id)
      references public.institute_members(institute_id, id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chk_communication_provider_events_reconciliation_reason') then
    alter table public.communication_provider_events
      add constraint chk_communication_provider_events_reconciliation_reason
      check (last_reconciliation_reason is null or length(btrim(last_reconciliation_reason)) between 10 and 500);
  end if;
end $$;

create or replace function public.service_ingest_communication_provider_event(
  p_provider_config_id uuid, p_provider text, p_channel text, p_event_key text,
  p_provider_event_id text, p_provider_message_id text, p_provider_request_id text,
  p_provider_account_ref text, p_provider_sender_ref text, p_event_type text,
  p_normalized_status text, p_occurred_at timestamptz, p_payload_hash text,
  p_safe_payload jsonb, p_billing_evidence jsonb, p_verification_method text, p_recipient text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cfg public.communication_provider_configs%rowtype;
  v_id uuid;
  v_inserted boolean := false;
  v_recipient text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'PROVIDER_EVENT_SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if p_event_key is null or length(p_event_key) not between 1 and 200
     or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(coalesce(p_safe_payload, '{}'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_billing_evidence, '{}'::jsonb)) <> 'object' then
    raise exception 'PROVIDER_EVENT_INVALID' using errcode = '22023';
  end if;
  select * into v_cfg from public.communication_provider_configs where id = p_provider_config_id for share;
  if not found or v_cfg.provider <> p_provider or v_cfg.channel <> p_channel or v_cfg.status <> 'active' or v_cfg.is_simulated then
    raise exception 'PROVIDER_WEBHOOK_CONFIG_UNAVAILABLE' using errcode = '42501';
  end if;
  if nullif(btrim(p_recipient), '') is not null then
    v_recipient := case when p_channel = 'email' then lower(btrim(p_recipient)) else regexp_replace(p_recipient, '\D', '', 'g') end;
  end if;

  insert into public.communication_provider_events (
    provider_config_id, provider, channel, event_key, provider_event_id, provider_message_id,
    provider_request_id, provider_account_ref, provider_sender_ref, event_type, normalized_status,
    occurred_at, payload_hash, safe_payload, billing_evidence, verification_method, recipient_hash
  ) values (
    p_provider_config_id, p_provider, p_channel, p_event_key, nullif(left(p_provider_event_id, 200), ''),
    nullif(left(p_provider_message_id, 300), ''), nullif(left(p_provider_request_id, 300), ''),
    nullif(left(p_provider_account_ref, 160), ''), nullif(left(p_provider_sender_ref, 160), ''),
    left(p_event_type, 100), p_normalized_status, p_occurred_at, p_payload_hash,
    coalesce(p_safe_payload, '{}'::jsonb), coalesce(p_billing_evidence, '{}'::jsonb), p_verification_method,
    case when v_recipient is null then null else encode(extensions.digest(convert_to(v_recipient, 'UTF8'), 'sha256'), 'hex') end
  ) on conflict (provider_config_id, event_key) do nothing returning id into v_id;
  v_inserted := v_id is not null;

  if not v_inserted then
    select id into v_id from public.communication_provider_events where provider_config_id = p_provider_config_id and event_key = p_event_key for update;
    if not found then raise exception 'PROVIDER_EVENT_DEDUPE_RETRY' using errcode = '40001'; end if;
    if not exists (
      select 1 from public.communication_provider_events
       where id = v_id and event_type = left(p_event_type, 100) and normalized_status = p_normalized_status
         and provider_message_id is not distinct from nullif(left(p_provider_message_id, 300), '')
         and provider_request_id is not distinct from nullif(left(p_provider_request_id, 300), '')
         and safe_payload = coalesce(p_safe_payload, '{}'::jsonb)
         and billing_evidence = coalesce(p_billing_evidence, '{}'::jsonb)
    ) then raise exception 'PROVIDER_EVENT_IDEMPOTENCY_CONFLICT' using errcode = 'P0001'; end if;
  else
    if p_channel in ('sms', 'whatsapp') and v_recipient ~ '^91[6-9][0-9]{9}$' then
      update public.communication_provider_events
         set recipient_alt_hash = encode(extensions.digest(convert_to(substr(v_recipient, 3), 'UTF8'), 'sha256'), 'hex')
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
revoke all on function public.service_ingest_communication_provider_event(uuid,text,text,text,text,text,text,text,text,text,text,timestamptz,text,jsonb,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.service_ingest_communication_provider_event(uuid,text,text,text,text,text,text,text,text,text,text,timestamptz,text,jsonb,jsonb,text,text) to service_role;

create or replace function public.service_apply_communication_provider_event(p_event_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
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
   where d.provider_config_id = v_event.provider_config_id and d.provider = v_event.provider and d.channel = v_event.channel
     and ((v_event.provider_message_id is not null and d.provider_message_id = v_event.provider_message_id)
       or (v_event.provider_request_id is not null and d.provider_message_id = v_event.provider_request_id))
     and (v_event.recipient_hash is null
       or encode(extensions.digest(convert_to(case when v_event.channel = 'email' then lower(btrim(d.destination_snapshot)) else regexp_replace(d.destination_snapshot, '\D', '', 'g') end, 'UTF8'), 'sha256'), 'hex') = v_event.recipient_hash
       or (v_event.recipient_alt_hash is not null and encode(extensions.digest(convert_to(regexp_replace(d.destination_snapshot, '\D', '', 'g'), 'UTF8'), 'sha256'), 'hex') = v_event.recipient_alt_hash));
  if v_count <> 1 then
    update public.communication_provider_events set processing_status = 'unmatched', next_processing_at = v_now + interval '1 minute', last_error_code = 'DELIVERY_NOT_UNIQUELY_MATCHED' where id = v_event.id;
    return 'unmatched';
  end if;
  select d.* into v_delivery
    from public.institute_notification_deliveries d
   where d.provider_config_id = v_event.provider_config_id and d.provider = v_event.provider and d.channel = v_event.channel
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
         processing_status = 'processed', processed_at = v_now, last_error_code = null
   where id = v_event.id;

  if v_target is not null and v_delivery.status not in ('cancelled', 'suppressed') then
    if v_event.normalized_status = 'read' then
      update public.institute_notification_deliveries
         set status = 'delivered', accepted_at = coalesce(accepted_at, v_now), delivered_at = coalesce(delivered_at, v_event.occurred_at, v_now),
             read_at = greatest(coalesce(read_at, '-infinity'::timestamptz), coalesce(v_event.occurred_at, v_now)), locked_by = null, locked_until = null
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

drop function if exists public.service_requeue_provider_events_for_delivery(uuid, uuid);
create or replace function public.service_requeue_provider_events_for_delivery(p_institute_id uuid, p_delivery_id uuid, p_actor_member_id uuid, p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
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
    select e.id from public.communication_provider_events e
     where e.provider_config_id = v_delivery.provider_config_id and e.provider = v_delivery.provider and e.channel = v_delivery.channel
       and e.processing_status in ('unmatched', 'failed')
       and ((e.provider_message_id is not null and e.provider_message_id = v_delivery.provider_message_id)
         or (e.provider_request_id is not null and e.provider_request_id = v_delivery.provider_message_id))
       and (e.recipient_hash is null
         or encode(extensions.digest(convert_to(case when e.channel = 'email' then lower(btrim(v_delivery.destination_snapshot)) else regexp_replace(v_delivery.destination_snapshot, '\D', '', 'g') end, 'UTF8'), 'sha256'), 'hex') in (e.recipient_hash, e.recipient_alt_hash))
     for update of e
  loop
    update public.communication_provider_events
       set institute_id = p_institute_id, delivery_id = p_delivery_id, processing_status = 'pending', processed_at = null,
           last_error_code = null, next_processing_at = clock_timestamp(), last_reconciliation_requested_by_member_id = p_actor_member_id,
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
