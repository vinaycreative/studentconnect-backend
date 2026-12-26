-- COM-BE-17 physical accounting schema. No balances, allowance values, or purchases are seeded.
insert into public.institute_permissions (key, module, description)
values ('communication.accounting.read', 'communication', 'View monthly communication usage and prepaid credit accounting')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
join public.institute_permissions p on p.key = 'communication.accounting.read'
where r.system_key = 'administrator'
on conflict do nothing;

create table public.communication_usage_periods (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  channel text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  timezone_snapshot text not null,
  subscription_id uuid references public.platform_subscriptions(id) on delete restrict,
  plan_version_id uuid references public.platform_plan_versions(id) on delete restrict,
  included_allowance_limit bigint,
  reserved_units bigint not null default 0,
  consumed_units bigint not null default 0,
  adjustment_metadata jsonb not null default '{}'::jsonb,
  is_test boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint uq_communication_usage_period_tenant_id unique (institute_id, id),
  constraint uq_communication_usage_period_scope unique (institute_id, channel, period_start, is_test),
  constraint chk_communication_usage_period_channel check (channel in ('email', 'sms', 'whatsapp')),
  constraint chk_communication_usage_period_boundary check (period_end > period_start),
  constraint chk_communication_usage_period_timezone check (length(btrim(timezone_snapshot)) between 1 and 128),
  constraint chk_communication_usage_period_limit check (included_allowance_limit is null or included_allowance_limit between 0 and 9007199254740991),
  constraint chk_communication_usage_period_units check (
    reserved_units between 0 and 9007199254740991 and consumed_units between 0 and 9007199254740991
    and (included_allowance_limit is null or reserved_units + consumed_units <= included_allowance_limit)
  ),
  constraint chk_communication_usage_period_adjustment check (jsonb_typeof(adjustment_metadata) = 'object')
);

create index idx_communication_usage_period_current
  on public.communication_usage_periods(institute_id, channel, period_start desc, is_test);
create index idx_communication_usage_period_history
  on public.communication_usage_periods(institute_id, period_end desc, channel);
create trigger trg_communication_usage_period_updated_at before update on public.communication_usage_periods
  for each row execute function private.set_updated_at();

create table public.communication_usage_reservations (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  request_id uuid not null,
  delivery_id uuid not null,
  usage_period_id uuid not null,
  price_id uuid not null references public.communication_prices(id) on delete restrict,
  channel text not null,
  billable_unit text not null,
  currency text not null default 'INR',
  price_micro_paise bigint not null,
  estimated_units bigint not null,
  reserved_allowance_units bigint not null default 0,
  reserved_credit_micro_paise bigint not null default 0,
  settled_units bigint,
  settled_allowance_units bigint,
  settled_credit_micro_paise bigint,
  released_allowance_units bigint not null default 0,
  released_credit_micro_paise bigint not null default 0,
  status text not null default 'reserved',
  is_test boolean not null default false,
  idempotency_key text not null,
  pricing_resolved_at timestamptz not null,
  reserved_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  released_at timestamptz,
  outcome_evidence_reference text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint uq_communication_usage_reservation_tenant_id unique (institute_id, id),
  constraint uq_communication_usage_reservation_delivery unique (institute_id, delivery_id),
  constraint uq_communication_usage_reservation_idempotency unique (institute_id, idempotency_key),
  constraint fk_communication_usage_reservation_request foreign key (institute_id, request_id)
    references public.communication_requests(institute_id, id) on delete restrict,
  constraint fk_communication_usage_reservation_delivery foreign key (institute_id, delivery_id)
    references public.institute_notification_deliveries(institute_id, id) on delete restrict,
  constraint fk_communication_usage_reservation_period foreign key (institute_id, usage_period_id)
    references public.communication_usage_periods(institute_id, id) on delete restrict,
  constraint chk_communication_usage_reservation_channel check (channel in ('email', 'sms', 'whatsapp')),
  constraint chk_communication_usage_reservation_unit check (
    (channel = 'email' and billable_unit = 'email_recipient')
    or (channel = 'sms' and billable_unit = 'sms_segment')
    or (channel = 'whatsapp' and billable_unit = 'whatsapp_message')
  ),
  constraint chk_communication_usage_reservation_amounts check (
    currency = 'INR' and price_micro_paise between 0 and 9007199254740991
    and estimated_units between 0 and 9007199254740991
    and reserved_allowance_units between 0 and estimated_units
    and reserved_credit_micro_paise between 0 and 9007199254740991
    and released_allowance_units between 0 and reserved_allowance_units
    and released_credit_micro_paise between 0 and reserved_credit_micro_paise
    and (settled_units is null or settled_units between 0 and estimated_units)
    and (settled_allowance_units is null or settled_allowance_units between 0 and reserved_allowance_units)
    and (settled_credit_micro_paise is null or settled_credit_micro_paise between 0 and reserved_credit_micro_paise)
  ),
  constraint chk_communication_usage_reservation_status check (status in ('reserved', 'uncertain', 'settled', 'released')),
  constraint chk_communication_usage_reservation_idempotency check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'),
  constraint chk_communication_usage_reservation_evidence check (outcome_evidence_reference is null or length(btrim(outcome_evidence_reference)) between 1 and 500),
  constraint chk_communication_usage_reservation_terminal check (
    (status in ('reserved', 'uncertain') and settled_at is null and released_at is null)
    or (status = 'settled' and settled_at is not null and released_at is null and settled_units is not null)
    or (status = 'released' and released_at is not null and settled_at is null)
  )
);

