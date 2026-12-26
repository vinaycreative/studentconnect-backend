-- COM-BE-11 — External Delivery Queue, Delivery Attempts, Retries & Uncertain Recovery.
-- Reuses institutes, communication_requests, communication_request_recipients,
-- institute_notifications, institute_announcements, communication_provider_configs,
-- communication_sender_identities, communication_templates and communication_template_approvals.
-- No real external dispatch or financial ledger mutations are enabled here.

insert into public.institute_permissions (key, module, description) values
  ('communication.deliveries.read', 'communication', 'View external delivery status, masked destinations, uncertain outcomes and attempt history'),
  ('communication.deliveries.manage', 'communication', 'Retry eligible failed deliveries and cancel unprocessed deliveries')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in ('communication.deliveries.read', 'communication.deliveries.manage')
on conflict do nothing;

-- ============================================================================
-- 1. institute_notification_deliveries (durable per-destination/channel queue)
-- ============================================================================
create table public.institute_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  request_id uuid,
  request_recipient_id uuid,
  notification_id uuid references public.institute_notifications(id) on delete restrict,
  announcement_id uuid,
  recipient_type text not null,
  student_id uuid,
  member_id uuid,
  guardian_slot integer,
  enquiry_id uuid,
  channel text not null,
  destination_hash text not null,
  destination_masked text not null,
  -- Server-only normalized destination snapshot; never exposed directly to authenticated clients.
  destination_snapshot text not null,
  provider_config_id uuid references public.communication_provider_configs(id) on delete restrict,
  provider text not null,
  provider_ownership_model text not null,
  sender_identity_id uuid references public.communication_sender_identities(id) on delete restrict,
  template_id uuid references public.communication_templates(id) on delete restrict,
  template_approval_id uuid references public.communication_template_approvals(id) on delete restrict,
  rendered_subject text,
  rendered_content jsonb not null default '{}'::jsonb,
  is_simulated boolean not null default false,
  -- Reserved immutable pricing & reservation snapshot fields for COM-BE-16/17 (unused in COM-BE-11).
  price_id uuid,
  billable_unit text,
  currency text,
  price_micro_paise bigint,
  estimated_units integer,
  settled_units integer,
  settled_amount_micro_paise bigint,
  usage_reservation_id uuid,
  idempotency_key text not null,
  status text not null default 'queued',
  next_attempt_at timestamptz not null default now(),
  attempt_count integer not null default 0,
  max_attempts integer not null default 3,
  locked_by text,
  locked_until timestamptz,
  fencing_token bigint not null default 0,
  provider_message_id text,
  last_error_code text,
  last_error_message text,
  accepted_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by_member_id uuid,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_notification_deliveries_tenant_id unique (institute_id, id),
  constraint uq_notification_deliveries_idempotency unique (institute_id, idempotency_key),
  constraint fk_deliveries_request
    foreign key (institute_id, request_id) references public.communication_requests(institute_id, id) on delete restrict,
  constraint fk_deliveries_request_recipient
    foreign key (institute_id, request_recipient_id) references public.communication_request_recipients(institute_id, id) on delete restrict,
  constraint fk_deliveries_announcement
    foreign key (institute_id, announcement_id) references public.institute_announcements(institute_id, id) on delete restrict,
  constraint fk_deliveries_student
    foreign key (institute_id, student_id) references public.students(institute_id, id) on delete restrict,
  constraint fk_deliveries_member
    foreign key (institute_id, member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_deliveries_enquiry
    foreign key (institute_id, enquiry_id) references public.student_enquiries(institute_id, id) on delete restrict,
  constraint fk_deliveries_cancelled_by
    foreign key (institute_id, cancelled_by_member_id) references public.institute_members(institute_id, id) on delete restrict,

  constraint chk_deliveries_recipient_type check (recipient_type in ('student', 'member', 'guardian', 'enquiry')),
  constraint chk_deliveries_channel check (channel in ('email', 'sms', 'whatsapp')),
  constraint chk_deliveries_provider check (provider in ('smtp', 'ses', 'msg91', 'meta_cloud')),
  constraint chk_deliveries_ownership check (provider_ownership_model in ('managed', 'institute')),
  constraint chk_deliveries_dest_hash check (destination_hash ~ '^[0-9a-f]{64}$'),
  constraint chk_deliveries_status check (
    status in (
      'queued', 'processing', 'deferred', 'retry_scheduled',
      'provider_accepted', 'delivered', 'failed', 'suppressed',
      'cancelled', 'uncertain'
    )
  ),
  constraint chk_deliveries_attempts check (attempt_count >= 0 and max_attempts between 1 and 20),
  constraint chk_deliveries_fencing check (fencing_token >= 0),
  constraint chk_deliveries_idempotency check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'),
  constraint chk_deliveries_content_obj check (jsonb_typeof(rendered_content) = 'object'),
  constraint chk_deliveries_accepted_ts check (status <> 'provider_accepted' or accepted_at is not null),
  constraint chk_deliveries_delivered_ts check (status <> 'delivered' or delivered_at is not null),
  constraint chk_deliveries_error_msg check (last_error_message is null or length(last_error_message) <= 500),
  constraint chk_deliveries_cancel_reason check (cancellation_reason is null or length(btrim(cancellation_reason)) between 1 and 500),
  constraint chk_deliveries_billing_nonneg check (
    (price_micro_paise is null or price_micro_paise >= 0)
    and (estimated_units is null or estimated_units >= 0)
    and (settled_units is null or settled_units >= 0)
    and (settled_amount_micro_paise is null or settled_amount_micro_paise >= 0)
  )
);

