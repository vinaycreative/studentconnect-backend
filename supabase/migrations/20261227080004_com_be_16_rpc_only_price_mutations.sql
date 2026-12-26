-- Keep service-role price reads for the platform API; all writes go through the
-- actor-checked SECURITY DEFINER lifecycle RPCs.
revoke insert, update, delete, truncate, references, trigger on public.communication_prices from service_role;
grant select on public.communication_prices to service_role;
