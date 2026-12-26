-- COM-BE-09 — Individual & Bulk Communication.
-- Additive extension to communication_requests, communication_request_recipients and institute_notifications
-- created in COM-BE-05. Reuses shared_outbox_events, student_enquiries, students, institute_members,
-- communication_templates and existing RBAC.

insert into public.institute_permissions (key, module, description) values
  ('communication.requests.read', 'communication', 'View manual communication requests, recipient outcomes and previews'),
  ('communication.requests.send', 'communication', 'Compose, submit and cancel individual and bulk manual communications')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in ('communication.requests.read', 'communication.requests.send')
on conflict do nothing;

-- ============================================================================
-- 1. Extend communication_requests (additive, backward-compatible with COM-BE-05)
-- ============================================================================
alter table public.communication_requests
  add column if not exists category text not null default 'announcement',
  add column if not exists composition_mode text not null default 'custom',
  add column if not exists subject text,
  add column if not exists template_id uuid references public.communication_templates(id) on delete restrict,
  add column if not exists template_key text,
  add column if not exists template_language text,
  add column if not exists template_version integer,
  add column if not exists audience_criteria jsonb not null default '{}'::jsonb,
  add column if not exists request_hash text,
  add column if not exists deferred_count integer not null default 0,
  add column if not exists invalid_count integer not null default 0,
  add column if not exists processed_count integer not null default 0,
  add column if not exists failed_count integer not null default 0,
  add column if not exists provider_summary jsonb not null default '{}'::jsonb,
  add column if not exists external_simulation_only boolean not null default false,
  add column if not exists submitted_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by_member_id uuid,
  add column if not exists cancellation_reason text;

alter table public.communication_requests
  drop constraint if exists chk_communication_requests_status;

alter table public.communication_requests
  add constraint chk_communication_requests_status check (
    status in (
      'draft', 'submitted', 'queued', 'scheduled', 'published',
      'processing', 'completed', 'partially_completed', 'failed', 'cancelled'
    )
  ),
  add constraint chk_communication_requests_category check (
    category in ('announcement', 'enquiry', 'student', 'fees', 'attendance', 'academic', 'exam', 'website', 'communication')
  ),
  add constraint chk_communication_requests_composition check (composition_mode in ('custom', 'template')),
  add constraint chk_communication_requests_subject check (
    subject is null or (length(btrim(subject)) between 1 and 200 and subject !~ '[\r\n\000]')
  ),
  add constraint chk_communication_requests_criteria check (jsonb_typeof(audience_criteria) = 'object'),
  add constraint chk_communication_requests_provider_summary check (jsonb_typeof(provider_summary) = 'object'),
  add constraint chk_communication_requests_hash check (request_hash is null or request_hash ~ '^[0-9a-f]{64}$'),
  add constraint chk_communication_requests_extra_counts check (
    deferred_count >= 0 and invalid_count >= 0 and processed_count >= 0 and failed_count >= 0
  ),
  add constraint chk_communication_requests_cancel_reason check (
    cancellation_reason is null or length(btrim(cancellation_reason)) between 1 and 500
  ),
  add constraint fk_communication_requests_cancelled_by
    foreign key (institute_id, cancelled_by_member_id) references public.institute_members(institute_id, id) on delete restrict;

create index if not exists idx_communication_requests_institute_type_created
  on public.communication_requests (institute_id, request_type, created_at desc);

-- ============================================================================
-- 2. Extend communication_request_recipients (additive: enquiry + outcomes)
-- ============================================================================
alter table public.communication_request_recipients
  add column if not exists enquiry_id uuid,
  add column if not exists destination_masked text,
  add column if not exists template_id uuid references public.communication_templates(id) on delete restrict,
  add column if not exists rendered_title text,
  add column if not exists rendered_message text,
  add column if not exists processing_status text not null default 'pending',
  add column if not exists processing_reason text,
  add column if not exists processed_at timestamptz,
  add column if not exists notification_id uuid references public.institute_notifications(id) on delete restrict;

alter table public.communication_request_recipients
  drop constraint if exists chk_comm_request_recipients_type,
  drop constraint if exists chk_comm_request_recipients_identity;