create index idx_deliveries_due
  on public.institute_notification_deliveries (status, next_attempt_at, id)
  where status in ('queued', 'deferred', 'retry_scheduled');
create index idx_deliveries_stale_lease
  on public.institute_notification_deliveries (locked_until)
  where status = 'processing';
create index idx_deliveries_request_status
  on public.institute_notification_deliveries (institute_id, request_id, status)
  where request_id is not null;
create index idx_deliveries_institute_created
  on public.institute_notification_deliveries (institute_id, created_at desc, id desc);
create index idx_deliveries_provider_msg
  on public.institute_notification_deliveries (provider, provider_message_id)
  where provider_message_id is not null;

create trigger trg_notification_deliveries_updated_at
  before update on public.institute_notification_deliveries
  for each row execute function private.set_updated_at();

-- ============================================================================
-- 2. communication_delivery_attempts (append-only provider attempt history)
-- ============================================================================
create table public.communication_delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  delivery_id uuid not null,
  attempt_number integer not null,
  provider_config_id uuid references public.communication_provider_configs(id) on delete restrict,
  provider text not null,
  worker_id text not null,
  fencing_token bigint not null,
  status text not null default 'started',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  request_correlation_id text not null,
  provider_message_id text,
  safe_response_meta jsonb not null default '{}'::jsonb,
  error_code text,
  error_message text,
  retryable boolean,
  uncertain boolean not null default false,
  next_retry_at timestamptz,
  is_simulated boolean not null default false,
  created_at timestamptz not null default now(),

  constraint fk_delivery_attempts_delivery
    foreign key (institute_id, delivery_id) references public.institute_notification_deliveries(institute_id, id) on delete restrict,
  constraint uq_delivery_attempts_number unique (delivery_id, attempt_number),
  constraint chk_delivery_attempts_number check (attempt_number > 0),
  constraint chk_delivery_attempts_status check (
    status in (
      'started', 'accepted', 'delivered', 'retryable_failed',
      'permanent_failed', 'rate_limited', 'config_failed', 'uncertain'
    )
  ),
  constraint chk_delivery_attempts_meta check (jsonb_typeof(safe_response_meta) = 'object'),
  constraint chk_delivery_attempts_error_msg check (error_message is null or length(error_message) <= 500)
);

create index idx_delivery_attempts_delivery
  on public.communication_delivery_attempts (institute_id, delivery_id, attempt_number asc);

create or replace function private.protect_delivery_attempt()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'DELIVERY_ATTEMPT_DELETE_FORBIDDEN' using errcode = '23514';
  end if;
  -- Historical completed attempts are immutable.
  if old.status <> 'started' then
    raise exception 'DELIVERY_ATTEMPT_IMMUTABLE' using errcode = '23514';
  end if;
  if new.delivery_id is distinct from old.delivery_id
     or new.institute_id is distinct from old.institute_id
     or new.attempt_number is distinct from old.attempt_number
     or new.request_correlation_id is distinct from old.request_correlation_id
     or new.fencing_token is distinct from old.fencing_token then
    raise exception 'DELIVERY_ATTEMPT_IDENTITY_IMMUTABLE' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.protect_delivery_attempt() from public, anon, authenticated;

create trigger trg_protect_delivery_attempt
  before update or delete on public.communication_delivery_attempts
  for each row execute function private.protect_delivery_attempt();

