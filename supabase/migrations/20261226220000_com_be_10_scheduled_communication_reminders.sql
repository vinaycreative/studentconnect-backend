-- COM-BE-10 — Scheduled Communication & Reminder Occurrence Framework.
-- Reuses institute_announcements, communication_requests, communication_request_recipients,
-- shared_outbox_events and communication_settings. No generic job queue table created.

-- ============================================================================
-- 1. Extend institute_announcements with atomic scheduler lease & fencing
-- ============================================================================
alter table public.institute_announcements
  add column if not exists execution_locked_until timestamptz,
  add column if not exists execution_locked_by text,
  add column if not exists execution_fencing_token bigint not null default 0;

-- ============================================================================
-- 2. Extend communication_requests with scheduling, revision & lease fields
-- ============================================================================
alter table public.communication_requests
  add column if not exists scheduled_at timestamptz,
  add column if not exists schedule_revision integer not null default 1,
  add column if not exists executed_at timestamptz,
  add column if not exists execution_locked_until timestamptz,
  add column if not exists execution_locked_by text,
  add column if not exists execution_fencing_token bigint not null default 0,
  add column if not exists deferred_until timestamptz;

alter table public.communication_requests
  add constraint chk_communication_requests_schedule_rev check (schedule_revision > 0),
  add constraint chk_communication_requests_scheduled_state check (
    status <> 'scheduled' or scheduled_at is not null
  );

create index if not exists idx_communication_requests_scheduled_due
  on public.communication_requests (status, scheduled_at)
  where status = 'scheduled';

-- ============================================================================
-- 3. communication_reminder_occurrences (tenant-safe deduplication ledger)
-- ============================================================================
create table if not exists public.communication_reminder_occurrences (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  reminder_category text not null,
  resource_type text not null,
  resource_id uuid not null,
  deadline_revision text not null,
  interval_key text not null,
  occurrence_key text not null,
  scheduled_for timestamptz not null,
  status text not null default 'pending',
  reason_code text,
  request_id uuid,
  deferred_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_reminder_occurrences_key unique (institute_id, occurrence_key),
  constraint fk_reminder_occurrences_request
    foreign key (institute_id, request_id) references public.communication_requests(institute_id, id) on delete restrict,
  constraint chk_reminder_occurrences_category check (
    reminder_category in (
      'enquiry_follow_up', 'fee_upcoming', 'fee_overdue',
      'assignment_deadline', 'exam_schedule', 'lecture_upcoming', 'subscription_expiry'
    )
  ),
  constraint chk_reminder_occurrences_status check (
    status in ('pending', 'queued', 'suppressed', 'deferred', 'expired', 'failed')
  ),
  constraint chk_reminder_occurrences_reason check (
    reason_code is null or reason_code ~ '^[A-Z][A-Z0-9_]{0,79}$'
  ),
  constraint chk_reminder_occurrences_occ_key check (
    length(btrim(occurrence_key)) between 1 and 240
  )
);

create index if not exists idx_reminder_occurrences_status_due
  on public.communication_reminder_occurrences (status, scheduled_for)
  where status in ('pending', 'deferred');

create trigger trg_reminder_occurrences_updated_at
  before update on public.communication_reminder_occurrences
  for each row execute function private.set_updated_at();

alter table public.communication_reminder_occurrences enable row level security;
revoke all on public.communication_reminder_occurrences from public, anon, authenticated, service_role;
grant select, insert, update on public.communication_reminder_occurrences to service_role;

-- ============================================================================
-- 4. Atomic claim RPCs (multi-instance safe via FOR UPDATE SKIP LOCKED)
-- ============================================================================
create or replace function public.service_claim_due_scheduled_announcements(
  p_scheduler_id text,
  p_batch_size integer default 20,
  p_lease_seconds integer default 60
) returns table (
  id uuid,
  institute_id uuid,
  revision integer,
  scheduled_at timestamptz,
  created_by uuid,
  updated_by uuid,
  fencing_token bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_limit integer := least(greatest(coalesce(p_batch_size, 20), 1), 200);
  v_lease interval := make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 10), 600));
