-- COM-BE-16: shared plan entitlements and versioned, exact communication pricing.
-- No production plan values or commercial rates are seeded by this migration.

insert into public.platform_features (key, name, description, feature_type, entitlement_scope, unit, status)
values
  ('communication.email.enabled', 'Email communication', 'Allows email communication workflows.', 'boolean', 'owner', null, 'active'),
  ('communication.sms.enabled', 'SMS communication', 'Allows SMS communication workflows.', 'boolean', 'owner', null, 'active'),
  ('communication.whatsapp.enabled', 'WhatsApp communication', 'Allows WhatsApp communication workflows.', 'boolean', 'owner', null, 'active'),
  ('communication.email.managed_provider', 'Managed email provider', 'Allows StudentConnect-managed email provider accounts.', 'boolean', 'owner', null, 'active'),
  ('communication.sms.managed_provider', 'Managed SMS provider', 'Allows StudentConnect-managed SMS provider accounts.', 'boolean', 'owner', null, 'active'),
  ('communication.whatsapp.managed_provider', 'Managed WhatsApp provider', 'Allows StudentConnect-managed WhatsApp provider accounts.', 'boolean', 'owner', null, 'active'),
  ('communication.email.institute_provider', 'Institute-owned email provider', 'Allows institute-owned email provider accounts.', 'boolean', 'owner', null, 'active'),
  ('communication.sms.institute_provider', 'Institute-owned SMS provider', 'Allows institute-owned SMS provider accounts.', 'boolean', 'owner', null, 'active'),
  ('communication.whatsapp.institute_provider', 'Institute-owned WhatsApp provider', 'Allows institute-owned WhatsApp provider accounts.', 'boolean', 'owner', null, 'active'),
  ('communication.email.monthly_allowance', 'Included monthly email units', 'Configured included email recipient units per institute-local calendar month.', 'limit', 'institute', 'email_recipient', 'active'),
  ('communication.sms.monthly_allowance', 'Included monthly SMS segments', 'Configured included SMS segment units per institute-local calendar month.', 'limit', 'institute', 'sms_segment', 'active'),
  ('communication.whatsapp.monthly_allowance', 'Included monthly WhatsApp units', 'Configured included WhatsApp template-message units per institute-local calendar month.', 'limit', 'institute', 'whatsapp_message', 'active'),
  ('communication.prepaid_credits.enabled', 'Prepaid communication credits', 'Allows use of separately accounted prepaid communication credits.', 'boolean', 'owner', null, 'active')
on conflict (key) do nothing;

create table public.communication_prices (
  id uuid primary key default gen_random_uuid(),
  channel text not null,
  provider text not null,
  provider_ownership_model text not null,
  destination_scope text not null default 'GLOBAL',
  category text not null default 'standard',
  billable_unit text not null,
  version integer not null,
  currency text not null default 'INR',
  provider_cost_micro_units bigint,
  provider_cost_currency text,
  selling_price_micro_paise bigint,
  effective_from timestamptz not null,
  effective_to timestamptz,
  status text not null default 'active',
  created_by_platform_auth_id uuid not null references public.platform_auth(id) on delete restrict,
  retired_by_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  retired_at timestamptz,
  retirement_reason text,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint chk_communication_prices_channel_provider check (
    (channel = 'email' and provider in ('resend', 'smtp'))
    or (channel = 'sms' and provider = 'msg91')
    or (channel = 'whatsapp' and provider in ('msg91', 'meta_cloud'))
  ),
  constraint chk_communication_prices_ownership check (provider_ownership_model in ('managed', 'institute')),
  constraint chk_communication_prices_country_scope check (destination_scope = 'GLOBAL' or destination_scope ~ '^[A-Z]{2}$'),
  constraint chk_communication_prices_category check (category ~ '^[a-z][a-z0-9_]{0,39}$'),
  constraint chk_communication_prices_billable_unit check (
    (channel = 'email' and billable_unit = 'email_recipient')
    or (channel = 'sms' and billable_unit = 'sms_segment')
    or (channel = 'whatsapp' and billable_unit = 'whatsapp_message')
  ),
  constraint chk_communication_prices_version check (version > 0),
  constraint chk_communication_prices_currency check (currency = 'INR'),
  constraint chk_communication_prices_cost check (
    (provider_cost_micro_units is null and provider_cost_currency is null)
    or (provider_cost_micro_units >= 0 and provider_cost_currency is not null and provider_cost_currency ~ '^[A-Z]{3}$')
  ),
  constraint chk_communication_prices_selling check (
    (provider_ownership_model = 'managed' and selling_price_micro_paise is not null and selling_price_micro_paise >= 0)
    or (provider_ownership_model = 'institute' and selling_price_micro_paise is null)
  ),
  constraint chk_communication_prices_effective_period check (effective_to is null or effective_to > effective_from),
  constraint chk_communication_prices_status check (status in ('active', 'scheduled', 'retired')),
  constraint chk_communication_prices_retirement check (
    (status = 'retired' and retired_at is not null and retired_by_platform_auth_id is not null and retirement_reason is not null)
    or (status <> 'retired' and retired_at is null and retired_by_platform_auth_id is null and retirement_reason is null)
  ),
  constraint uq_communication_prices_scope_version unique
    (channel, provider, provider_ownership_model, destination_scope, category, billable_unit, version)
);

alter table public.communication_prices enable row level security;
revoke all on public.communication_prices from public, anon, authenticated, service_role;
grant select, insert, update on public.communication_prices to service_role;