-- ============================================================================
-- 3. RLS & privileges (strictly service_role only; API returns masked views)
-- ============================================================================
alter table public.institute_notification_deliveries enable row level security;
alter table public.communication_delivery_attempts enable row level security;

revoke all on public.institute_notification_deliveries from public, anon, authenticated, service_role;
revoke all on public.communication_delivery_attempts from public, anon, authenticated, service_role;

grant select, insert, update on public.institute_notification_deliveries to service_role;
grant select, insert, update on public.communication_delivery_attempts to service_role;

-- ============================================================================
-- 4. Atomic queue claim, attempt, completion, recovery, cancel & retry RPCs
-- ============================================================================
create or replace function public.service_claim_due_deliveries(
  p_worker_id text,
  p_batch_size integer default 20,
  p_lease_seconds integer default 60,
  p_only_simulated boolean default true
) returns table (
  id uuid,
  institute_id uuid,
  request_id uuid,
  channel text,
  provider text,
  provider_config_id uuid,
  provider_ownership_model text,
  sender_identity_id uuid,
  template_id uuid,
  template_approval_id uuid,
  recipient_type text,
  student_id uuid,
  member_id uuid,
  guardian_slot integer,
  enquiry_id uuid,
  destination_snapshot text,
  destination_masked text,
  rendered_subject text,
  rendered_content jsonb,
  is_simulated boolean,
  attempt_count integer,
  max_attempts integer,
  fencing_token bigint,
  idempotency_key text
)
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_limit integer := least(greatest(coalesce(p_batch_size, 20), 1), 200);
  v_lease interval := make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 10), 600));
begin
  return query
  with picked as (
    select d.id
    from public.institute_notification_deliveries d
    where d.status in ('queued', 'deferred', 'retry_scheduled')
      and d.next_attempt_at <= v_now
      and (not p_only_simulated or d.is_simulated = true)
    order by d.next_attempt_at asc, d.created_at asc, d.id asc
    limit v_limit
    for update skip locked
  )
  update public.institute_notification_deliveries d
  set status = 'processing',
      locked_by = p_worker_id,
      locked_until = v_now + v_lease,
      fencing_token = d.fencing_token + 1
  from picked
  where d.id = picked.id
  returning d.id, d.institute_id, d.request_id, d.channel, d.provider, d.provider_config_id,
    d.provider_ownership_model, d.sender_identity_id, d.template_id, d.template_approval_id,
    d.recipient_type, d.student_id, d.member_id, d.guardian_slot, d.enquiry_id,
    d.destination_snapshot, d.destination_masked, d.rendered_subject, d.rendered_content,
    d.is_simulated, d.attempt_count, d.max_attempts, d.fencing_token, d.idempotency_key;