begin
  return query
  with picked as (
    select a.id
    from public.institute_announcements a
    where a.status = 'scheduled'
      and a.scheduled_at <= v_now
      and (a.execution_locked_until is null or a.execution_locked_until <= v_now)
    order by a.scheduled_at asc, a.id asc
    limit v_limit
    for update skip locked
  )
  update public.institute_announcements a
  set execution_locked_by = p_scheduler_id,
      execution_locked_until = v_now + v_lease,
      execution_fencing_token = a.execution_fencing_token + 1
  from picked
  where a.id = picked.id
  returning a.id, a.institute_id, a.revision, a.scheduled_at, a.created_by, a.updated_by, a.execution_fencing_token;
end;
$$;
revoke all on function public.service_claim_due_scheduled_announcements(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.service_claim_due_scheduled_announcements(text, integer, integer)
  to service_role;

create or replace function public.service_claim_due_scheduled_requests(
  p_scheduler_id text,
  p_batch_size integer default 20,
  p_lease_seconds integer default 60
) returns table (
  id uuid,
  institute_id uuid,
  schedule_revision integer,
  scheduled_at timestamptz,
  deferred_until timestamptz,
  created_by_member_id uuid,
  fencing_token bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_limit integer := least(greatest(coalesce(p_batch_size, 20), 1), 200);
  v_lease interval := make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 10), 600));
begin
  return query
  with picked as (
    select r.id
    from public.communication_requests r
    where r.status = 'scheduled'
      and coalesce(r.deferred_until, r.scheduled_at) <= v_now
      and (r.execution_locked_until is null or r.execution_locked_until <= v_now)
    order by coalesce(r.deferred_until, r.scheduled_at) asc, r.id asc
    limit v_limit
    for update skip locked
  )
  update public.communication_requests r
  set execution_locked_by = p_scheduler_id,
      execution_locked_until = v_now + v_lease,
      execution_fencing_token = r.execution_fencing_token + 1
  from picked
  where r.id = picked.id
  returning r.id, r.institute_id, r.schedule_revision, r.scheduled_at, r.deferred_until, r.created_by_member_id, r.execution_fencing_token;
