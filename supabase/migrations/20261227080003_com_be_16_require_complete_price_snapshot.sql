-- Require every field used by a populated delivery price snapshot.
-- PostgreSQL CHECK accepts NULL, so comparisons alone do not enforce this shape.
alter table public.institute_notification_deliveries
  drop constraint chk_communication_delivery_price_snapshot,
  add constraint chk_communication_delivery_price_snapshot check (
    (price_id is null and price_version is null and estimated_units is null and price_micro_paise is null
      and estimated_amount_micro_paise is null and currency is null and billable_unit is null
      and pricing_resolved_at is null)
    or (price_id is not null and price_version is not null and price_version > 0
      and estimated_units is not null and estimated_units >= 0
      and price_micro_paise is not null and price_micro_paise >= 0
      and estimated_amount_micro_paise is not null and estimated_amount_micro_paise between 0 and 9007199254740991
      and currency is not null and currency = 'INR'
      and billable_unit is not null and pricing_resolved_at is not null)
  );