create index idx_communication_usage_reservation_request on public.communication_usage_reservations(institute_id, request_id, status);
create index idx_communication_usage_reservation_period on public.communication_usage_reservations(institute_id, usage_period_id, status);
create index idx_communication_usage_reservation_status on public.communication_usage_reservations(status, reserved_at);
create index idx_communication_usage_reservation_delivery on public.communication_usage_reservations(institute_id, delivery_id);
create trigger trg_communication_usage_reservation_updated_at before update on public.communication_usage_reservations
  for each row execute function private.set_updated_at();

create table public.communication_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  transaction_type text not null,
  currency text not null default 'INR',
  amount_micro_paise bigint not null,
  available_balance_delta_micro_paise bigint not null,
  reserved_balance_delta_micro_paise bigint not null,
  reservation_id uuid,
  delivery_id uuid,
  request_id uuid,
  related_entry_id uuid,
  idempotency_key text not null,
  reason text not null,
  actor_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  actor_member_id uuid,
  evidence_reference text,
  is_test boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  constraint uq_communication_credit_ledger_tenant_id unique (institute_id, id),
  constraint uq_communication_credit_ledger_idempotency unique (institute_id, is_test, idempotency_key),
  constraint fk_communication_credit_ledger_reservation foreign key (institute_id, reservation_id)
    references public.communication_usage_reservations(institute_id, id) on delete restrict,
  constraint fk_communication_credit_ledger_delivery foreign key (institute_id, delivery_id)
    references public.institute_notification_deliveries(institute_id, id) on delete restrict,
  constraint fk_communication_credit_ledger_request foreign key (institute_id, request_id)
    references public.communication_requests(institute_id, id) on delete restrict,
  constraint fk_communication_credit_ledger_related foreign key (institute_id, related_entry_id)
    references public.communication_credit_ledger(institute_id, id) on delete restrict,
  constraint chk_communication_credit_ledger_type check (
    transaction_type in ('verified_funding', 'test_funding', 'reservation', 'settlement', 'release', 'adjustment', 'compensating_adjustment')
  ),
  constraint chk_communication_credit_ledger_currency check (currency = 'INR'),
  constraint chk_communication_credit_ledger_amount check (
    amount_micro_paise between 0 and 9007199254740991
    and abs(available_balance_delta_micro_paise::numeric) <= 9007199254740991
    and abs(reserved_balance_delta_micro_paise::numeric) <= 9007199254740991
  ),
  constraint chk_communication_credit_ledger_semantics check (
    (transaction_type in ('verified_funding', 'test_funding') and amount_micro_paise > 0
      and available_balance_delta_micro_paise = amount_micro_paise and reserved_balance_delta_micro_paise = 0
      and ((transaction_type = 'test_funding') = is_test))
    or (transaction_type = 'reservation' and amount_micro_paise > 0
      and available_balance_delta_micro_paise = -amount_micro_paise and reserved_balance_delta_micro_paise = amount_micro_paise
      and reservation_id is not null)
    or (transaction_type = 'settlement' and amount_micro_paise >= 0
      and available_balance_delta_micro_paise >= 0 and reserved_balance_delta_micro_paise < 0
      and available_balance_delta_micro_paise + reserved_balance_delta_micro_paise = -amount_micro_paise
      and reservation_id is not null)
    or (transaction_type = 'release' and amount_micro_paise = 0
      and available_balance_delta_micro_paise > 0 and reserved_balance_delta_micro_paise < 0
      and available_balance_delta_micro_paise = -reserved_balance_delta_micro_paise and reservation_id is not null)
    or (transaction_type in ('adjustment', 'compensating_adjustment') and amount_micro_paise > 0)
  ),
  constraint chk_communication_credit_ledger_idempotency check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'),
  constraint chk_communication_credit_ledger_reason check (length(btrim(reason)) between 1 and 500),
  constraint chk_communication_credit_ledger_evidence check (evidence_reference is null or length(btrim(evidence_reference)) between 1 and 500)
);