alter table public.communication_request_recipients
  add constraint fk_comm_request_recipients_enquiry
    foreign key (institute_id, enquiry_id) references public.student_enquiries(institute_id, id) on delete restrict,
  add constraint chk_comm_request_recipients_type check (
    recipient_type in ('student', 'member', 'guardian', 'enquiry')
  ),
  add constraint chk_comm_request_recipients_identity check (
    (recipient_type = 'student' and student_id is not null and member_id is null and guardian_slot is null and enquiry_id is null)
    or (recipient_type = 'member' and member_id is not null and student_id is null and guardian_slot is null and enquiry_id is null)
    or (recipient_type = 'guardian' and student_id is not null and member_id is null and guardian_slot is not null and guardian_slot >= 0 and destination_hash is not null and enquiry_id is null)
    or (recipient_type = 'enquiry' and enquiry_id is not null and student_id is null and member_id is null and guardian_slot is null)
  ),
  add constraint chk_comm_request_recipients_processing_status check (
    processing_status in ('pending', 'processed', 'deferred', 'suppressed', 'invalid', 'skipped', 'failed', 'cancelled', 'simulated')
  ),
  add constraint chk_comm_request_recipients_rendered_title check (
    rendered_title is null or length(rendered_title) <= 200
  ),
  add constraint chk_comm_request_recipients_rendered_message check (
    rendered_message is null or length(rendered_message) <= 2000
  );

create unique index if not exists uq_comm_request_recipients_enquiry
  on public.communication_request_recipients (request_id, enquiry_id)
  where recipient_type = 'enquiry';
create index if not exists idx_comm_request_recipients_processing
  on public.communication_request_recipients (institute_id, request_id, processing_status);

-- ============================================================================
-- 3. Extend institute_notifications with nullable communication_request_id
-- ============================================================================
alter table public.institute_notifications
  add column if not exists communication_request_id uuid;

alter table public.institute_notifications
  add constraint fk_institute_notification_comm_request
    foreign key (institute_id, communication_request_id) references public.communication_requests(institute_id, id) on delete restrict;

create index if not exists idx_notification_comm_request
  on public.institute_notifications (institute_id, communication_request_id)
  where communication_request_id is not null;

-- ============================================================================
-- 4. Grants & RLS updates
-- ============================================================================
grant update on public.communication_requests to service_role;
grant update on public.communication_request_recipients to service_role;

drop policy if exists communication_requests_staff_read on public.communication_requests;
create policy communication_requests_staff_read on public.communication_requests
  for select to authenticated
  using (
    (request_type = 'announcement' and private.has_institute_permission(institute_id, 'communication.announcements.read'))
    or (request_type <> 'announcement' and private.has_institute_permission(institute_id, 'communication.requests.read'))
  );

-- ============================================================================
-- 5. Atomic submission RPC (service_role only)
-- ============================================================================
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
      'recipient_count', v_existing.recipient_count
    );
  end if;

  insert into public.communication_requests (
    institute_id, request_type, category, composition_mode, status,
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
    p_request->>'status',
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
    v_now
  )
  returning * into v_req;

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

  if p_enqueue_outbox then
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
    'recipient_count', v_inserted_count,
    'outbox_event_id', v_event_id
  );
