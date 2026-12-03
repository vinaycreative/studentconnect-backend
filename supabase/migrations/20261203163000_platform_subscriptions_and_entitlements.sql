-- Migration 10: Owner-Level Subscriptions, Entitlement Scope, Overrides, and Concurrency-Safe Enforcement
-- Authority: docs/database/07-platform.md, docs/DECISIONS.md (DEC-2026-011)
-- Sequence (07-platform.md §31):
--   17. platform_subscriptions (owner-level: owner_auth_id -> institute_auth.id)
--   18. platform_subscription_overrides

-- ---------------------------------------------------------------------------
-- 1. Enable btree_gist in extensions schema for temporal exclusion constraints
-- ---------------------------------------------------------------------------
create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------
-- 2. Extend platform_features with immutable entitlement_scope (owner vs institute)
--    Preserves all existing plans, plan versions, and published entitlements.
-- ---------------------------------------------------------------------------
alter table public.platform_features
  add column if not exists entitlement_scope text not null default 'institute';

update public.platform_features
set entitlement_scope = 'owner'
where feature_type = 'boolean'
   or key = 'institutes.limit';

update public.platform_features
set entitlement_scope = 'institute'
where feature_type = 'limit'
  and key <> 'institutes.limit';

alter table public.platform_features
  drop constraint if exists chk_platform_features_entitlement_scope;

alter table public.platform_features
  add constraint chk_platform_features_entitlement_scope check (
    (feature_type = 'boolean' and entitlement_scope = 'owner')
    or (feature_type = 'limit' and entitlement_scope in ('owner', 'institute'))
  );

create or replace function private.protect_platform_feature_contract()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.key is distinct from old.key
     or new.feature_type is distinct from old.feature_type
     or new.entitlement_scope is distinct from old.entitlement_scope then
    raise exception 'FEATURE_CONTRACT_IMMUTABLE: Feature key, feature_type, and entitlement_scope cannot be changed'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. platform_subscriptions: Owner-level historical subscription periods
-- ---------------------------------------------------------------------------
create table public.platform_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_auth_id uuid not null,
  plan_version_id uuid not null,
  previous_subscription_id uuid null,
  subscription_code text not null,
  agreed_price numeric(14,2) not null,
  currency text not null,
  billing_interval text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  trial_ends_at timestamptz null,
  grace_ends_at timestamptz null,
  cancelled_at timestamptz null,
  auto_renew boolean not null default false,
  status text not null,
  cancellation_reason text null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_platform_subscriptions_owner_auth
    foreign key (owner_auth_id) references public.institute_auth (id) on delete restrict,
  constraint fk_platform_subscriptions_plan_version
    foreign key (plan_version_id) references public.platform_plan_versions (id) on delete restrict,
  constraint fk_platform_subscriptions_created_by
    foreign key (created_by) references public.platform_auth (id) on delete restrict,
  constraint uq_platform_subscriptions_owner_id_id
    unique (owner_auth_id, id),
  constraint fk_platform_subscriptions_previous
    foreign key (owner_auth_id, previous_subscription_id)
    references public.platform_subscriptions (owner_auth_id, id) on delete restrict,
  constraint uq_platform_subscriptions_code
    unique (subscription_code),
  constraint chk_platform_subscriptions_code_nonempty
    check (btrim(subscription_code) <> ''),
  constraint chk_platform_subscriptions_agreed_price_nonnegative
    check (agreed_price >= 0),
  constraint chk_platform_subscriptions_currency_format
    check (currency ~ '^[A-Z]{3}$'),
  constraint chk_platform_subscriptions_billing_interval
    check (billing_interval in ('monthly', 'annual')),
  constraint chk_platform_subscriptions_period_valid
    check (ends_at > starts_at),
  constraint chk_platform_subscriptions_trial_valid
    check (trial_ends_at is null or (trial_ends_at > starts_at and trial_ends_at <= ends_at)),
  constraint chk_platform_subscriptions_grace_valid
    check (grace_ends_at is null or grace_ends_at >= ends_at),
  constraint chk_platform_subscriptions_status
    check (status in ('scheduled', 'trial', 'active', 'past_due', 'expired', 'cancelled', 'superseded')),
  constraint chk_platform_subscriptions_previous_not_self
    check (previous_subscription_id is null or previous_subscription_id <> id),
  constraint chk_platform_subscriptions_cancellation_consistency
    check (
      (
        status = 'cancelled'
        and cancelled_at is not null
        and cancellation_reason is not null
        and btrim(cancellation_reason) <> ''
      )
      or (status <> 'cancelled' and cancelled_at is null)
    ),
  constraint excl_platform_subscriptions_no_overlap
    exclude using gist (
      owner_auth_id extensions.gist_uuid_ops with =,
      tstzrange(starts_at, ends_at, '[)') with &&
    )
    where (status in ('scheduled', 'trial', 'active', 'past_due'))
);

create unique index uq_platform_subscriptions_one_current_per_owner
  on public.platform_subscriptions (owner_auth_id)
  where (status in ('active', 'trial', 'past_due'));

create index idx_platform_subscriptions_owner_status
  on public.platform_subscriptions (owner_auth_id, status);

create index idx_platform_subscriptions_owner_period
  on public.platform_subscriptions (owner_auth_id, starts_at, ends_at);

create index idx_platform_subscriptions_status_ends_at
  on public.platform_subscriptions (status, ends_at);

create index idx_platform_subscriptions_plan_version_id
  on public.platform_subscriptions (plan_version_id);

create index idx_platform_subscriptions_previous_id
  on public.platform_subscriptions (previous_subscription_id)
  where previous_subscription_id is not null;

create index idx_platform_subscriptions_created_by
  on public.platform_subscriptions (created_by)
  where created_by is not null;

create trigger trg_platform_subscriptions_set_updated_at
  before update on public.platform_subscriptions
  for each row
  execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. platform_subscription_overrides: Owner-scoped per-subscription overrides
-- ---------------------------------------------------------------------------
create table public.platform_subscription_overrides (
  subscription_id uuid not null,
  owner_auth_id uuid not null,
  feature_id uuid not null,
  is_enabled boolean not null,
  limit_value bigint null,
  reason text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint pk_platform_subscription_overrides
    primary key (subscription_id, feature_id),
  constraint fk_platform_subscription_overrides_subscription
    foreign key (owner_auth_id, subscription_id)
    references public.platform_subscriptions (owner_auth_id, id) on delete restrict,
  constraint fk_platform_subscription_overrides_feature
    foreign key (feature_id) references public.platform_features (id) on delete restrict,
  constraint fk_platform_subscription_overrides_created_by
    foreign key (created_by) references public.platform_auth (id) on delete restrict,
  constraint chk_platform_subscription_overrides_limit_nonnegative
    check (limit_value is null or limit_value >= 0),
  constraint chk_platform_subscription_overrides_reason_nonempty
    check (btrim(reason) <> '')
);

