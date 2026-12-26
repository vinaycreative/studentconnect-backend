alter table public.communication_usage_reservations
  add column price_version integer not null default 1,
  add constraint chk_communication_usage_reservation_price_version check (price_version > 0);
