-- COM-BE-10 — Forward update to service_submit_communication_request so scheduled_at
-- and schedule_revision are persisted atomically within the existing RPC signature.

create or replace function public.service_submit_communication_request(
  p_institute_id uuid,
  p_actor_member_id uuid,
  p_request jsonb,
  p_recipients jsonb,
  p_enqueue_outbox boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.communication_requests%rowtype;
  v_req public.communication_requests%rowtype;
  v_idem text;
  v_hash text;
  v_now timestamptz := clock_timestamp();
  v_scheduled_at timestamptz;
  v_status text;
  v_inserted_count integer := 0;
  v_event_id uuid := null;
begin
  if jsonb_typeof(p_request) <> 'object' or jsonb_typeof(p_recipients) <> 'array' then
    raise exception 'INVALID_REQUEST_PAYLOAD' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.institute_members
    where institute_id = p_institute_id and id = p_actor_member_id and status = 'active'
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  v_idem := nullif(btrim(p_request->>'idempotency_key'), '');
  v_hash := nullif(btrim(p_request->>'request_hash'), '');
  if v_idem is null or v_hash is null then
    raise exception 'IDEMPOTENCY_REQUIRED' using errcode = '22023';
  end if;

  v_status := p_request->>'status';
  v_scheduled_at := nullif(p_request->>'scheduled_at', '')::timestamptz;
  if v_status = 'scheduled' and (v_scheduled_at is null or v_scheduled_at <= v_now) then
    raise exception 'INVALID_SCHEDULE' using errcode = '22023';
  end if;

  -- Serialize idempotent submissions per institute + key.
  perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text || ':' || v_idem, 0));

  select * into v_existing
  from public.communication_requests
  where institute_id = p_institute_id and idempotency_key = v_idem;

  if found then
    if v_existing.request_hash is distinct from v_hash then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'already_exists', true,
      'request_id', v_existing.id,
      'status', v_existing.status,
      'scheduled_at', v_existing.scheduled_at,
      'schedule_revision', v_existing.schedule_revision,
      'recipient_count', v_existing.recipient_count
    );
  end if;

  insert into public.communication_requests (
    institute_id, request_type, category, composition_mode, status,
    scheduled_at, schedule_revision,
    title, subject, content, channels, attachments,
    template_id, template_key, template_language, template_version,
    audience_criteria, idempotency_key, request_hash,
    recipient_count, student_count, member_count, guardian_count,
    eligible_in_app_count, deferred_count, suppressed_count, invalid_count,
    processed_count, failed_count, provider_summary, external_simulation_only,
    created_by_member_id, submitted_at
  ) values (
    p_institute_id,
    p_request->>'request_type',
    p_request->>'category',
    p_request->>'composition_mode',
    v_status,
    v_scheduled_at,
    1,
    p_request->>'title',
    nullif(p_request->>'subject', ''),
    p_request->>'content',
    coalesce(p_request->'channels', '["in_app"]'::jsonb),
    coalesce(p_request->'attachments', '[]'::jsonb),
    nullif(p_request->>'template_id', '')::uuid,
    nullif(p_request->>'template_key', ''),
    nullif(p_request->>'template_language', ''),
    nullif(p_request->>'template_version', '')::integer,
    coalesce(p_request->'audience_criteria', '{}'::jsonb),
    v_idem,
    v_hash,
    coalesce((p_request->>'recipient_count')::integer, 0),
    coalesce((p_request->>'student_count')::integer, 0),
    coalesce((p_request->>'member_count')::integer, 0),
    coalesce((p_request->>'guardian_count')::integer, 0),
    coalesce((p_request->>'eligible_in_app_count')::integer, 0),
    coalesce((p_request->>'deferred_count')::integer, 0),
    coalesce((p_request->>'suppressed_count')::integer, 0),
    coalesce((p_request->>'invalid_count')::integer, 0),
    0,
    0,
    coalesce(p_request->'provider_summary', '{}'::jsonb),
    coalesce((p_request->>'external_simulation_only')::boolean, false),
    p_actor_member_id,
    case when v_status = 'scheduled' then null else v_now end
  )
  returning * into v_req;

  if jsonb_array_length(p_recipients) > 0 then
    insert into public.communication_request_recipients (
      institute_id, request_id, recipient_type,
      student_id, member_id, guardian_slot, enquiry_id,
      destination_hash, destination_masked, in_app_eligible,
      eligibility_status, eligibility_reason, channel_summary,
      template_id, rendered_title, rendered_message,
      processing_status, processing_reason
    )
    select
      p_institute_id,
      v_req.id,
      r->>'recipient_type',
      nullif(r->>'student_id', '')::uuid,
      nullif(r->>'member_id', '')::uuid,
      nullif(r->>'guardian_slot', '')::integer,
      nullif(r->>'enquiry_id', '')::uuid,
      nullif(r->>'destination_hash', ''),
      nullif(r->>'destination_masked', ''),
      coalesce((r->>'in_app_eligible')::boolean, false),
      r->>'eligibility_status',
      r->>'eligibility_reason',
      coalesce(r->'channel_summary', '{}'::jsonb),
      nullif(r->>'template_id', '')::uuid,
      nullif(left(r->>'rendered_title', 200), ''),
      nullif(left(r->>'rendered_message', 2000), ''),
      coalesce(nullif(r->>'processing_status', ''), 'pending'),
      nullif(r->>'processing_reason', '')
    from jsonb_array_elements(p_recipients) as r
    on conflict do nothing;

    get diagnostics v_inserted_count = row_count;
  end if;

  if p_enqueue_outbox and v_status <> 'scheduled' then
    select e.event_id into v_event_id
    from private.enqueue_shared_outbox_event(
      p_institute_id,
      'communication.request_submitted',
      'communication_request',
      v_req.id,
      1,
      jsonb_build_object('revision', 1, 'source', 'api'),
      'communication.request_submitted:' || v_req.id::text || ':1',
      null
    ) as e;
  end if;

  return jsonb_build_object(
    'already_exists', false,
    'request_id', v_req.id,
    'status', v_req.status,
    'scheduled_at', v_req.scheduled_at,
    'schedule_revision', v_req.schedule_revision,
    'recipient_count', v_inserted_count,
    'outbox_event_id', v_event_id
  );
end;
$$;
revoke all on function public.service_submit_communication_request(uuid, uuid, jsonb, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.service_submit_communication_request(uuid, uuid, jsonb, jsonb, boolean)
  to service_role;