alter table public.communication_prices
  add constraint ex_communication_prices_effective_scope
  exclude using gist (
    channel with =,
    provider with =,
    provider_ownership_model with =,
    destination_scope with =,
    category with =,
    billable_unit with =,
    currency with =,
    tstzrange(effective_from, effective_to, '[)') with &&
  ) where (status in ('active', 'scheduled'));

create index idx_communication_prices_lookup
  on public.communication_prices(channel, provider, provider_ownership_model, destination_scope, category, billable_unit, effective_from desc)
  where status in ('active', 'scheduled');
create index idx_communication_prices_history
  on public.communication_prices(channel, provider, created_at desc, version desc);
create trigger trg_communication_prices_updated_at before update on public.communication_prices
  for each row execute function private.set_updated_at();

create or replace function private.protect_communication_price_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.channel, new.provider, new.provider_ownership_model, new.destination_scope, new.category, new.billable_unit,
      new.version, new.currency, new.provider_cost_micro_units, new.provider_cost_currency, new.selling_price_micro_paise,
      new.effective_from, new.created_by_platform_auth_id, new.created_at)
     is distinct from
     (old.channel, old.provider, old.provider_ownership_model, old.destination_scope, old.category, old.billable_unit,
      old.version, old.currency, old.provider_cost_micro_units, old.provider_cost_currency, old.selling_price_micro_paise,
      old.effective_from, old.created_by_platform_auth_id, old.created_at) then
    raise exception 'COMMUNICATION_PRICE_VERSION_IMMUTABLE' using errcode = '23514';
  end if;
  if old.status = 'retired' then raise exception 'COMMUNICATION_PRICE_VERSION_IMMUTABLE' using errcode = '23514'; end if;
  if new.status not in (old.status, 'retired') then raise exception 'COMMUNICATION_PRICE_TRANSITION_INVALID' using errcode = '23514'; end if;
  if new.status = 'retired' and (new.retired_at is null or new.retired_by_platform_auth_id is null or new.retirement_reason is null) then
    raise exception 'COMMUNICATION_PRICE_RETIREMENT_REQUIRED' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger trg_protect_communication_price_version before update on public.communication_prices
  for each row execute function private.protect_communication_price_version();

create or replace function public.service_create_communication_price(
  p_actor_platform_auth_id uuid,
  p_channel text,
  p_provider text,
  p_provider_ownership_model text,
  p_destination_scope text,
  p_category text,
  p_billable_unit text,
  p_currency text,
  p_provider_cost_micro_units bigint,
  p_provider_cost_currency text,
  p_selling_price_micro_paise bigint,
  p_effective_from timestamptz,
  p_effective_to timestamptz
) returns public.communication_prices
language plpgsql security definer set search_path = '' as $$
declare
  v_scope text;
  v_version integer;
  v_price public.communication_prices%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'COMMUNICATION_PRICE_SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if not exists (select 1 from public.platform_auth where id = p_actor_platform_auth_id and status = 'active') then
    raise exception 'COMMUNICATION_PRICE_ACTOR_INVALID' using errcode = '42501';
  end if;
  v_scope := concat_ws('|', p_channel, p_provider, p_provider_ownership_model, p_destination_scope, p_category, p_billable_unit, p_currency);
  perform pg_advisory_xact_lock(hashtextextended(v_scope, 0));
  select coalesce(max(version), 0) + 1 into v_version from public.communication_prices
   where channel = p_channel and provider = p_provider and provider_ownership_model = p_provider_ownership_model
     and destination_scope = p_destination_scope and category = p_category and billable_unit = p_billable_unit and currency = p_currency;
  insert into public.communication_prices (
    channel, provider, provider_ownership_model, destination_scope, category, billable_unit, version, currency,
    provider_cost_micro_units, provider_cost_currency, selling_price_micro_paise, effective_from, effective_to,
    status, created_by_platform_auth_id
  ) values (
    p_channel, p_provider, p_provider_ownership_model, p_destination_scope, p_category, p_billable_unit, v_version, p_currency,
    p_provider_cost_micro_units, p_provider_cost_currency, p_selling_price_micro_paise, p_effective_from, p_effective_to,
    case when p_effective_from > clock_timestamp() then 'scheduled' else 'active' end, p_actor_platform_auth_id
  ) returning * into v_price;
  return v_price;
end;
$$;
revoke all on function public.service_create_communication_price(uuid,text,text,text,text,text,text,text,bigint,text,bigint,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.service_create_communication_price(uuid,text,text,text,text,text,text,text,bigint,text,bigint,timestamptz,timestamptz) to service_role;

create or replace function public.service_retire_communication_price(p_actor_platform_auth_id uuid, p_price_id uuid, p_reason text)
returns public.communication_prices language plpgsql security definer set search_path = '' as $$
declare v_price public.communication_prices%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'COMMUNICATION_PRICE_SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if not exists (select 1 from public.platform_auth where id = p_actor_platform_auth_id and status = 'active')
     or p_reason is null or length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'COMMUNICATION_PRICE_RETIREMENT_INVALID' using errcode = '42501';
  end if;
  update public.communication_prices set status = 'retired', retired_at = clock_timestamp(), retired_by_platform_auth_id = p_actor_platform_auth_id,
         retirement_reason = left(btrim(p_reason), 500)
   where id = p_price_id and status in ('active', 'scheduled') returning * into v_price;
  if not found then raise exception 'COMMUNICATION_PRICE_NOT_RETIRABLE' using errcode = 'P0002'; end if;
  return v_price;
end;
$$;
revoke all on function public.service_retire_communication_price(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.service_retire_communication_price(uuid,uuid,text) to service_role;