create index idx_platform_subscription_overrides_feature_id
  on public.platform_subscription_overrides (feature_id);

create index idx_platform_subscription_overrides_owner_sub
  on public.platform_subscription_overrides (owner_auth_id, subscription_id);

create trigger trg_platform_subscription_overrides_set_updated_at
  before update on public.platform_subscription_overrides
  for each row
  execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Subscription & Override Integrity Triggers
-- ---------------------------------------------------------------------------
create or replace function private.protect_and_validate_platform_subscription()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_version public.platform_plan_versions%rowtype;
  v_plan_status text;
  v_has_cycle boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'SUBSCRIPTION_HISTORY_IMMUTABLE: Subscription records cannot be deleted'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    -- Initial commercial policy (DEC-2026-011): no free trial, no grace period, manual renewal.
    if new.trial_ends_at is not null then
      raise exception 'TRIAL_NOT_SUPPORTED: Free trials are not enabled under initial commercial policy'
        using errcode = '23514';
    end if;

    if new.grace_ends_at is not null then
      raise exception 'GRACE_PERIOD_NOT_SUPPORTED: Grace periods are not enabled under initial commercial policy'
        using errcode = '23514';
    end if;

    if new.auto_renew is distinct from false then
      raise exception 'AUTO_RENEW_NOT_SUPPORTED: Only manual renewal is enabled under initial commercial policy'
        using errcode = '23514';
    end if;

    if new.status not in ('active', 'scheduled') then
      raise exception 'INVALID_INITIAL_SUBSCRIPTION_STATUS: New subscriptions must start as active or scheduled'
        using errcode = '23514';
    end if;

    select v.* into v_version
    from public.platform_plan_versions v
    where v.id = new.plan_version_id;

    if not found then
      raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
    end if;

    select p.status into v_plan_status
    from public.platform_plans p
    where p.id = v_version.plan_id;

    if v_plan_status <> 'active' or v_version.status <> 'published' or v_version.effective_from > now() then
      raise exception 'PLAN_VERSION_NOT_ELIGIBLE: Subscription requires an active plan and an effective published plan version'
        using errcode = '23514';
    end if;

    if new.currency <> v_version.currency or new.billing_interval <> v_version.billing_interval then
      raise exception 'COMMERCIAL_TERMS_MISMATCH: Subscription currency and billing_interval must match plan version'
        using errcode = '23514';
    end if;

    if new.previous_subscription_id is not null then
      with recursive chain as (
        select s.id, s.previous_subscription_id, array[s.id] as visited
        from public.platform_subscriptions s
        where s.id = new.previous_subscription_id
        union all
        select s.id, s.previous_subscription_id, c.visited || s.id
        from public.platform_subscriptions s
        inner join chain c on c.previous_subscription_id = s.id
        where not (s.id = any(c.visited))
      )
      select exists (
        select 1 from chain where id = new.id
      ) into v_has_cycle;

      if v_has_cycle then
        raise exception 'CIRCULAR_SUBSCRIPTION_HISTORY: Circular previous_subscription_id detected'
          using errcode = '23514';
      end if;
    end if;

    return new;
  end if;

  -- UPDATE: Preserve commercial terms and creation metadata.
  if new.id is distinct from old.id
     or new.owner_auth_id is distinct from old.owner_auth_id
     or new.plan_version_id is distinct from old.plan_version_id
     or new.previous_subscription_id is distinct from old.previous_subscription_id
     or new.subscription_code is distinct from old.subscription_code
     or new.agreed_price is distinct from old.agreed_price
     or new.currency is distinct from old.currency
     or new.billing_interval is distinct from old.billing_interval
     or new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.trial_ends_at is distinct from old.trial_ends_at
     or new.grace_ends_at is distinct from old.grace_ends_at
     or new.auto_renew is distinct from old.auto_renew
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'SUBSCRIPTION_TERMS_IMMUTABLE: Commercial terms and period bounds cannot be altered'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if old.status in ('expired', 'cancelled', 'superseded') then
      raise exception 'SUBSCRIPTION_TERMINAL_STATUS: Terminal subscriptions cannot transition'
        using errcode = '42501';
    end if;

    if old.status = 'scheduled' and new.status not in ('active', 'expired', 'cancelled', 'superseded') then
      raise exception 'INVALID_SUBSCRIPTION_TRANSITION: Invalid transition from scheduled'
        using errcode = '23514';
    end if;

    if old.status in ('active', 'trial', 'past_due') and new.status not in ('active', 'expired', 'cancelled', 'superseded') then
      raise exception 'INVALID_SUBSCRIPTION_TRANSITION: Invalid transition from active'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.protect_and_validate_platform_subscription() from public, anon, authenticated;

create trigger trg_platform_subscriptions_protect_and_validate
  before insert or update or delete on public.platform_subscriptions
  for each row
  execute function private.protect_and_validate_platform_subscription();

create or replace function private.validate_platform_subscription_override()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sub_id uuid;
  v_sub_owner uuid;
  v_sub_status text;
  v_sub_ends_at timestamptz;
  v_feature_type text;
  v_feature_status text;
begin
  v_sub_id := case when tg_op = 'DELETE' then old.subscription_id else new.subscription_id end;

  select s.owner_auth_id, s.status, s.ends_at
    into v_sub_owner, v_sub_status, v_sub_ends_at
  from public.platform_subscriptions s
  where s.id = v_sub_id;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_sub_status not in ('active', 'scheduled') or v_sub_ends_at <= now() then
    raise exception 'SUBSCRIPTION_NOT_MODIFIABLE: Overrides can only be changed on active or scheduled subscriptions'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if new.subscription_id is distinct from old.subscription_id
       or new.owner_auth_id is distinct from old.owner_auth_id
       or new.feature_id is distinct from old.feature_id
       or new.created_at is distinct from old.created_at then
      raise exception 'OVERRIDE_IMMUTABLE_KEYS: Override identity fields cannot be modified'
        using errcode = '42501';
    end if;
  end if;

  if new.owner_auth_id <> v_sub_owner then
    raise exception 'OVERRIDE_OWNER_MISMATCH: Override owner_auth_id must match parent subscription'
      using errcode = '23514';
  end if;

  select f.feature_type, f.status
    into v_feature_type, v_feature_status
  from public.platform_features f
  where f.id = new.feature_id;

  if not found or (tg_op = 'INSERT' and v_feature_status = 'archived') then
    raise exception 'INVALID_FEATURE_REFERENCE: Feature not found or archived'
      using errcode = '23503';
  end if;

  if v_feature_type = 'boolean' and new.limit_value is not null then
    raise exception 'BOOLEAN_FEATURE_LIMIT_MUST_BE_NULL: Boolean feature overrides must have a null limit_value'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.validate_platform_subscription_override() from public, anon, authenticated;