create index idx_communication_credit_ledger_history on public.communication_credit_ledger(institute_id, is_test, created_at desc, id desc);
create index idx_communication_credit_ledger_reservation on public.communication_credit_ledger(institute_id, reservation_id, created_at);
create index idx_communication_credit_ledger_delivery on public.communication_credit_ledger(institute_id, delivery_id, created_at);

create or replace function private.reject_communication_credit_ledger_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'COMMUNICATION_CREDIT_LEDGER_IMMUTABLE' using errcode = '23514';
end;
$$;
create trigger trg_communication_credit_ledger_immutable
  before update or delete on public.communication_credit_ledger
  for each row execute function private.reject_communication_credit_ledger_mutation();

alter table public.institute_notification_deliveries
  add column reserved_allowance_units bigint,
  add column reserved_credit_micro_paise bigint,
  add column released_allowance_units bigint,
  add column released_credit_micro_paise bigint,
  add column reservation_status text,
  add column reserved_at timestamptz,
  add column settled_at timestamptz,
  add column released_at timestamptz,
  add constraint fk_delivery_usage_reservation foreign key (institute_id, usage_reservation_id)
    references public.communication_usage_reservations(institute_id, id) on delete restrict,
  add constraint chk_delivery_usage_reservation_shape check (
    (usage_reservation_id is null and reserved_allowance_units is null and reserved_credit_micro_paise is null
      and released_allowance_units is null and released_credit_micro_paise is null and reservation_status is null
      and reserved_at is null and settled_at is null and released_at is null)
    or (usage_reservation_id is not null and reserved_allowance_units is not null and reserved_allowance_units >= 0
      and reserved_credit_micro_paise is not null and reserved_credit_micro_paise >= 0
      and released_allowance_units is not null and released_allowance_units between 0 and reserved_allowance_units
      and released_credit_micro_paise is not null and released_credit_micro_paise between 0 and reserved_credit_micro_paise
      and reservation_status in ('reserved', 'uncertain', 'settled', 'released') and reserved_at is not null)
  );

alter table public.communication_usage_periods enable row level security;
alter table public.communication_usage_reservations enable row level security;
alter table public.communication_credit_ledger enable row level security;
revoke all on public.communication_usage_periods, public.communication_usage_reservations, public.communication_credit_ledger from public, anon, authenticated, service_role;
grant select on public.communication_usage_periods, public.communication_usage_reservations, public.communication_credit_ledger to service_role;