end;
$$;
revoke all on function public.service_claim_due_scheduled_requests(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.service_claim_due_scheduled_requests(text, integer, integer)
  to service_role;

-- ============================================================================
-- 5. Reschedule & fenced scheduled execution finalization RPCs
-- ============================================================================
create or replace function public.service_reschedule_communication_request(
  p_institute_id uuid,
  p_request_id uuid,
  p_actor_member_id uuid,
  p_expected_schedule_revision integer,
  p_scheduled_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.communication_requests%rowtype;
begin
  if not exists (
    select 1 from public.institute_members
    where institute_id = p_institute_id and id = p_actor_member_id and status = 'active'
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if p_scheduled_at is null or p_scheduled_at <= clock_timestamp() then
    raise exception 'INVALID_SCHEDULE' using errcode = '22023';
  end if;

  select * into v_req
  from public.communication_requests
  where institute_id = p_institute_id and id = p_request_id
  for update;

  if not found then
    raise exception 'REQUEST_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_req.request_type = 'announcement' then
    raise exception 'USE_ANNOUNCEMENT_SCHEDULE' using errcode = '23514';
  end if;

  if v_req.status not in ('draft', 'scheduled') then
    raise exception 'REQUEST_NOT_RESCHEDULABLE' using errcode = '23514';
  end if;

  if p_expected_schedule_revision is not null and v_req.schedule_revision <> p_expected_schedule_revision then
    raise exception 'VERSION_CONFLICT' using errcode = '40001';
  end if;

  update public.communication_requests
  set status = 'scheduled',
      scheduled_at = p_scheduled_at,
      deferred_until = null,
      schedule_revision = schedule_revision + 1,
      execution_locked_by = null,
      execution_locked_until = null
  where institute_id = p_institute_id and id = p_request_id
  returning * into v_req;

  return jsonb_build_object(
    'request_id', v_req.id,
    'status', v_req.status,
    'scheduled_at', v_req.scheduled_at,
    'schedule_revision', v_req.schedule_revision
  );
end;
$$;
revoke all on function public.service_reschedule_communication_request(uuid, uuid, uuid, integer, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_reschedule_communication_request(uuid, uuid, uuid, integer, timestamptz)
  to service_role;

create or replace function public.service_finalize_scheduled_request(
  p_institute_id uuid,
  p_request_id uuid,
  p_scheduler_id text,
  p_fencing_token bigint,
  p_expected_schedule_revision integer,
  p_recipients jsonb,
  p_counts jsonb,
  p_next_status text,
  p_enqueue_outbox boolean default false,
  p_deferred_until timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_req public.communication_requests%rowtype;
  v_now timestamptz := clock_timestamp();
  v_inserted integer := 0;
  v_event_id uuid := null;
begin
  select * into v_req
  from public.communication_requests
  where institute_id = p_institute_id and id = p_request_id
  for update;

  if not found
     or v_req.status <> 'scheduled'
     or v_req.schedule_revision <> p_expected_schedule_revision
     or v_req.execution_locked_by is distinct from p_scheduler_id
     or v_req.execution_fencing_token <> p_fencing_token
     or v_req.execution_locked_until is null
     or v_req.execution_locked_until <= v_now then
    return jsonb_build_object('applied', false, 'reason', 'STALE_SCHEDULE_LEASE');
  end if;

  if p_next_status = 'scheduled' and p_deferred_until is not null then
    update public.communication_requests
    set deferred_until = p_deferred_until,
        execution_locked_by = null,
        execution_locked_until = null
    where institute_id = p_institute_id and id = p_request_id;
    return jsonb_build_object('applied', true, 'status', 'scheduled', 'deferred_until', p_deferred_until);
  end if;

  if jsonb_typeof(p_recipients) = 'array' and jsonb_array_length(p_recipients) > 0 then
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
    get diagnostics v_inserted = row_count;
  end if;

  update public.communication_requests
  set status = p_next_status,
      executed_at = v_now,
      deferred_until = p_deferred_until,
      execution_locked_by = null,
      execution_locked_until = null,
      recipient_count = coalesce((p_counts->>'recipient_count')::integer, recipient_count),
      student_count = coalesce((p_counts->>'student_count')::integer, student_count),
      member_count = coalesce((p_counts->>'member_count')::integer, member_count),
      guardian_count = coalesce((p_counts->>'guardian_count')::integer, guardian_count),
      eligible_in_app_count = coalesce((p_counts->>'eligible_in_app_count')::integer, eligible_in_app_count),
      deferred_count = coalesce((p_counts->>'deferred_count')::integer, deferred_count),
      suppressed_count = coalesce((p_counts->>'suppressed_count')::integer, suppressed_count),
      invalid_count = coalesce((p_counts->>'invalid_count')::integer, invalid_count)
  where institute_id = p_institute_id and id = p_request_id;

  if p_enqueue_outbox then
    select e.event_id into v_event_id
    from private.enqueue_shared_outbox_event(
      p_institute_id,
      'communication.request_submitted',
      'communication_request',
      v_req.id,
      1,
      jsonb_build_object('revision', v_req.schedule_revision, 'source', 'system'),
      'communication.request_submitted:' || v_req.id::text || ':r' || v_req.schedule_revision::text,
      p_deferred_until
    ) as e;
  end if;

  return jsonb_build_object(
    'applied', true,
    'request_id', v_req.id,
    'status', p_next_status,
    'recipient_count', v_inserted,
    'outbox_event_id', v_event_id
  );
end;
$$;
revoke all on function public.service_finalize_scheduled_request(uuid, uuid, text, bigint, integer, jsonb, jsonb, text, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_finalize_scheduled_request(uuid, uuid, text, bigint, integer, jsonb, jsonb, text, boolean, timestamptz)
  to service_role;

-- Update announcement release helper on failure/non-publish so lease releases cleanly.
create or replace function public.service_release_scheduled_announcement(
  p_institute_id uuid,
  p_announcement_id uuid,
  p_scheduler_id text,
  p_fencing_token bigint
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.institute_announcements
  set execution_locked_by = null,
      execution_locked_until = null
  where institute_id = p_institute_id
    and id = p_announcement_id
    and execution_locked_by = p_scheduler_id
    and execution_fencing_token = p_fencing_token;
  return found;
end;
$$;
revoke all on function public.service_release_scheduled_announcement(uuid, uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function public.service_release_scheduled_announcement(uuid, uuid, text, bigint)
  to service_role;
