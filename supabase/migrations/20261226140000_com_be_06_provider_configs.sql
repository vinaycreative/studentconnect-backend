-- COM-BE-06 — Provider Configuration, Credential Security & Channel Selection.
-- Supports both StudentConnect-managed (global) and institute-owned provider configs.
-- Reuses existing platform RBAC, institute RBAC, and communication_settings.

insert into public.platform_permissions (key, module, description) values
  ('communication.providers.manage', 'communication', 'Manage global StudentConnect-managed communication provider configurations')
on conflict (key) do nothing;

insert into public.platform_role_permissions (role_id, permission_id)
select r.id, p.id
from public.platform_roles r
cross join public.platform_permissions p
where r.system_key = 'super_admin'
  and p.key = 'communication.providers.manage'
on conflict (role_id, permission_id) do nothing;

insert into public.institute_permissions (key, module, description) values
  ('communication.providers.read', 'communication', 'View available managed providers and institute-owned provider configurations'),
  ('communication.providers.manage', 'communication', 'Configure, validate, select and disable institute-owned communication providers')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in ('communication.providers.read', 'communication.providers.manage')
on conflict do nothing;

-- ============================================================================
-- 1. communication_provider_configs
-- ============================================================================
create table public.communication_provider_configs (
  id uuid primary key default gen_random_uuid(),
  ownership_model text not null,
  institute_id uuid references public.institutes(id) on delete restrict,
  channel text not null,
  provider text not null,
  account_label text not null,
  provider_account_id text not null,
  is_simulated boolean not null default false,
  status text not null default 'draft',
  config jsonb not null default '{}'::jsonb,
  credentials_configured boolean not null default false,
  credential_envelope jsonb,
  encryption_key_version text,
  credentials_updated_at timestamptz,
  version integer not null default 1,
  validated_at timestamptz,
  verified_at timestamptz,
  verification_mode text,
  last_error_code text,
  created_by_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  updated_by_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  created_by_member_id uuid,
  updated_by_member_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_comm_provider_configs_created_member
    foreign key (institute_id, created_by_member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_comm_provider_configs_updated_member
    foreign key (institute_id, updated_by_member_id) references public.institute_members(institute_id, id) on delete restrict,

  constraint chk_comm_provider_ownership_model check (ownership_model in ('managed', 'institute')),
  constraint chk_comm_provider_ownership_tenant check (
    (ownership_model = 'managed' and institute_id is null)
    or (ownership_model = 'institute' and institute_id is not null)
  ),
  constraint chk_comm_provider_ownership_actors check (
    (ownership_model = 'managed'
      and created_by_platform_auth_id is not null
      and updated_by_platform_auth_id is not null
      and created_by_member_id is null
      and updated_by_member_id is null)
    or (ownership_model = 'institute'
      and created_by_member_id is not null
      and updated_by_member_id is not null
      and created_by_platform_auth_id is null
      and updated_by_platform_auth_id is null)
  ),
  constraint chk_comm_provider_channel check (channel in ('email', 'sms', 'whatsapp')),
  constraint chk_comm_provider_combo check (
    (channel = 'email' and provider in ('smtp', 'ses'))
    or (channel = 'sms' and provider = 'msg91')
    or (channel = 'whatsapp' and provider in ('meta_cloud', 'msg91'))
  ),
  constraint chk_comm_provider_label check (length(btrim(account_label)) between 1 and 120),
  constraint chk_comm_provider_account_id check (length(btrim(provider_account_id)) between 1 and 160),
  constraint chk_comm_provider_status check (status in ('draft', 'validated', 'verified', 'active', 'disabled', 'invalid')),
  constraint chk_comm_provider_config_object check (jsonb_typeof(config) = 'object'),
  constraint chk_comm_provider_envelope_object check (credential_envelope is null or jsonb_typeof(credential_envelope) = 'object'),
  constraint chk_comm_provider_key_version check (
    encryption_key_version is null or encryption_key_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'
  ),
  constraint chk_comm_provider_credentials_consistency check (
    (credentials_configured = true and credential_envelope is not null and encryption_key_version is not null)
    or (credentials_configured = false and credential_envelope is null and encryption_key_version is null)
  ),
  constraint chk_comm_provider_verification_mode check (
    verification_mode is null or verification_mode in ('simulated', 'remote')
  ),
  constraint chk_comm_provider_verified_state check (
    status <> 'verified' or (verified_at is not null and verification_mode is not null and credentials_configured = true)
  ),
  constraint chk_comm_provider_active_credentials check (
    status <> 'active' or credentials_configured = true
  ),
  constraint chk_comm_provider_simulated_not_remote check (
    is_simulated = false or verification_mode is distinct from 'remote'
  ),
  constraint chk_comm_provider_version check (version > 0),
  constraint chk_comm_provider_error_code check (
    last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{0,79}$'
  )
);

-- Null-aware duplicate account prevention within each ownership scope.
create unique index uq_comm_provider_managed_account
  on public.communication_provider_configs (channel, provider, lower(btrim(provider_account_id)))
  where ownership_model = 'managed';
create unique index uq_comm_provider_institute_account
  on public.communication_provider_configs (institute_id, channel, provider, lower(btrim(provider_account_id)))
  where ownership_model = 'institute';
create index idx_comm_provider_institute_channel
  on public.communication_provider_configs (institute_id, channel, status)
  where institute_id is not null;
create index idx_comm_provider_managed_channel
  on public.communication_provider_configs (channel, status)
  where ownership_model = 'managed';
create index idx_comm_provider_key_version
  on public.communication_provider_configs (encryption_key_version)
  where encryption_key_version is not null;

create trigger trg_comm_provider_configs_updated_at
  before update on public.communication_provider_configs
  for each row execute function private.set_updated_at();

alter table public.communication_provider_configs enable row level security;
revoke all on public.communication_provider_configs from public, anon, authenticated, service_role;
grant select, insert, update on public.communication_provider_configs to service_role;

-- Authenticated clients may read ONLY safe non-secret columns (never credential_envelope or encryption_key_version).
grant select (
  id, ownership_model, institute_id, channel, provider, account_label, provider_account_id,
  is_simulated, status, config, credentials_configured, credentials_updated_at,
  version, validated_at, verified_at, verification_mode, last_error_code,
  created_at, updated_at
) on public.communication_provider_configs to authenticated;

create policy comm_provider_configs_read_safe on public.communication_provider_configs
  for select to authenticated
  using (
    (ownership_model = 'managed' and status = 'active')
    or (ownership_model = 'institute' and private.has_institute_permission(institute_id, 'communication.providers.read'))
  );

-- ============================================================================
-- 2. Wire provider selection FKs and global-or-same-tenant trigger on communication_settings
-- ============================================================================
alter table public.communication_settings
  drop constraint if exists communication_settings_email_provider_config_id_check,
  drop constraint if exists communication_settings_sms_provider_config_id_check,
  drop constraint if exists communication_settings_whatsapp_provider_config_id_check;

alter table public.communication_settings
  add constraint fk_comm_settings_email_provider
    foreign key (email_provider_config_id) references public.communication_provider_configs(id) on delete restrict,
  add constraint fk_comm_settings_sms_provider
    foreign key (sms_provider_config_id) references public.communication_provider_configs(id) on delete restrict,
  add constraint fk_comm_settings_whatsapp_provider
    foreign key (whatsapp_provider_config_id) references public.communication_provider_configs(id) on delete restrict;

create or replace function private.validate_communication_settings_providers()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_pair record;
  v_cfg public.communication_provider_configs%rowtype;
begin
  for v_pair in
    select * from (values
      ('email', new.email_provider_config_id),
      ('sms', new.sms_provider_config_id),
      ('whatsapp', new.whatsapp_provider_config_id)
    ) as pairs(expected_channel, config_id)
    where config_id is not null
  loop
    select * into v_cfg
    from public.communication_provider_configs
    where id = v_pair.config_id;

    if not found then
      raise exception 'PROVIDER_NOT_FOUND' using errcode = '23503';
    end if;
    if v_cfg.channel <> v_pair.expected_channel then
      raise exception 'PROVIDER_CHANNEL_MISMATCH' using errcode = '23514';
    end if;
    if not (
      (v_cfg.ownership_model = 'managed' and v_cfg.institute_id is null)
      or (v_cfg.ownership_model = 'institute' and v_cfg.institute_id = new.institute_id)
    ) then
      raise exception 'PROVIDER_OWNERSHIP_FORBIDDEN' using errcode = '42501';
    end if;
    if v_cfg.status in ('disabled', 'invalid') then
      raise exception 'PROVIDER_UNAVAILABLE' using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function private.validate_communication_settings_providers() from public, anon, authenticated;

create trigger trg_validate_comm_settings_providers
  before insert or update of email_provider_config_id, sms_provider_config_id, whatsapp_provider_config_id
  on public.communication_settings
  for each row execute function private.validate_communication_settings_providers();

-- ============================================================================
-- 3. Atomic credential key rotation RPC (service_role only)
-- ============================================================================
create or replace function public.service_rotate_provider_credential(
  p_config_id uuid,
  p_expected_version integer,
  p_expected_key_version text,
  p_new_envelope jsonb,
  p_new_key_version text
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_new_envelope is null or jsonb_typeof(p_new_envelope) <> 'object'
     or p_new_key_version !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$' then
    raise exception 'INVALID_CREDENTIAL_ENVELOPE' using errcode = '22023';
  end if;

  update public.communication_provider_configs
  set credential_envelope = p_new_envelope,
      encryption_key_version = p_new_key_version,
      version = version + 1
  where id = p_config_id
    and credentials_configured = true
    and version = p_expected_version
    and encryption_key_version = p_expected_key_version;

  return found;
end;
$$;
revoke all on function public.service_rotate_provider_credential(uuid, integer, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.service_rotate_provider_credential(uuid, integer, text, jsonb, text)
  to service_role;