end;
$$;
revoke all on function public.service_claim_due_deliveries(text, integer, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.service_claim_due_deliveries(text, integer, integer, boolean)
  to service_role;

create or replace function public.service_start_delivery_attempt(
  p_delivery_id uuid,
  p_worker_id text,
  p_fencing_token bigint,
  p_correlation_id text,
  p_is_simulated boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_del public.institute_notification_deliveries%rowtype;
  v_attempt_id uuid;
  v_attempt_num integer;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_del
  from public.institute_notification_deliveries
  where id = p_delivery_id
  for update;

  if not found
     or v_del.status <> 'processing'
     or v_del.locked_by is distinct from p_worker_id
     or v_del.fencing_token <> p_fencing_token
     or v_del.locked_until is null
     or v_del.locked_until <= v_now then
    return jsonb_build_object('started', false, 'reason', 'STALE_DELIVERY_LEASE');
  end if;

  v_attempt_num := v_del.attempt_count + 1;

  update public.institute_notification_deliveries
  set attempt_count = v_attempt_num
  where id = p_delivery_id;

  insert into public.communication_delivery_attempts (
    institute_id, delivery_id, attempt_number, provider_config_id, provider,
    worker_id, fencing_token, status, request_correlation_id, is_simulated
  ) values (
    v_del.institute_id, v_del.id, v_attempt_num, v_del.provider_config_id, v_del.provider,
    p_worker_id, p_fencing_token, 'started', p_correlation_id, p_is_simulated
  )
  returning id into v_attempt_id;

  return jsonb_build_object(
    'started', true,
    'attempt_id', v_attempt_id,
    'attempt_number', v_attempt_num
  );
end;
$$;
revoke all on function public.service_start_delivery_attempt(uuid, text, bigint, text, boolean)
  from public, anon, authenticated;
grant execute on function public.service_start_delivery_attempt(uuid, text, bigint, text, boolean)
  to service_role;

create or replace function public.service_finish_delivery_attempt(
  p_delivery_id uuid,
  p_attempt_id uuid,
  p_worker_id text,
  p_fencing_token bigint,
  p_attempt_status text,
  p_delivery_status text,
  p_provider_message_id text default null,
  p_error_code text default null,
  p_error_message text default null,
  p_safe_meta jsonb default '{}'::jsonb,
  p_retryable boolean default false,
  p_uncertain boolean default false,
  p_next_retry_at timestamptz default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_del public.institute_notification_deliveries%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_del
  from public.institute_notification_deliveries
  where id = p_delivery_id
  for update;

  if not found
     or v_del.status <> 'processing'
     or v_del.locked_by is distinct from p_worker_id
     or v_del.fencing_token <> p_fencing_token then
    return false;
  end if;

  update public.communication_delivery_attempts
  set status = p_attempt_status,
      completed_at = v_now,
      provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
      safe_response_meta = coalesce(p_safe_meta, '{}'::jsonb),
      error_code = nullif(btrim(p_error_code), ''),
      error_message = nullif(left(btrim(coalesce(p_error_message, '')), 500), ''),
      retryable = p_retryable,
      uncertain = p_uncertain,
      next_retry_at = p_next_retry_at
  where id = p_attempt_id
    and delivery_id = p_delivery_id
    and status = 'started';

  update public.institute_notification_deliveries
  set status = p_delivery_status,
      locked_by = null,
      locked_until = null,
      provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
      last_error_code = case when p_delivery_status in ('provider_accepted', 'delivered') then null else nullif(btrim(p_error_code), '') end,
      last_error_message = case when p_delivery_status in ('provider_accepted', 'delivered') then null else nullif(left(btrim(coalesce(p_error_message, '')), 500), '') end,
      accepted_at = case when p_delivery_status in ('provider_accepted', 'delivered') then coalesce(accepted_at, v_now) else accepted_at end,
      delivered_at = case when p_delivery_status = 'delivered' then coalesce(delivered_at, v_now) else delivered_at end,
      next_attempt_at = coalesce(p_next_retry_at, next_attempt_at)
  where id = p_delivery_id;

  return true;
end;
$$;
revoke all on function public.service_finish_delivery_attempt(uuid, uuid, text, bigint, text, text, text, text, text, jsonb, boolean, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_finish_delivery_attempt(uuid, uuid, text, bigint, text, text, text, text, text, jsonb, boolean, boolean, timestamptz)
  to service_role;

create or replace function public.service_defer_or_suppress_delivery(
  p_delivery_id uuid,
  p_worker_id text,
  p_fencing_token bigint,
  p_next_status text,
  p_reason_code text,
  p_next_attempt_at timestamptz default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_next_status not in ('deferred', 'suppressed', 'cancelled', 'failed') then
    raise exception 'INVALID_STATUS' using errcode = '22023';
  end if;
  update public.institute_notification_deliveries
  set status = p_next_status,
      locked_by = null,
      locked_until = null,
      last_error_code = p_reason_code,
      next_attempt_at = coalesce(p_next_attempt_at, next_attempt_at)
  where id = p_delivery_id
    and status = 'processing'
    and locked_by = p_worker_id
    and fencing_token = p_fencing_token;
  return found;
end;
$$;
revoke all on function public.service_defer_or_suppress_delivery(uuid, text, bigint, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_defer_or_suppress_delivery(uuid, text, bigint, text, text, timestamptz)
  to service_role;

-- Safe crash recovery:
--   - Expired lease with NO started attempt -> reclaim to 'queued'.
--   - Expired lease WITH a started attempt -> transition to 'uncertain' (never blind retry!).
create or replace function public.service_recover_stale_deliveries(
  p_batch_size integer default 50
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_requeued integer := 0;
  v_uncertain integer := 0;
  v_rec record;
  v_has_started boolean;
begin
  for v_rec in
    select d.id
    from public.institute_notification_deliveries d
    where d.status = 'processing'
      and d.locked_until is not null
      and d.locked_until <= v_now
    order by d.locked_until asc, d.id asc
    limit least(greatest(coalesce(p_batch_size, 50), 1), 200)
    for update skip locked
  loop
    select exists (
      select 1 from public.communication_delivery_attempts a
      where a.delivery_id = v_rec.id and a.status = 'started'
    ) into v_has_started;

    if v_has_started then
      update public.communication_delivery_attempts
      set status = 'uncertain',
          completed_at = v_now,
          error_code = 'WORKER_CRASH_UNKNOWN_OUTCOME',
          error_message = 'Worker lease expired after provider attempt started; manual reconciliation required',
          uncertain = true,
          retryable = false
      where delivery_id = v_rec.id and status = 'started';

      update public.institute_notification_deliveries
      set status = 'uncertain',
          locked_by = null,
          locked_until = null,
          last_error_code = 'WORKER_CRASH_UNKNOWN_OUTCOME',
          last_error_message = 'Worker lease expired after provider attempt started'
      where id = v_rec.id;
      v_uncertain := v_uncertain + 1;
    else
      update public.institute_notification_deliveries
      set status = 'queued',
          locked_by = null,
          locked_until = null,
          next_attempt_at = v_now
      where id = v_rec.id;
      v_requeued := v_requeued + 1;
    end if;
  end loop;

  return jsonb_build_object('requeued', v_requeued, 'marked_uncertain', v_uncertain);
end;
$$;
revoke all on function public.service_recover_stale_deliveries(integer)
  from public, anon, authenticated;
grant execute on function public.service_recover_stale_deliveries(integer)
  to service_role;

create or replace function public.service_cancel_delivery(
  p_institute_id uuid,
  p_delivery_id uuid,
  p_actor_member_id uuid,
  p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_del public.institute_notification_deliveries%rowtype;
begin
  if not exists (
    select 1 from public.institute_members
    where institute_id = p_institute_id and id = p_actor_member_id and status = 'active'
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_del
  from public.institute_notification_deliveries
  where institute_id = p_institute_id and id = p_delivery_id
  for update;

  if not found then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_del.status = 'cancelled' then
    return jsonb_build_object('already_cancelled', true, 'delivery_id', v_del.id, 'status', v_del.status);
  end if;
  if v_del.status not in ('queued', 'deferred', 'retry_scheduled') then
    raise exception 'DELIVERY_NOT_CANCELLABLE' using errcode = '23514';
  end if;

  update public.institute_notification_deliveries
  set status = 'cancelled',
      cancelled_at = clock_timestamp(),
      cancelled_by_member_id = p_actor_member_id,
      cancellation_reason = nullif(left(btrim(coalesce(p_reason, '')), 500), ''),
      locked_by = null,
      locked_until = null
  where id = v_del.id;

  return jsonb_build_object('already_cancelled', false, 'delivery_id', v_del.id, 'status', 'cancelled');
end;
$$;
revoke all on function public.service_cancel_delivery(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.service_cancel_delivery(uuid, uuid, uuid, text)
  to service_role;

create or replace function public.service_manual_retry_delivery(
  p_institute_id uuid,
  p_delivery_id uuid,
  p_actor_member_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_del public.institute_notification_deliveries%rowtype;
begin
  if not exists (
    select 1 from public.institute_members
    where institute_id = p_institute_id and id = p_actor_member_id and status = 'active'
  ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_del
  from public.institute_notification_deliveries
  where institute_id = p_institute_id and id = p_delivery_id
  for update;

  if not found then raise exception 'DELIVERY_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_del.status = 'uncertain' then
    raise exception 'UNCERTAIN_DELIVERY_NOT_RETRYABLE' using errcode = '23514';
  end if;
  if v_del.status <> 'failed' then
    raise exception 'DELIVERY_NOT_RETRYABLE' using errcode = '23514';
  end if;
  if v_del.last_error_code in ('INVALID_DESTINATION', 'CONSENT_REVOKED', 'CONSENT_MISSING', 'OPTED_OUT', 'UNSUPPORTED_CHANNEL') then
    raise exception 'PERMANENT_FAILURE_NOT_RETRYABLE' using errcode = '23514';
  end if;

  update public.institute_notification_deliveries
  set status = 'retry_scheduled',
      next_attempt_at = clock_timestamp(),
      max_attempts = greatest(max_attempts, attempt_count + 1)
  where id = v_del.id;

  return jsonb_build_object('delivery_id', v_del.id, 'status', 'retry_scheduled', 'attempt_count', v_del.attempt_count);
end;
$$;
revoke all on function public.service_manual_retry_delivery(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.service_manual_retry_delivery(uuid, uuid, uuid)
  to service_role;
