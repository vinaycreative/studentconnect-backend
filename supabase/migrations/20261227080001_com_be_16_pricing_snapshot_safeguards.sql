-- COM-BE-16 additive exact-range checks and immutable delivery price snapshots.
alter table public.communication_prices
  add constraint chk_communication_prices_provider_cost_safe_range
    check (provider_cost_micro_units is null or provider_cost_micro_units <= 9007199254740991),
  add constraint chk_communication_prices_selling_safe_range
    check (selling_price_micro_paise is null or selling_price_micro_paise <= 9007199254740991);

alter table public.institute_notification_deliveries
  add column price_version integer,
  add column estimated_amount_micro_paise bigint,
  add column pricing_resolved_at timestamptz,
  add constraint fk_communication_delivery_price
    foreign key (price_id) references public.communication_prices(id) on delete restrict,
  add constraint chk_communication_delivery_price_snapshot check (
    (price_id is null and price_version is null and estimated_units is null and price_micro_paise is null
      and estimated_amount_micro_paise is null and pricing_resolved_at is null)
    or (price_id is not null and price_version > 0 and estimated_units >= 0 and price_micro_paise >= 0
      and estimated_amount_micro_paise between 0 and 9007199254740991 and currency = 'INR'
      and billable_unit is not null and pricing_resolved_at is not null)
  );

create or replace function private.protect_communication_delivery_price_snapshot()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.price_id is not null and
     (new.price_id, new.price_version, new.estimated_units, new.price_micro_paise, new.estimated_amount_micro_paise,
      new.currency, new.billable_unit, new.provider_ownership_model, new.pricing_resolved_at)
     is distinct from
     (old.price_id, old.price_version, old.estimated_units, old.price_micro_paise, old.estimated_amount_micro_paise,
      old.currency, old.billable_unit, old.provider_ownership_model, old.pricing_resolved_at) then
    raise exception 'COMMUNICATION_DELIVERY_PRICE_SNAPSHOT_IMMUTABLE' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger trg_protect_communication_delivery_price_snapshot
  before update on public.institute_notification_deliveries
  for each row execute function private.protect_communication_delivery_price_snapshot();