create trigger trg_platform_subscription_overrides_validate
  before insert or update or delete on public.platform_subscription_overrides
  for each row
  execute function private.validate_platform_subscription_override();

-- ---------------------------------------------------------------------------
-- 6. Seed Subscription Permissions (subscriptions.read, subscriptions.manage)
-- ---------------------------------------------------------------------------
insert into public.platform_permissions (key, module, description)
values
  ('subscriptions.read', 'subscriptions', 'View customer owner subscriptions, lifecycle history, and overrides'),
  ('subscriptions.manage', 'subscriptions', 'Activate, renew, cancel, sync, and override customer owner subscriptions')
on conflict (key) do nothing;

insert into public.platform_role_permissions (role_id, permission_id)
select r.id, p.id
from public.platform_roles r
cross join public.platform_permissions p
where r.system_key = 'super_admin'
  and p.key in ('subscriptions.read', 'subscriptions.manage')
on conflict (role_id, permission_id) do nothing;

-- ---------------------------------------------------------------------------
-- 7. RLS & Least-Privilege Grants (Zero Anon, Zero Direct Client Writes)
-- ---------------------------------------------------------------------------
alter table public.platform_subscriptions enable row level security;
alter table public.platform_subscription_overrides enable row level security;

revoke all on table
  public.platform_subscriptions,
  public.platform_subscription_overrides
from public, anon, authenticated;

grant select on table
  public.platform_subscriptions,
  public.platform_subscription_overrides
to authenticated;

grant all on table
  public.platform_subscriptions,
  public.platform_subscription_overrides
to service_role;

create policy platform_subscriptions_select_authorized
  on public.platform_subscriptions
  for select
  to authenticated
  using (
    owner_auth_id = (select private.current_institute_auth_id())
    or (select private.has_platform_permission('subscriptions.read'))
    or (select private.has_platform_permission('subscriptions.manage'))
  );

create policy platform_subscription_overrides_select_authorized
  on public.platform_subscription_overrides
  for select
  to authenticated
  using (
    owner_auth_id = (select private.current_institute_auth_id())
    or (select private.has_platform_permission('subscriptions.read'))
    or (select private.has_platform_permission('subscriptions.manage'))
  );

-- ---------------------------------------------------------------------------
-- 8. Private Subscription Lifecycle, Entitlement & Usage Resolution Helpers
-- ---------------------------------------------------------------------------
create or replace function private.allocate_subscription_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt integer;
  v_candidate text;
begin
  for v_attempt in 1..10 loop
    v_candidate := 'SUB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (
      select 1 from public.platform_subscriptions s where s.subscription_code = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;

  raise exception 'Unable to allocate unique subscription code' using errcode = '23505';
end;
$$;

revoke all on function private.allocate_subscription_code() from public, anon, authenticated;

