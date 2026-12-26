-- COM-BE-12 — Drop superseded chk_comm_provider_combo (renamed chk_comm_provider_channel_provider in 20261226260000).
alter table public.communication_provider_configs
  drop constraint if exists chk_comm_provider_combo;
