-- COM-BE-16 lifecycle safety: exact int64 serialization, future price cutovers, and explicit activation.
alter table public.communication_prices
  add constraint chk_communication_prices_institute_cost_not_collected
    check (provider_ownership_model <> 'institute' or provider_cost_micro_units is null);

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
  if new.status not in (old.status, 'retired', 'active')
     or (new.status = 'active' and old.status not in ('active', 'scheduled')) then
    raise exception 'COMMUNICATION_PRICE_TRANSITION_INVALID' using errcode = '23514';
  end if;
  if new.status = 'active' and new.effective_from > clock_timestamp() then
    raise exception 'COMMUNICATION_PRICE_NOT_EFFECTIVE' using errcode = '23514';
  end if;
  if old.effective_to is not null and new.effective_to is distinct from old.effective_to then
    raise exception 'COMMUNICATION_PRICE_VERSION_IMMUTABLE' using errcode = '23514';
  end if;
  if old.effective_to is null and new.effective_to is not null and new.effective_to <= old.effective_from then
    raise exception 'COMMUNICATION_PRICE_PERIOD_INVALID' using errcode = '23514';
  end if;
  if new.status = 'retired' and (new.retired_at is null or new.retired_by_platform_auth_id is null or new.retirement_reason is null) then
    raise exception 'COMMUNICATION_PRICE_RETIREMENT_REQUIRED' using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function public.service_create_communication_price(
  p_actor_platform_auth_id uuid, p_channel text, p_provider text, p_provider_ownership_model text,
  p_destination_scope text, p_category text, p_billable_unit text, p_currency text,
  p_provider_cost_micro_units bigint, p_provider_cost_currency text, p_selling_price_micro_paise bigint,
  p_effective_from timestamptz, p_effective_to timestamptz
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
  update public.communication_prices set effective_to = p_effective_from
   where channel = p_channel and provider = p_provider and provider_ownership_model = p_provider_ownership_model
     and destination_scope = p_destination_scope and category = p_category and billable_unit = p_billable_unit and currency = p_currency
     and status in ('active', 'scheduled') and effective_to is null and effective_from < p_effective_from;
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

create or replace function public.service_activate_communication_price(p_actor_platform_auth_id uuid, p_price_id uuid)
returns public.communication_prices language plpgsql security definer set search_path = '' as $$
declare v_price public.communication_prices%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'COMMUNICATION_PRICE_SERVICE_ROLE_REQUIRED' using errcode = '42501'; end if;
  if not exists (select 1 from public.platform_auth where id = p_actor_platform_auth_id and status = 'active') then
    raise exception 'COMMUNICATION_PRICE_ACTOR_INVALID' using errcode = '42501';
  end if;
  update public.communication_prices set status = 'active'
   where id = p_price_id and status = 'scheduled' and effective_from <= clock_timestamp()
   returning * into v_price;
  if not found then raise exception 'COMMUNICATION_PRICE_NOT_ACTIVATABLE' using errcode = 'P0002'; end if;
  return v_price;
end;
$$;
revoke all on function public.service_activate_communication_price(uuid,uuid) from public, anon, authenticated;
grant execute on function public.service_activate_communication_price(uuid,uuid) to service_role;
