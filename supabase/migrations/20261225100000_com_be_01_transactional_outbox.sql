create table public.shared_outbox_events (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid references public.institutes(id) on delete restrict,
  event_type text not null,
  aggregate_type text not null,
  aggregate_id uuid not null,
  event_version integer not null default 1,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text not null,
  status text not null default 'pending',
  attempt_count integer not null default 0,
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  locked_by text,
  fencing_token bigint not null default 0,
  last_error text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint uq_shared_outbox_events_tenant_id unique (institute_id, id),
  constraint uq_shared_outbox_events_idempotency_key unique (idempotency_key),
  constraint chk_shared_outbox_events_scope check (
    (event_type like 'platform.%' and institute_id is null)
    or (event_type not like 'platform.%' and institute_id is not null)
  ),
  constraint chk_shared_outbox_events_type check (
    event_type ~ '^(platform\.)?[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,4}$'
  ),
  constraint chk_shared_outbox_events_aggregate_type check (
    aggregate_type ~ '^[a-z][a-z0-9_]{0,63}$'
  ),
  constraint chk_shared_outbox_events_version check (event_version > 0),
  constraint chk_shared_outbox_events_idempotency_key check (
    idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'
  ),
  constraint chk_shared_outbox_events_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint chk_shared_outbox_events_payload_contract check (
    payload - array['revision', 'reason_code', 'source']::text[] = '{}'::jsonb
    and (not (payload ? 'revision') or (
      jsonb_typeof(payload->'revision') = 'number'
      and payload->>'revision' ~ '^[0-9]{1,10}$'
    ))
    and (not (payload ? 'reason_code') or (
      jsonb_typeof(payload->'reason_code') = 'string'
      and payload->>'reason_code' ~ '^[A-Z][A-Z0-9_]{0,79}$'
    ))
    and (not (payload ? 'source') or (
      jsonb_typeof(payload->'source') = 'string'
      and payload->>'source' in ('api', 'website', 'system', 'platform')
    ))
  ),
  constraint chk_shared_outbox_events_status check (status in ('pending', 'processing', 'processed', 'failed')),
  constraint chk_shared_outbox_events_attempt_count check (attempt_count >= 0),
  constraint chk_shared_outbox_events_fencing_token check (fencing_token >= 0),
  constraint chk_shared_outbox_events_error_length check (last_error is null or length(last_error) <= 2000),
  constraint chk_shared_outbox_events_lease check (
    (status = 'processing' and locked_until is not null and locked_by is not null)
    or (status <> 'processing' and locked_until is null and locked_by is null)
  ),
  constraint chk_shared_outbox_events_processed_at check (
    (status = 'processed' and processed_at is not null)
    or (status <> 'processed' and processed_at is null)
  )
);

create index idx_shared_outbox_events_ready
  on public.shared_outbox_events(status, available_at, created_at)
  where status in ('pending', 'failed');
create index idx_shared_outbox_events_expired_lease
  on public.shared_outbox_events(locked_until)
  where status = 'processing';
create index idx_shared_outbox_events_institute_created
  on public.shared_outbox_events(institute_id, created_at desc);
create index idx_shared_outbox_events_aggregate
  on public.shared_outbox_events(aggregate_type, aggregate_id, created_at desc);
create index idx_shared_outbox_events_type_status
  on public.shared_outbox_events(event_type, status);

alter table public.shared_outbox_events enable row level security;
revoke all on public.shared_outbox_events from public, anon, authenticated;
grant select, insert, update, delete on public.shared_outbox_events to service_role;
create policy shared_outbox_events_service_role_all
  on public.shared_outbox_events for all to service_role
  using (true) with check (true);

-- SQL domain functions can call this helper in their own transaction so the
-- business mutation and event capture commit or roll back together.
create or replace function private.enqueue_shared_outbox_event(
  p_institute_id uuid,
  p_event_type text,
  p_aggregate_type text,
  p_aggregate_id uuid,
  p_event_version integer,
  p_payload jsonb,
  p_idempotency_key text,
  p_available_at timestamptz default null
)
returns table (event_id uuid, inserted boolean, event_status text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id uuid;
  v_inserted integer;
  v_existing public.shared_outbox_events%rowtype;
  v_available_at timestamptz := coalesce(p_available_at, transaction_timestamp());
begin
  insert into public.shared_outbox_events (
    institute_id, event_type, aggregate_type, aggregate_id,
    event_version, payload, idempotency_key, available_at
  ) values (
    p_institute_id, p_event_type, p_aggregate_type, p_aggregate_id,
    p_event_version, coalesce(p_payload, '{}'::jsonb), p_idempotency_key, v_available_at
  )
  on conflict (idempotency_key) do nothing
  returning id into v_event_id;

  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    return query select v_event_id, true, 'pending'::text;
    return;
  end if;

  select event.* into v_existing
    from public.shared_outbox_events as event
   where event.idempotency_key = p_idempotency_key
   for update;

  if not found then
    raise exception using errcode = '40001', message = 'OUTBOX_IDEMPOTENCY_RETRY';
  end if;

  if v_existing.institute_id is distinct from p_institute_id
     or v_existing.event_type is distinct from p_event_type
     or v_existing.aggregate_type is distinct from p_aggregate_type
     or v_existing.aggregate_id is distinct from p_aggregate_id
     or v_existing.event_version is distinct from p_event_version
     or v_existing.payload is distinct from coalesce(p_payload, '{}'::jsonb) then
    raise exception using errcode = 'P0001', message = 'OUTBOX_IDEMPOTENCY_CONFLICT';
  end if;

  return query select v_existing.id, false, v_existing.status;
end;
$$;
revoke all on function private.enqueue_shared_outbox_event(uuid, text, text, uuid, integer, jsonb, text, timestamptz)
  from public, anon, authenticated, service_role;

-- This service-only wrapper is useful when event capture itself is the
-- operation. A domain SECURITY DEFINER function calls the private helper
-- directly to include event capture in the business transaction.
create or replace function public.service_publish_outbox_event(
  p_institute_id uuid,
  p_event_type text,
  p_aggregate_type text,
  p_aggregate_id uuid,
  p_event_version integer,
  p_payload jsonb,
  p_idempotency_key text,
  p_available_at timestamptz default null
)
returns table (event_id uuid, inserted boolean, event_status text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_SERVICE_ROLE_REQUIRED';
  end if;

  return query
    select * from private.enqueue_shared_outbox_event(
      p_institute_id, p_event_type, p_aggregate_type, p_aggregate_id,
      p_event_version, p_payload, p_idempotency_key, p_available_at
    );
end;
$$;
revoke all on function public.service_publish_outbox_event(uuid, text, text, uuid, integer, jsonb, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_publish_outbox_event(uuid, text, text, uuid, integer, jsonb, text, timestamptz)
  to service_role;
