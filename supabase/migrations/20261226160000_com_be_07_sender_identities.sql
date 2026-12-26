-- COM-BE-07 — Sender Identity Management, Managed Assignments & Default Selection.
-- Reuses communication_provider_configs, communication_settings, platform RBAC and institute RBAC.
-- Never stores provider credentials in sender identity tables.

-- ============================================================================
-- 1. communication_sender_identities
-- ============================================================================
create table public.communication_sender_identities (
  id uuid primary key default gen_random_uuid(),
  ownership_model text not null,
  institute_id uuid references public.institutes(id) on delete restrict,
  provider_config_id uuid not null references public.communication_provider_configs(id) on delete restrict,
  channel text not null,
  provider text not null,
  identity_type text not null,
  display_name text not null,
  sender_value text not null,
  reply_to_email text,
  provider_identity_ref text,
  metadata jsonb not null default '{}'::jsonb,
  is_simulated boolean not null default false,
  verification_status text not null default 'unverified',
  verification_mode text,
  verified_at timestamptz,
  activation_status text not null default 'inactive',
  failure_reason text,
  version integer not null default 1,
  created_by_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  updated_by_platform_auth_id uuid references public.platform_auth(id) on delete restrict,
  created_by_member_id uuid,
  updated_by_member_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_sender_identities_created_member
    foreign key (institute_id, created_by_member_id) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_sender_identities_updated_member
    foreign key (institute_id, updated_by_member_id) references public.institute_members(institute_id, id) on delete restrict,

  constraint chk_sender_ownership_model check (ownership_model in ('managed', 'institute')),
  constraint chk_sender_ownership_tenant check (
    (ownership_model = 'managed' and institute_id is null)
    or (ownership_model = 'institute' and institute_id is not null)
  ),
  constraint chk_sender_ownership_actors check (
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
  constraint chk_sender_channel check (channel in ('email', 'sms', 'whatsapp')),
  constraint chk_sender_provider check (provider in ('smtp', 'ses', 'msg91', 'meta_cloud')),
  constraint chk_sender_type check (identity_type in ('email_address', 'email_domain', 'sms_sender_id', 'whatsapp_phone')),
  constraint chk_sender_channel_combo check (
    (channel = 'email' and provider in ('smtp', 'ses') and identity_type in ('email_address', 'email_domain'))
    or (channel = 'sms' and provider = 'msg91' and identity_type = 'sms_sender_id' and reply_to_email is null)
    or (channel = 'whatsapp' and provider in ('meta_cloud', 'msg91') and identity_type = 'whatsapp_phone' and reply_to_email is null)
  ),
  constraint chk_sender_display_name check (
    length(btrim(display_name)) between 1 and 120
    and display_name !~ '[\r\n\000]'
  ),
  constraint chk_sender_value check (
    length(btrim(sender_value)) between 1 and 320
    and sender_value !~ '[\r\n\000]'
  ),
  constraint chk_sender_reply_to check (
    reply_to_email is null or (length(btrim(reply_to_email)) between 3 and 320 and reply_to_email !~ '[\r\n\000]')
  ),
  constraint chk_sender_provider_ref check (
    provider_identity_ref is null or length(btrim(provider_identity_ref)) between 1 and 255
  ),
  constraint chk_sender_metadata_object check (jsonb_typeof(metadata) = 'object'),
  constraint chk_sender_verification_status check (
    verification_status in ('unverified', 'pending_verification', 'verified', 'rejected', 'revoked')
  ),
  constraint chk_sender_verification_mode check (
    verification_mode is null or verification_mode in ('simulated', 'remote')
  ),
  constraint chk_sender_verified_state check (
    verification_status <> 'verified' or (verified_at is not null and verification_mode is not null)
  ),
  constraint chk_sender_simulated_not_remote check (
    is_simulated = false or verification_mode is distinct from 'remote'
  ),
  constraint chk_sender_activation_status check (activation_status in ('inactive', 'active', 'disabled')),
  constraint chk_sender_active_requires_verified check (
    activation_status <> 'active' or verification_status = 'verified'
  ),
  constraint chk_sender_failure_reason check (failure_reason is null or length(failure_reason) <= 500),
  constraint chk_sender_version check (version > 0)
);

-- Null-aware duplicate prevention within each ownership + provider scope.
create unique index uq_sender_managed_identity
  on public.communication_sender_identities (provider_config_id, channel, identity_type, lower(btrim(sender_value)))
  where ownership_model = 'managed';
create unique index uq_sender_institute_identity
  on public.communication_sender_identities (institute_id, provider_config_id, channel, identity_type, lower(btrim(sender_value)))
  where ownership_model = 'institute';
create index idx_sender_institute_channel
  on public.communication_sender_identities (institute_id, channel, activation_status)
  where institute_id is not null;
create index idx_sender_provider_config
  on public.communication_sender_identities (provider_config_id, channel, activation_status);

create trigger trg_sender_identities_updated_at
  before update on public.communication_sender_identities
  for each row execute function private.set_updated_at();

create or replace function private.validate_sender_identity_provider()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_cfg public.communication_provider_configs%rowtype;
begin
  select * into v_cfg
  from public.communication_provider_configs
  where id = new.provider_config_id;

  if not found then
    raise exception 'PROVIDER_NOT_FOUND' using errcode = '23503';
  end if;
  if v_cfg.channel <> new.channel then
    raise exception 'CHANNEL_MISMATCH' using errcode = '23514';
  end if;
  if v_cfg.provider <> new.provider then
    raise exception 'PROVIDER_MISMATCH' using errcode = '23514';
  end if;

  -- Ownership boundary: managed senders require managed providers;
  -- institute senders may use a managed provider or their own institute's provider.
  if new.ownership_model = 'managed' and v_cfg.ownership_model <> 'managed' then
    raise exception 'PROVIDER_OWNERSHIP_FORBIDDEN' using errcode = '42501';
  end if;
  if new.ownership_model = 'institute' and not (
    (v_cfg.ownership_model = 'managed' and v_cfg.institute_id is null)
    or (v_cfg.ownership_model = 'institute' and v_cfg.institute_id = new.institute_id)
  ) then
    raise exception 'PROVIDER_OWNERSHIP_FORBIDDEN' using errcode = '42501';
  end if;

  -- Simulated providers cannot back non-simulated sender identities.
  if v_cfg.is_simulated = true and new.is_simulated = false then
    raise exception 'SIMULATED_PROVIDER_MISMATCH' using errcode = '23514';
  end if;

  -- Verification-sensitive updates always invalidate stale verification and deactivate the sender.
  if tg_op = 'UPDATE' then
    if new.sender_value is distinct from old.sender_value
       or new.identity_type is distinct from old.identity_type
       or new.provider_config_id is distinct from old.provider_config_id
       or new.provider_identity_ref is distinct from old.provider_identity_ref then
      new.verification_status := 'unverified';
      new.verification_mode := null;
      new.verified_at := null;
      new.failure_reason := null;
      if new.activation_status = 'active' then
        new.activation_status := 'inactive';
      end if;
    end if;
  end if;

  return new;
end;
$$;
revoke all on function private.validate_sender_identity_provider() from public, anon, authenticated;

create trigger trg_validate_sender_identity_provider
  before insert or update on public.communication_sender_identities
  for each row execute function private.validate_sender_identity_provider();

-- ============================================================================
-- 2. communication_sender_assignments (managed senders shared with specific institutes)
-- ============================================================================
create table public.communication_sender_assignments (
  institute_id uuid not null references public.institutes(id) on delete restrict,
  sender_identity_id uuid not null references public.communication_sender_identities(id) on delete restrict,
  assigned_by_platform_auth_id uuid not null references public.platform_auth(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  primary key (institute_id, sender_identity_id)
);

create or replace function private.validate_sender_assignment()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_ownership text;
begin
  select ownership_model into v_ownership
  from public.communication_sender_identities
  where id = new.sender_identity_id;

  if not found then
    raise exception 'SENDER_NOT_FOUND' using errcode = '23503';
  end if;
  if v_ownership <> 'managed' then
    raise exception 'ONLY_MANAGED_SENDER_ASSIGNABLE' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.validate_sender_assignment() from public, anon, authenticated;

create trigger trg_validate_sender_assignment
  before insert or update on public.communication_sender_assignments
  for each row execute function private.validate_sender_assignment();

-- ============================================================================
-- 3. communication_sender_defaults (one default per institute, channel, provider_config)
-- ============================================================================
create table public.communication_sender_defaults (
  institute_id uuid not null references public.institutes(id) on delete restrict,
  channel text not null check (channel in ('email', 'sms', 'whatsapp')),
  provider_config_id uuid not null references public.communication_provider_configs(id) on delete restrict,
  sender_identity_id uuid not null references public.communication_sender_identities(id) on delete restrict,
  updated_by_member_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (institute_id, channel, provider_config_id),
  constraint fk_sender_defaults_updated_member
    foreign key (institute_id, updated_by_member_id) references public.institute_members(institute_id, id) on delete restrict
);

create or replace function private.validate_sender_default()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_sender public.communication_sender_identities%rowtype;
begin
  select * into v_sender
  from public.communication_sender_identities
  where id = new.sender_identity_id;

  if not found then
    raise exception 'SENDER_NOT_FOUND' using errcode = '23503';
  end if;
  if v_sender.channel <> new.channel then
    raise exception 'CHANNEL_MISMATCH' using errcode = '23514';
  end if;
  if v_sender.provider_config_id <> new.provider_config_id then
    raise exception 'PROVIDER_MISMATCH' using errcode = '23514';
  end if;
  if v_sender.ownership_model = 'institute' and v_sender.institute_id <> new.institute_id then
    raise exception 'SENDER_NOT_AUTHORIZED' using errcode = '42501';
  end if;
  if v_sender.ownership_model = 'managed' and not exists (
    select 1 from public.communication_sender_assignments
    where institute_id = new.institute_id and sender_identity_id = new.sender_identity_id
  ) then
    raise exception 'SENDER_NOT_AUTHORIZED' using errcode = '42501';
  end if;
  if v_sender.verification_status <> 'verified' or v_sender.activation_status <> 'active' then
    raise exception 'SENDER_NOT_ACTIVE' using errcode = '23514';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.validate_sender_default() from public, anon, authenticated;

create trigger trg_validate_sender_default
  before insert or update on public.communication_sender_defaults
  for each row execute function private.validate_sender_default();

-- ============================================================================
-- 4. RLS & privileges
-- ============================================================================
alter table public.communication_sender_identities enable row level security;
alter table public.communication_sender_assignments enable row level security;
alter table public.communication_sender_defaults enable row level security;

revoke all on public.communication_sender_identities from public, anon, authenticated, service_role;
revoke all on public.communication_sender_assignments from public, anon, authenticated, service_role;
revoke all on public.communication_sender_defaults from public, anon, authenticated, service_role;

grant select, insert, update on public.communication_sender_identities to service_role;
grant select, insert, delete on public.communication_sender_assignments to service_role;
grant select, insert, update, delete on public.communication_sender_defaults to service_role;

grant select on public.communication_sender_identities to authenticated;
grant select on public.communication_sender_defaults to authenticated;

create policy sender_identities_institute_read on public.communication_sender_identities
  for select to authenticated
  using (
    (ownership_model = 'institute' and private.has_institute_permission(institute_id, 'communication.providers.read'))
    or (ownership_model = 'managed' and exists (
      select 1 from public.communication_sender_assignments a
      where a.sender_identity_id = communication_sender_identities.id
        and private.has_institute_permission(a.institute_id, 'communication.providers.read')
    ))
  );

create policy sender_defaults_institute_read on public.communication_sender_defaults
  for select to authenticated
  using (private.has_institute_permission(institute_id, 'communication.providers.read'));

-- ============================================================================
-- 5. Internal verification transition RPC (service_role only)
-- ============================================================================
create or replace function public.service_apply_sender_verification(
  p_sender_id uuid,
  p_expected_version integer,
  p_verification_status text,
  p_verification_mode text default null,
  p_failure_reason text default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_sender public.communication_sender_identities%rowtype;
begin
  if p_verification_status not in ('pending_verification', 'verified', 'rejected', 'revoked') then
    raise exception 'INVALID_VERIFICATION_STATUS' using errcode = '22023';
  end if;

  select * into v_sender
  from public.communication_sender_identities
  where id = p_sender_id and version = p_expected_version
  for update;

  if not found then
    return false;
  end if;

  if p_verification_status = 'verified' then
    if p_verification_mode not in ('simulated', 'remote') then
      raise exception 'INVALID_VERIFICATION_MODE' using errcode = '22023';
    end if;
    if v_sender.is_simulated = true and p_verification_mode = 'remote' then
      raise exception 'SIMULATED_CANNOT_BE_REMOTE' using errcode = '23514';
    end if;
  end if;

  update public.communication_sender_identities
  set verification_status = p_verification_status,
      verification_mode = case when p_verification_status = 'verified' then p_verification_mode else null end,
      verified_at = case when p_verification_status = 'verified' then clock_timestamp() else null end,
      failure_reason = case
        when p_verification_status in ('rejected', 'revoked') then left(btrim(coalesce(p_failure_reason, '')), 500)
        else null
      end,
      activation_status = case
        when p_verification_status <> 'verified' and activation_status = 'active' then 'inactive'
        else activation_status
      end,
      version = version + 1
  where id = p_sender_id and version = p_expected_version;

  return found;
end;
$$;
revoke all on function public.service_apply_sender_verification(uuid, integer, text, text, text)
  from public, anon, authenticated;
grant execute on function public.service_apply_sender_verification(uuid, integer, text, text, text)
  to service_role;