end;
$$;
revoke all on function public.service_submit_communication_request(uuid, uuid, jsonb, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.service_submit_communication_request(uuid, uuid, jsonb, jsonb, boolean)
  to service_role;

-- ============================================================================
-- 6. Cancellation RPC (service_role only)
-- ============================================================================
create or replace function public.service_cancel_communication_request(
  p_institute_id uuid,
  p_request_id uuid,
  p_actor_member_id uuid,
  p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.communication_requests%rowtype;
  v_cancelled_recipients integer := 0;
begin
  if not exists (
    select 1 from public.institute_members
    where institute_id = p_institute_id and id = p_actor_member_id and status = 'active'
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_req
  from public.communication_requests
  where institute_id = p_institute_id and id = p_request_id
  for update;

  if not found then
    raise exception 'REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_req.request_type = 'announcement' then
    raise exception 'USE_ANNOUNCEMENT_WITHDRAW' using errcode = '23514';
  end if;

  if v_req.status = 'cancelled' then
    return jsonb_build_object(
      'already_cancelled', true,
      'request_id', v_req.id,
      'status', v_req.status,
      'cancelled_at', v_req.cancelled_at
    );
  end if;

  if v_req.status not in ('draft', 'submitted', 'queued', 'scheduled') then
    raise exception 'REQUEST_NOT_CANCELLABLE' using errcode = '23514';
  end if;

  update public.communication_request_recipients
  set processing_status = 'cancelled',
      processing_reason = 'REQUEST_CANCELLED'
  where institute_id = p_institute_id
    and request_id = p_request_id
    and processing_status = 'pending';
  get diagnostics v_cancelled_recipients = row_count;

  update public.communication_requests
  set status = 'cancelled',
      cancelled_at = clock_timestamp(),
      cancelled_by_member_id = p_actor_member_id,
      cancellation_reason = nullif(left(btrim(coalesce(p_reason, '')), 500), '')
  where institute_id = p_institute_id and id = p_request_id
  returning * into v_req;

  return jsonb_build_object(
    'already_cancelled', false,
    'request_id', v_req.id,
    'status', v_req.status,
    'cancelled_at', v_req.cancelled_at,
    'cancelled_recipients', v_cancelled_recipients
  );
end;
$$;
revoke all on function public.service_cancel_communication_request(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.service_cancel_communication_request(uuid, uuid, uuid, text)
  to service_role;

-- ============================================================================
-- 7. Worker handler RPC for communication.request_submitted@1 (service_role only)
-- ============================================================================
create or replace function public.service_handle_communication_request_submitted(
  p_event_id uuid,
  p_worker_id text,
  p_fencing_token bigint
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_req public.communication_requests%rowtype;
  v_rec record;
  v_event_key text;
  v_action jsonb;
  v_notif_id uuid;
  v_now timestamptz := clock_timestamp();
  v_processed integer := 0;
  v_suppressed integer := 0;
  v_invalid integer := 0;
  v_deferred integer := 0;
  v_simulated integer := 0;
  v_failed integer := 0;
  v_total integer := 0;
  v_channel_enabled boolean := true;
  v_category_enabled boolean := true;
  v_pref_channels jsonb;
  v_pref_categories jsonb;
  v_final_status text;
begin
  select * into v_event
  from public.shared_outbox_events
  where id = p_event_id
  for update;

  if not found
     or v_event.status <> 'processing'
     or v_event.event_type <> 'communication.request_submitted'
     or v_event.event_version <> 1
     or v_event.aggregate_type <> 'communication_request'
     or v_event.locked_by <> p_worker_id
     or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= v_now then
    return false;
  end if;

  select * into v_req
  from public.communication_requests
  where institute_id = v_event.institute_id and id = v_event.aggregate_id
  for update;

  if not found then
    raise exception 'COMMUNICATION_REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Respect cancellation (never create notifications for cancelled requests).
  if v_req.status <> 'cancelled' and v_req.status in ('queued', 'submitted', 'processing') then
    update public.communication_requests
    set status = 'processing'
    where institute_id = v_req.institute_id and id = v_req.id;

    select
      coalesce((channels->>'in_app')::boolean, true),
      coalesce((categories->>v_req.category)::boolean, true)
      into v_channel_enabled, v_category_enabled
    from public.communication_settings
    where institute_id = v_req.institute_id;
    if not found then
      v_channel_enabled := true;
      v_category_enabled := true;
    end if;

    v_event_key := 'communication_request:' || v_req.id::text;
    v_action := jsonb_build_object(
      'resource_type', 'communication_request',
      'resource_id', v_req.id,
      'action', 'view'
    );

    -- Process pending eligible in-app recipients (students and institute members only).
    for v_rec in
      select r.id, r.recipient_type, r.student_id, r.member_id, r.rendered_title, r.rendered_message
      from public.communication_request_recipients r
      where r.institute_id = v_req.institute_id
        and r.request_id = v_req.id
        and r.processing_status = 'pending'
        and r.in_app_eligible = true
        and r.recipient_type in ('student', 'member')
      order by r.id
    loop
      if not v_channel_enabled then
        update public.communication_request_recipients
        set processing_status = 'suppressed', processing_reason = 'CHANNEL_DISABLED', processed_at = clock_timestamp()
        where id = v_rec.id;
        continue;
      end if;
      if not v_category_enabled then
        update public.communication_request_recipients
        set processing_status = 'suppressed', processing_reason = 'CATEGORY_DISABLED', processed_at = clock_timestamp()
        where id = v_rec.id;
        continue;
      end if;

      if v_rec.recipient_type = 'student' then
        declare
          v_status text;
          v_auth_id uuid;
          v_prefs jsonb;
        begin
          select status, auth_id, notification_preferences
            into v_status, v_auth_id, v_prefs
          from public.students
          where institute_id = v_req.institute_id and id = v_rec.student_id;

          if not found or v_status <> 'active' or v_auth_id is null then
            update public.communication_request_recipients
            set processing_status = 'invalid', processing_reason = 'RECIPIENT_UNAVAILABLE', processed_at = clock_timestamp()
            where id = v_rec.id;
            continue;
          end if;

          v_pref_channels := coalesce(v_prefs->'communication_v1'->'channels', '{}'::jsonb);
          v_pref_categories := coalesce(v_prefs->'communication_v1'->'categories', '{}'::jsonb);
          if (v_pref_channels->>'in_app') = 'false' or (v_pref_categories->>v_req.category) = 'false' then
            update public.communication_request_recipients
            set processing_status = 'suppressed', processing_reason = 'PREFERENCE_DISABLED', processed_at = clock_timestamp()
            where id = v_rec.id;
            continue;
          end if;

          insert into public.institute_notifications (
            institute_id, communication_request_id, student_id, notification_type,
            title, message, event_key, action_data
          ) values (
            v_req.institute_id, v_req.id, v_rec.student_id, 'communication',
            coalesce(nullif(btrim(v_rec.rendered_title), ''), v_req.title),
            coalesce(nullif(btrim(v_rec.rendered_message), ''), left(btrim(v_req.content), 2000)),
            v_event_key, v_action
          )
          on conflict (institute_id, student_id, event_key) where student_id is not null do nothing
          returning id into v_notif_id;

          if v_notif_id is null then
            select id into v_notif_id
            from public.institute_notifications
            where institute_id = v_req.institute_id and student_id = v_rec.student_id and event_key = v_event_key;
          end if;

          update public.communication_request_recipients
          set processing_status = 'processed', processing_reason = 'DELIVERED_IN_APP',
              notification_id = v_notif_id, processed_at = clock_timestamp()
          where id = v_rec.id;
        end;
      else
        declare
          v_m_status text;
          v_m_auth_id uuid;
          v_m_prefs jsonb;
        begin
          select status, auth_id, notification_preferences
            into v_m_status, v_m_auth_id, v_m_prefs
          from public.institute_members
          where institute_id = v_req.institute_id and id = v_rec.member_id;

          if not found or v_m_status <> 'active' or v_m_auth_id is null then
            update public.communication_request_recipients
            set processing_status = 'invalid', processing_reason = 'RECIPIENT_UNAVAILABLE', processed_at = clock_timestamp()
            where id = v_rec.id;
            continue;
          end if;

          v_pref_channels := coalesce(v_m_prefs->'communication_v1'->'channels', '{}'::jsonb);
          v_pref_categories := coalesce(v_m_prefs->'communication_v1'->'categories', '{}'::jsonb);
          if (v_pref_channels->>'in_app') = 'false' or (v_pref_categories->>v_req.category) = 'false' then
            update public.communication_request_recipients
            set processing_status = 'suppressed', processing_reason = 'PREFERENCE_DISABLED', processed_at = clock_timestamp()
            where id = v_rec.id;
            continue;
          end if;

          insert into public.institute_notifications (
            institute_id, communication_request_id, member_id, notification_type,
            title, message, event_key, action_data
          ) values (
            v_req.institute_id, v_req.id, v_rec.member_id, 'communication',
            coalesce(nullif(btrim(v_rec.rendered_title), ''), v_req.title),
            coalesce(nullif(btrim(v_rec.rendered_message), ''), left(btrim(v_req.content), 2000)),
            v_event_key, v_action
          )
          on conflict (institute_id, member_id, event_key) where member_id is not null do nothing
          returning id into v_notif_id;

          if v_notif_id is null then
            select id into v_notif_id
            from public.institute_notifications
            where institute_id = v_req.institute_id and member_id = v_rec.member_id and event_key = v_event_key;
          end if;

          update public.communication_request_recipients
          set processing_status = 'processed', processing_reason = 'DELIVERED_IN_APP',
              notification_id = v_notif_id, processed_at = clock_timestamp()
          where id = v_rec.id;
        end;
      end if;
    end loop;

    select
      count(*),
      count(*) filter (where processing_status = 'processed'),
      count(*) filter (where processing_status = 'suppressed'),
      count(*) filter (where processing_status = 'invalid'),
      count(*) filter (where processing_status = 'deferred'),
      count(*) filter (where processing_status = 'simulated'),
      count(*) filter (where processing_status = 'failed')
      into v_total, v_processed, v_suppressed, v_invalid, v_deferred, v_simulated, v_failed
    from public.communication_request_recipients
    where institute_id = v_req.institute_id and request_id = v_req.id;

    if v_total > 0 and v_processed = v_total then
      v_final_status := 'completed';
    elsif v_processed > 0 then
      v_final_status := 'partially_completed';
    elsif v_simulated > 0 then
      v_final_status := 'partially_completed';
    else
      v_final_status := 'failed';
    end if;

    update public.communication_requests
    set status = v_final_status,
        processed_count = v_processed,
        suppressed_count = v_suppressed,
        invalid_count = v_invalid,
        deferred_count = v_deferred,
        failed_count = v_failed
    where institute_id = v_req.institute_id and id = v_req.id;
  end if;

  update public.shared_outbox_events
  set status = 'processed',
      locked_by = null,
      locked_until = null,
      processed_at = clock_timestamp(),
      last_error = null
  where id = p_event_id
    and status = 'processing'
    and locked_by = p_worker_id
    and fencing_token = p_fencing_token
    and locked_until > clock_timestamp();

  return found;
end;
$$;
revoke all on function public.service_handle_communication_request_submitted(uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function public.service_handle_communication_request_submitted(uuid, text, bigint)
  to service_role;