create or replace function private.sync_owner_subscription_lifecycle(p_owner_auth_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expired_count integer := 0;
  v_activated_count integer := 0;
begin
  -- Step 1: Close overdue active/trial/past_due subscriptions before promoting scheduled renewals
  update public.platform_subscriptions s
  set status = 'expired'
  where s.owner_auth_id = p_owner_auth_id
    and s.status in ('active', 'trial', 'past_due')
    and s.ends_at <= now();
  get diagnostics v_expired_count = row_count;

  -- Step 2: Promote any scheduled renewal whose window is now current
  update public.platform_subscriptions s
  set status = 'active'
  where s.owner_auth_id = p_owner_auth_id
    and s.status = 'scheduled'
    and s.starts_at <= now()
    and s.ends_at > now();
  get diagnostics v_activated_count = row_count;

  -- Step 3: Mark any stale unpromoted scheduled periods that already ended as expired
  update public.platform_subscriptions s
  set status = 'expired'
  where s.owner_auth_id = p_owner_auth_id
    and s.status = 'scheduled'
    and s.ends_at <= now();

  return jsonb_build_object(
    'expired_count', v_expired_count,
    'activated_count', v_activated_count
  );
end;
$$;

revoke all on function private.sync_owner_subscription_lifecycle(uuid) from public, anon, authenticated;

create or replace function private.resolve_institute_owner_auth_id(p_institute_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.auth_id
  from public.institutes i
  inner join public.institute_members m
    on m.institute_id = i.id
   and m.id = i.owner_member_id
  inner join public.institute_auth a
    on a.id = m.auth_id
  where i.id = p_institute_id
    and i.status <> 'deactivated'
    and m.status = 'active'
    and a.status <> 'disabled';
$$;

revoke all on function private.resolve_institute_owner_auth_id(uuid) from public, anon, authenticated;

create or replace function private.resolve_owner_effective_subscription(p_owner_auth_id uuid)
returns public.platform_subscriptions
language sql
stable
security definer
set search_path = ''
as $$
  select s.*
  from public.platform_subscriptions s
  where s.owner_auth_id = p_owner_auth_id
    and s.status in ('active', 'scheduled')
    and s.starts_at <= now()
    and s.ends_at > now()
  order by s.starts_at desc, s.created_at desc
  limit 1;
$$;

revoke all on function private.resolve_owner_effective_subscription(uuid) from public, anon, authenticated;

create or replace function private.resolve_owner_feature_entitlement(
  p_subscription_id uuid,
  p_plan_version_id uuid,
  p_feature_key text
)
returns table (
  feature_id uuid,
  feature_key text,
  feature_type text,
  entitlement_scope text,
  is_enabled boolean,
  limit_value bigint,
  source text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    f.id as feature_id,
    f.key as feature_key,
    f.feature_type,
    f.entitlement_scope,
    coalesce(o.is_enabled, pe.is_enabled, false) as is_enabled,
    case
      when not coalesce(o.is_enabled, pe.is_enabled, false) then null
      when o.feature_id is not null then o.limit_value
      else pe.limit_value
    end as limit_value,
    case
      when o.feature_id is not null then 'override'
      when pe.feature_id is not null then 'plan'
      else 'default_disabled'
    end as source
  from public.platform_features f
  left join public.platform_subscription_overrides o
    on o.subscription_id = p_subscription_id
   and o.feature_id = f.id
  left join public.platform_plan_entitlements pe
    on pe.plan_version_id = p_plan_version_id
   and pe.feature_id = f.id
  where f.key = p_feature_key
    and f.status = 'active';
$$;

revoke all on function private.resolve_owner_feature_entitlement(uuid, uuid, text)
  from public, anon, authenticated;

create or replace function private.get_owner_owned_institute_count(p_owner_auth_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::bigint
  from public.institutes i
  inner join public.institute_members m
    on m.institute_id = i.id
   and m.id = i.owner_member_id
  where m.auth_id = p_owner_auth_id
    and i.status <> 'deactivated';
$$;

revoke all on function private.get_owner_owned_institute_count(uuid) from public, anon, authenticated;

create or replace function private.get_institute_resource_count(
  p_institute_id uuid,
  p_feature_key text
)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count bigint := 0;
begin
  if p_feature_key = 'branches.limit' then
    select count(*)::bigint into v_count
    from public.institute_branches b
    where b.institute_id = p_institute_id
      and b.status = 'active';
    return v_count;
  elsif p_feature_key = 'employees.limit' then
    select count(*)::bigint into v_count
    from public.institute_employees e
    where e.institute_id = p_institute_id
      and e.status = 'active';
    return v_count;
  elsif p_feature_key = 'students.limit' then
    if to_regclass('public.students') is not null then
      execute 'select count(*)::bigint from public.students where institute_id = $1 and status = ''active'''
        into v_count
        using p_institute_id;
    end if;
    return coalesce(v_count, 0);
  end if;

  return null;
end;
$$;

revoke all on function private.get_institute_resource_count(uuid, text) from public, anon, authenticated;

-- Serializes owner-level resource creation (e.g. institutes.limit) via FOR UPDATE on institute_auth.
create or replace function private.lock_and_assert_owner_limit(
  p_owner_auth_id uuid,
  p_feature_key text,
  p_increment bigint default 1
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth_status text;
  v_sub public.platform_subscriptions%rowtype;
  v_ent record;
  v_used bigint;
begin
  if p_increment < 0 then
    raise exception 'INVALID_QUOTA_INCREMENT' using errcode = '22023';
  end if;

  select a.status into v_auth_status
  from public.institute_auth a
  where a.id = p_owner_auth_id
  for update;

  if not found or v_auth_status <> 'active' then
    raise exception 'ACTIVE_ACCOUNT_REQUIRED' using errcode = '42501';
  end if;

  perform private.sync_owner_subscription_lifecycle(p_owner_auth_id);

  select * into v_sub
  from private.resolve_owner_effective_subscription(p_owner_auth_id);

  if v_sub.id is null then
    raise exception 'SUBSCRIPTION_REQUIRED: An active owner subscription is required'
      using errcode = '42501';
  end if;

  select * into v_ent
  from private.resolve_owner_feature_entitlement(v_sub.id, v_sub.plan_version_id, p_feature_key);

  if not found or v_ent.is_enabled is not true then
    raise exception 'ENTITLEMENT_DISABLED: Feature % is not enabled on the active subscription', p_feature_key
      using errcode = '42501';
  end if;

  if v_ent.feature_type = 'limit' and v_ent.limit_value is not null then
    if p_feature_key = 'institutes.limit' then
      v_used := private.get_owner_owned_institute_count(p_owner_auth_id);
      if (v_used + p_increment) > v_ent.limit_value then
        raise exception 'ENTITLEMENT_LIMIT_EXCEEDED: Usage % + % exceeds limit % for %',
          v_used, p_increment, v_ent.limit_value, p_feature_key
          using errcode = '42501';
      end if;
    end if;
  end if;
end;
$$;

revoke all on function private.lock_and_assert_owner_limit(uuid, text, bigint)
  from public, anon, authenticated;

-- Serializes institute-level resource creation (branches.limit, employees.limit, students.limit)
-- via FOR UPDATE on public.institutes, resolving subscription through the primary owner.
create or replace function private.lock_and_assert_institute_limit(
  p_institute_id uuid,
  p_feature_key text,
  p_increment bigint default 1
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_auth_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_ent record;
  v_used bigint;
begin
  if p_increment < 0 then
    raise exception 'INVALID_QUOTA_INCREMENT' using errcode = '22023';
  end if;

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for update;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  v_owner_auth_id := private.resolve_institute_owner_auth_id(p_institute_id);
  if v_owner_auth_id is null then
    raise exception 'INSTITUTE_OWNER_NOT_FOUND' using errcode = '42501';
  end if;

  perform private.sync_owner_subscription_lifecycle(v_owner_auth_id);

  select * into v_sub
  from private.resolve_owner_effective_subscription(v_owner_auth_id);

  if v_sub.id is null then
    raise exception 'SUBSCRIPTION_REQUIRED: An active owner subscription is required'
      using errcode = '42501';
  end if;

  select * into v_ent
  from private.resolve_owner_feature_entitlement(v_sub.id, v_sub.plan_version_id, p_feature_key);

  if not found or v_ent.is_enabled is not true then
    raise exception 'ENTITLEMENT_DISABLED: Feature % is not enabled on the active subscription', p_feature_key
      using errcode = '42501';
  end if;

  if v_ent.feature_type = 'limit' and v_ent.limit_value is not null then
    v_used := private.get_institute_resource_count(p_institute_id, p_feature_key);
    if v_used is not null and (v_used + p_increment) > v_ent.limit_value then
      raise exception 'ENTITLEMENT_LIMIT_EXCEEDED: Usage % + % exceeds limit % for %',
        v_used, p_increment, v_ent.limit_value, p_feature_key
        using errcode = '42501';
    end if;
  end if;
end;
$$;

revoke all on function private.lock_and_assert_institute_limit(uuid, text, bigint)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. Concurrency-Safe Limit Enforcement Triggers on Branches & Employees
-- ---------------------------------------------------------------------------
create or replace function private.enforce_branch_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active_branch_count bigint;
begin
  if new.status <> 'active' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.status = 'active' and new.institute_id = old.institute_id then
    return new;
  end if;

  -- Allow initial default branch creation during unsubscribed first-institute registration
  -- and initial default branch setup when creating an additional institute.
  if tg_op = 'INSERT' and new.is_default is true then
    select count(*)::bigint into v_active_branch_count
    from public.institute_branches b
    where b.institute_id = new.institute_id
      and b.status = 'active';

    if v_active_branch_count = 0 then
      return new;
    end if;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, 'branches.limit', 1);
  return new;
end;
$$;

revoke all on function private.enforce_branch_entitlement_limit() from public, anon, authenticated;

create trigger trg_institute_branches_enforce_limit
  before insert or update of status, institute_id on public.institute_branches
  for each row
  execute function private.enforce_branch_entitlement_limit();

create or replace function private.enforce_employee_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'active' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.status = 'active' and new.institute_id = old.institute_id then
    return new;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, 'employees.limit', 1);
  return new;
end;
$$;

revoke all on function private.enforce_employee_entitlement_limit() from public, anon, authenticated;

create trigger trg_institute_employees_enforce_limit
  before insert or update of status, institute_id on public.institute_employees
  for each row
  execute function private.enforce_employee_entitlement_limit();

-- ---------------------------------------------------------------------------
-- 10. Reconcile create_additional_institute with Atomic Owner Quota Enforcement
-- ---------------------------------------------------------------------------
drop function if exists public.create_additional_institute(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text
);

create or replace function public.create_additional_institute(
  p_auth_id uuid,
  p_name text,
  p_owner_first_name text default null,
  p_owner_last_name text default null,
  p_slug text default null,
  p_legal_name text default null,
  p_description text default null,
  p_email text default null,
  p_phone text default null,
  p_gstin text default null,
  p_address text default null,
  p_city text default null,
  p_state text default null,
  p_postal_code text default null,
  p_country_code text default 'IN',
  p_timezone text default 'Asia/Kolkata',
  p_currency text default 'INR',
  p_branch_name text default 'Main Branch',
  p_branch_code text default 'MAIN',
  p_enforce_entitlement boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth_email text;
  v_auth_phone text;
  v_auth_status text;
  v_existing_first_name text;
  v_existing_last_name text;
  v_institute_id uuid := gen_random_uuid();
  v_owner_member_id uuid := gen_random_uuid();
  v_code text;
  v_slug text;
  v_institute public.institutes%rowtype;
  v_member public.institute_members%rowtype;
  v_branch public.institute_branches%rowtype;
  v_roles jsonb;
begin
  select a.email, a.phone, a.status
    into v_auth_email, v_auth_phone, v_auth_status
  from public.institute_auth a
  where a.id = p_auth_id
  for update;

  if not found or v_auth_status <> 'active' then
    raise exception 'ACTIVE_ACCOUNT_REQUIRED'
      using errcode = '42501';
  end if;

  select m.first_name, m.last_name
    into v_existing_first_name, v_existing_last_name
  from public.institute_members m
  where m.auth_id = p_auth_id
  order by m.created_at asc
  limit 1;

  if not found then
    raise exception 'ONBOARDING_REQUIRED'
      using errcode = 'P0001';
  end if;

  if p_enforce_entitlement then
    perform private.lock_and_assert_owner_limit(p_auth_id, 'institutes.limit', 1);
  end if;

  select out_code, out_slug
    into v_code, v_slug
  from private.allocate_institute_identifiers(p_name, p_slug);

  insert into public.institutes (
    id,
    owner_member_id,
    code,
    slug,
    name,
    legal_name,
    description,
    email,
    phone,
    gstin,
    address,
    city,
    state,
    postal_code,
    country_code,
    timezone,
    currency,
    settings,
    status
  ) values (
    v_institute_id,
    v_owner_member_id,
    v_code,
    v_slug,
    btrim(p_name),
    nullif(btrim(p_legal_name), ''),
    nullif(btrim(p_description), ''),
    coalesce(nullif(lower(btrim(p_email)), ''), v_auth_email),
    coalesce(nullif(btrim(p_phone), ''), v_auth_phone),
    nullif(upper(btrim(p_gstin)), ''),
    nullif(btrim(p_address), ''),
    nullif(btrim(p_city), ''),
    nullif(btrim(p_state), ''),
    nullif(btrim(p_postal_code), ''),
    upper(btrim(coalesce(nullif(p_country_code, ''), 'IN'))),
    btrim(coalesce(nullif(p_timezone, ''), 'Asia/Kolkata')),
    upper(btrim(coalesce(nullif(p_currency, ''), 'INR'))),
    jsonb_build_object(
      'onboarding',
      jsonb_build_object('completed', true, 'completed_at', now())
    ),
    'active'
  )
  returning * into v_institute;

  insert into public.institute_members (
    id,
    institute_id,
    auth_id,
    first_name,
    last_name,
    email,
    phone,
    branch_access_type,
    status
  ) values (
    v_owner_member_id,
    v_institute_id,
    p_auth_id,
    coalesce(nullif(btrim(p_owner_first_name), ''), v_existing_first_name),
    coalesce(nullif(btrim(p_owner_last_name), ''), v_existing_last_name),
    v_auth_email,
    v_auth_phone,
    'all',
    'active'
  )
  returning * into v_member;

  insert into public.institute_branches (
    institute_id,
    code,
    name,
    email,
    phone,
    address,
    city,
    state,
    postal_code,
    is_default,
    status
  ) values (
    v_institute_id,
    upper(btrim(coalesce(nullif(p_branch_code, ''), 'MAIN'))),
    btrim(coalesce(nullif(p_branch_name, ''), 'Main Branch')),
    v_institute.email,
    v_institute.phone,
    v_institute.address,
    v_institute.city,
    v_institute.state,
    v_institute.postal_code,
    true,
    'active'
  )
  returning * into v_branch;

  v_roles := private.initialize_institute_roles(v_institute_id);

  return jsonb_build_object(
    'institute', to_jsonb(v_institute),
    'owner_membership', to_jsonb(v_member),
    'default_branch', to_jsonb(v_branch),
    'roles', v_roles
  );
end;
$$;

revoke all on function public.create_additional_institute(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, boolean
) from public, anon, authenticated;

grant execute on function public.create_additional_institute(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, boolean
) to service_role;

-- ---------------------------------------------------------------------------
-- 11. Authorized Subscription Lifecycle & Override RPCs (Platform Admin / Trusted Workflows)
-- ---------------------------------------------------------------------------
create or replace function public.activate_owner_subscription(
  p_owner_auth_id uuid,
  p_plan_version_id uuid,
  p_payment_confirmed boolean,
  p_payment_reference text,
  p_agreed_price numeric default null,
  p_starts_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_auth_status text;
  v_version public.platform_plan_versions%rowtype;
  v_plan_status text;
  v_existing_effective uuid;
  v_prev_id uuid;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_code text;
  v_sub public.platform_subscriptions%rowtype;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is not null then
    if not private.has_platform_permission('subscriptions.manage') then
      raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
    end if;
  elsif current_user <> 'service_role' then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_payment_confirmed is not true or nullif(btrim(coalesce(p_payment_reference, '')), '') is null then
    raise exception 'PAYMENT_CONFIRMATION_REQUIRED: Confirmed payment is required before subscription activation'
      using errcode = '42501';
  end if;

  select a.status into v_auth_status
  from public.institute_auth a
  where a.id = p_owner_auth_id
  for update;

  if not found then
    raise exception 'OWNER_ACCOUNT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_auth_status <> 'active' then
    raise exception 'OWNER_ACCOUNT_NOT_ACTIVE: Active owner authentication account is required'
      using errcode = '42501';
  end if;

  perform private.sync_owner_subscription_lifecycle(p_owner_auth_id);

  select s.id into v_existing_effective
  from public.platform_subscriptions s
  where s.owner_auth_id = p_owner_auth_id
    and s.status in ('active', 'scheduled')
    and s.ends_at > now()
  limit 1;

  if v_existing_effective is not null then
    raise exception 'ACTIVE_SUBSCRIPTION_EXISTS: Owner already has an active or scheduled subscription; renew instead'
      using errcode = '23505';
  end if;

  select v.* into v_version
  from public.platform_plan_versions v
  where v.id = p_plan_version_id;

  if not found then
    raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select p.status into v_plan_status
  from public.platform_plans p
  where p.id = v_version.plan_id;

  if v_plan_status <> 'active' or v_version.status <> 'published' or v_version.effective_from > now() then
    raise exception 'PLAN_VERSION_NOT_ELIGIBLE: Plan must be active and version must be published and effective'
      using errcode = '23514';
  end if;

  v_starts_at := coalesce(p_starts_at, now());
  v_ends_at := case
    when v_version.billing_interval = 'monthly' then v_starts_at + interval '1 month'
    else v_starts_at + interval '1 year'
  end;

  if v_ends_at <= now() then
    raise exception 'INVALID_SUBSCRIPTION_PERIOD: Subscription end time must be in the future'
      using errcode = '23514';
  end if;

  select s.id into v_prev_id
  from public.platform_subscriptions s
  where s.owner_auth_id = p_owner_auth_id
  order by s.ends_at desc, s.created_at desc
  limit 1;

  v_code := private.allocate_subscription_code();

  insert into public.platform_subscriptions (
    owner_auth_id,
    plan_version_id,
    previous_subscription_id,
    subscription_code,
    agreed_price,
    currency,
    billing_interval,
    starts_at,
    ends_at,
    trial_ends_at,
    grace_ends_at,
    auto_renew,
    status,
    created_by
  ) values (
    p_owner_auth_id,
    v_version.id,
    v_prev_id,
    v_code,
    coalesce(p_agreed_price, v_version.price),
    v_version.currency,
    v_version.billing_interval,
    v_starts_at,
    v_ends_at,
    null,
    null,
    false,
    case when v_starts_at > now() then 'scheduled' else 'active' end,
    v_actor_id
  )
  returning * into v_sub;

  return to_jsonb(v_sub);
end;
$$;

revoke all on function public.activate_owner_subscription(
  uuid, uuid, boolean, text, numeric, timestamptz
) from public, anon;

grant execute on function public.activate_owner_subscription(
  uuid, uuid, boolean, text, numeric, timestamptz
) to authenticated, service_role;

create or replace function public.renew_owner_subscription(
  p_subscription_id uuid,
  p_plan_version_id uuid default null,
  p_payment_confirmed boolean default false,
  p_payment_reference text default null,
  p_agreed_price numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_target public.platform_subscriptions%rowtype;
  v_auth_status text;
  v_latest public.platform_subscriptions%rowtype;
  v_plan_version_id uuid;
  v_version public.platform_plan_versions%rowtype;
  v_plan_status text;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_prev_id uuid;
  v_status text;
  v_code text;
  v_created public.platform_subscriptions%rowtype;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is not null then
    if not private.has_platform_permission('subscriptions.manage') then
      raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
    end if;
  elsif current_user <> 'service_role' then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_payment_confirmed is not true or nullif(btrim(coalesce(p_payment_reference, '')), '') is null then
    raise exception 'PAYMENT_CONFIRMATION_REQUIRED: Confirmed payment is required before subscription renewal'
      using errcode = '42501';
  end if;

  select s.* into v_target
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select a.status into v_auth_status
  from public.institute_auth a
  where a.id = v_target.owner_auth_id
  for update;

  if not found or v_auth_status <> 'active' then
    raise exception 'OWNER_ACCOUNT_NOT_ACTIVE: Active owner authentication account is required'
      using errcode = '42501';
  end if;

  perform private.sync_owner_subscription_lifecycle(v_target.owner_auth_id);

  select s.* into v_target
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if v_target.status in ('cancelled', 'superseded') then
    raise exception 'SUBSCRIPTION_NOT_RENEWABLE: Cancelled or superseded subscriptions cannot be renewed directly; activate a new subscription'
      using errcode = '42501';
  end if;

  -- Check the furthest active or scheduled period for early renewal extension
  select s.* into v_latest
  from public.platform_subscriptions s
  where s.owner_auth_id = v_target.owner_auth_id
    and s.status in ('active', 'scheduled')
    and s.ends_at > now()
  order by s.ends_at desc, s.created_at desc
  limit 1;

  if v_latest.id is not null then
    if v_target.status = 'expired' then
      raise exception 'STALE_SUBSCRIPTION_REFERENCE: Renew from the current active or scheduled subscription'
        using errcode = '23505';
    end if;
    -- Early renewal extends directly from the current subscription chain's expiry
    v_starts_at := v_latest.ends_at;
    v_prev_id := v_latest.id;
    v_status := 'scheduled';
  else
    -- Expired subscription with no upcoming renewal activates immediately
    v_starts_at := now();
    v_prev_id := v_target.id;
    v_status := 'active';
  end if;

  v_plan_version_id := coalesce(p_plan_version_id, v_target.plan_version_id);

  select v.* into v_version
  from public.platform_plan_versions v
  where v.id = v_plan_version_id;

  if not found then
    raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select p.status into v_plan_status
  from public.platform_plans p
  where p.id = v_version.plan_id;

  if v_plan_status <> 'active' or v_version.status <> 'published' or v_version.effective_from > now() then
    raise exception 'PLAN_VERSION_NOT_ELIGIBLE: Renewal requires an active plan and effective published plan version'
      using errcode = '23514';
  end if;

  v_ends_at := case
    when v_version.billing_interval = 'monthly' then v_starts_at + interval '1 month'
    else v_starts_at + interval '1 year'
  end;

  v_code := private.allocate_subscription_code();

  insert into public.platform_subscriptions (
    owner_auth_id,
    plan_version_id,
    previous_subscription_id,
    subscription_code,
    agreed_price,
    currency,
    billing_interval,
    starts_at,
    ends_at,
    trial_ends_at,
    grace_ends_at,
    auto_renew,
    status,
    created_by
  ) values (
    v_target.owner_auth_id,
    v_version.id,
    v_prev_id,
    v_code,
    coalesce(p_agreed_price, v_version.price),
    v_version.currency,
    v_version.billing_interval,
    v_starts_at,
    v_ends_at,
    null,
    null,
    false,
    v_status,
    v_actor_id
  )
  returning * into v_created;

  return to_jsonb(v_created);
end;
$$;

revoke all on function public.renew_owner_subscription(
  uuid, uuid, boolean, text, numeric
) from public, anon;

grant execute on function public.renew_owner_subscription(
  uuid, uuid, boolean, text, numeric
) to authenticated, service_role;

create or replace function public.cancel_owner_subscription(
  p_subscription_id uuid,
  p_reason text,
  p_cancel_scheduled_renewals boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_updated public.platform_subscriptions%rowtype;
  v_clean_reason text;
  v_now timestamptz := now();
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is not null then
    if not private.has_platform_permission('subscriptions.manage') then
      raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
    end if;
  elsif current_user <> 'service_role' then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  v_clean_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_clean_reason is null then
    raise exception 'CANCELLATION_REASON_REQUIRED' using errcode = '22023';
  end if;

  select s.* into v_sub
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform 1
  from public.institute_auth a
  where a.id = v_sub.owner_auth_id
  for update;

  perform private.sync_owner_subscription_lifecycle(v_sub.owner_auth_id);

  select s.* into v_sub
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if v_sub.status not in ('active', 'scheduled') then
    raise exception 'SUBSCRIPTION_NOT_CANCELLABLE: Only active or scheduled subscriptions can be cancelled'
      using errcode = '42501';
  end if;

  if v_sub.status = 'active' then
    if exists (
      select 1
      from public.platform_subscriptions s
      where s.owner_auth_id = v_sub.owner_auth_id
        and s.status = 'scheduled'
        and s.id <> v_sub.id
    ) then
      if p_cancel_scheduled_renewals is not true then
        raise exception 'SCHEDULED_RENEWAL_EXISTS: Cancel scheduled renewals explicitly or pass cancel_scheduled_renewals=true'
          using errcode = '23505';
      end if;

      update public.platform_subscriptions s
      set status = 'cancelled',
          cancelled_at = v_now,
          cancellation_reason = v_clean_reason
      where s.owner_auth_id = v_sub.owner_auth_id
        and s.status = 'scheduled'
        and s.id <> v_sub.id;
    end if;
  end if;

  update public.platform_subscriptions
  set status = 'cancelled',
      cancelled_at = v_now,
      cancellation_reason = v_clean_reason
  where id = p_subscription_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

revoke all on function public.cancel_owner_subscription(uuid, text, boolean) from public, anon;
grant execute on function public.cancel_owner_subscription(uuid, text, boolean) to authenticated, service_role;

create or replace function public.upsert_subscription_override(
  p_subscription_id uuid,
  p_feature_id uuid,
  p_is_enabled boolean,
  p_limit_value bigint,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_clean_reason text;
  v_row public.platform_subscription_overrides%rowtype;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('subscriptions.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  v_clean_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_clean_reason is null then
    raise exception 'OVERRIDE_REASON_REQUIRED' using errcode = '22023';
  end if;

  select s.* into v_sub
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform 1
  from public.institute_auth a
  where a.id = v_sub.owner_auth_id
  for update;

  perform private.sync_owner_subscription_lifecycle(v_sub.owner_auth_id);

  insert into public.platform_subscription_overrides (
    subscription_id,
    owner_auth_id,
    feature_id,
    is_enabled,
    limit_value,
    reason,
    created_by
  ) values (
    p_subscription_id,
    v_sub.owner_auth_id,
    p_feature_id,
    p_is_enabled,
    p_limit_value,
    v_clean_reason,
    v_actor_id
  )
  on conflict (subscription_id, feature_id) do update
  set is_enabled = excluded.is_enabled,
      limit_value = excluded.limit_value,
      reason = excluded.reason,
      created_by = excluded.created_by
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.upsert_subscription_override(uuid, uuid, boolean, bigint, text)
  from public, anon;

grant execute on function public.upsert_subscription_override(uuid, uuid, boolean, bigint, text)
  to authenticated, service_role;

create or replace function public.delete_subscription_override(
  p_subscription_id uuid,
  p_feature_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_sub public.platform_subscriptions%rowtype;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('subscriptions.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'OVERRIDE_REASON_REQUIRED' using errcode = '22023';
  end if;

  select s.* into v_sub
  from public.platform_subscriptions s
  where s.id = p_subscription_id;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform 1
  from public.institute_auth a
  where a.id = v_sub.owner_auth_id
  for update;

  perform private.sync_owner_subscription_lifecycle(v_sub.owner_auth_id);

  delete from public.platform_subscription_overrides o
  where o.subscription_id = p_subscription_id
    and o.feature_id = p_feature_id;

  if not found then
    raise exception 'OVERRIDE_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.delete_subscription_override(uuid, uuid, text) from public, anon;
grant execute on function public.delete_subscription_override(uuid, uuid, text) to authenticated, service_role;

create or replace function public.sync_platform_subscription_lifecycles(
  p_owner_auth_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_owner uuid;
  v_total_expired integer := 0;
  v_total_activated integer := 0;
  v_res jsonb;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is not null then
    if not private.has_platform_permission('subscriptions.manage') then
      raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
    end if;
  elsif current_user <> 'service_role' then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if p_owner_auth_id is not null then
    perform 1 from public.institute_auth a where a.id = p_owner_auth_id for update;
    if not found then
      raise exception 'OWNER_ACCOUNT_NOT_FOUND' using errcode = 'P0002';
    end if;
    return private.sync_owner_subscription_lifecycle(p_owner_auth_id);
  end if;

  for v_owner in
    select distinct s.owner_auth_id
    from public.platform_subscriptions s
    where (s.status in ('active', 'trial', 'past_due') and s.ends_at <= now())
       or (s.status = 'scheduled' and s.starts_at <= now())
  loop
    perform 1 from public.institute_auth a where a.id = v_owner for update;
    v_res := private.sync_owner_subscription_lifecycle(v_owner);
    v_total_expired := v_total_expired + coalesce((v_res ->> 'expired_count')::integer, 0);
    v_total_activated := v_total_activated + coalesce((v_res ->> 'activated_count')::integer, 0);
  end loop;

  return jsonb_build_object(
    'expired_count', v_total_expired,
    'activated_count', v_total_activated
  );
end;
$$;

revoke all on function public.sync_platform_subscription_lifecycles(uuid) from public, anon;
grant execute on function public.sync_platform_subscription_lifecycles(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. Member-Safe Institute Entitlement & Usage Snapshot RPC
--     Resolves via the institute's primary owner without exposing commercial terms
--     or unrelated institutes to non-owner members.
-- ---------------------------------------------------------------------------
create or replace function public.get_institute_entitlement_snapshot(p_institute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_is_member boolean;
  v_inst_status text;
  v_owner_auth_id uuid;
  v_sub public.platform_subscriptions%rowtype;
  v_latest public.platform_subscriptions%rowtype;
  v_plan_code text;
  v_plan_name text;
  v_derived_status text := 'unsubscribed';
  v_is_effective boolean := false;
  v_entitlements jsonb := '[]'::jsonb;
  v_branches_used bigint := 0;
  v_employees_used bigint := 0;
  v_students_used bigint := 0;
begin
  if current_user <> 'service_role' then
    v_is_member := p_institute_id in (select private.user_institute_ids());
    if v_is_member is not true then
      raise exception 'INSTITUTE_ACCESS_DENIED' using errcode = '42501';
    end if;
  end if;

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id;

  if not found or v_inst_status = 'deactivated' then
    raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_owner_auth_id := private.resolve_institute_owner_auth_id(p_institute_id);

  if v_owner_auth_id is not null then
    select * into v_sub
    from private.resolve_owner_effective_subscription(v_owner_auth_id);

    if v_sub.id is not null then
      v_is_effective := true;
      v_derived_status := 'active';

      select p.code, p.name into v_plan_code, v_plan_name
      from public.platform_plan_versions pv
      inner join public.platform_plans p on p.id = pv.plan_id
      where pv.id = v_sub.plan_version_id;

      select coalesce(jsonb_agg(
        jsonb_build_object(
          'feature_id', f.id,
          'feature_key', f.key,
          'feature_name', f.name,
          'feature_type', f.feature_type,
          'entitlement_scope', f.entitlement_scope,
          'unit', f.unit,
          'is_enabled', coalesce(o.is_enabled, pe.is_enabled, false),
          'limit_value', case
            when not coalesce(o.is_enabled, pe.is_enabled, false) then null
            when o.feature_id is not null then o.limit_value
            else pe.limit_value
          end,
          'unlimited', (
            f.feature_type = 'limit'
            and coalesce(o.is_enabled, pe.is_enabled, false)
            and (
              case
                when o.feature_id is not null then o.limit_value
                else pe.limit_value
              end
            ) is null
          ),
          'source', case
            when o.feature_id is not null then 'override'
            when pe.feature_id is not null then 'plan'
            else 'default_disabled'
          end
        ) order by f.key
      ), '[]'::jsonb)
      into v_entitlements
      from public.platform_features f
      left join public.platform_subscription_overrides o
        on o.subscription_id = v_sub.id
       and o.feature_id = f.id
      left join public.platform_plan_entitlements pe
        on pe.plan_version_id = v_sub.plan_version_id
       and pe.feature_id = f.id
      where f.status = 'active';
    else
      select s.* into v_latest
      from public.platform_subscriptions s
      where s.owner_auth_id = v_owner_auth_id
        and s.starts_at <= now()
      order by s.ends_at desc, s.created_at desc
      limit 1;

      if v_latest.id is not null then
        if v_latest.status = 'cancelled' then
          v_derived_status := 'cancelled';
        elsif v_latest.ends_at <= now() or v_latest.status = 'expired' then
          v_derived_status := 'expired';
        end if;
      end if;

      select coalesce(jsonb_agg(
        jsonb_build_object(
          'feature_id', f.id,
          'feature_key', f.key,
          'feature_name', f.name,
          'feature_type', f.feature_type,
          'entitlement_scope', f.entitlement_scope,
          'unit', f.unit,
          'is_enabled', false,
          'limit_value', null,
          'unlimited', false,
          'source', 'default_disabled'
        ) order by f.key
      ), '[]'::jsonb)
      into v_entitlements
      from public.platform_features f
      where f.status = 'active';
    end if;
  end if;

  v_branches_used := coalesce(private.get_institute_resource_count(p_institute_id, 'branches.limit'), 0);
  v_employees_used := coalesce(private.get_institute_resource_count(p_institute_id, 'employees.limit'), 0);
  v_students_used := coalesce(private.get_institute_resource_count(p_institute_id, 'students.limit'), 0);

  return jsonb_build_object(
    'institute_id', p_institute_id,
    'institute_status', v_inst_status,
    'owner_auth_id', v_owner_auth_id,
    'subscription_status', v_derived_status,
    'is_effective', v_is_effective,
    'business_operations_enabled', (v_is_effective and v_inst_status = 'active'),
    'subscription', case
      when v_sub.id is null then null
      else jsonb_build_object(
        'id', v_sub.id,
        'billing_interval', v_sub.billing_interval,
        'starts_at', v_sub.starts_at,
        'ends_at', v_sub.ends_at,
        'status', v_derived_status,
        'plan', jsonb_build_object(
          'code', v_plan_code,
          'name', v_plan_name
        )
      )
    end,
    'entitlements', v_entitlements,
    'usage', jsonb_build_object(
      'branches.limit', v_branches_used,
      'employees.limit', v_employees_used,
      'students.limit', v_students_used
    )
  );
end;
$$;

revoke all on function public.get_institute_entitlement_snapshot(uuid) from public, anon;
grant execute on function public.get_institute_entitlement_snapshot(uuid) to authenticated, service_role;
