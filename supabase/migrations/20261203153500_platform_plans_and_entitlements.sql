-- Migration 9: Platform Subscription Plans, Versions, Features, and Entitlements (07-platform.md Part B §§8-11)
-- Authority: docs/database/07-platform.md, docs/DECISIONS.md (DEC-2026-010)
-- Sequence (07-platform.md §31):
--   7.  platform_plans
--   8.  platform_plan_versions
--   9.  platform_features
--   10. platform_plan_entitlements

-- ---------------------------------------------------------------------------
-- 1. platform_plans: Stable commercial subscription plan definitions
-- ---------------------------------------------------------------------------
create table public.platform_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  description text null,
  sort_order integer not null default 0,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_platform_plans_code unique (code),
  constraint chk_platform_plans_code_format check (
    btrim(code) <> ''
    and code = lower(btrim(code))
    and code ~ '^[a-z0-9]+(?:[_-][a-z0-9]+)*$'
  ),
  constraint chk_platform_plans_name_nonempty check (btrim(name) <> ''),
  constraint chk_platform_plans_sort_order_nonnegative check (sort_order >= 0),
  constraint chk_platform_plans_status check (status in ('active', 'inactive', 'archived'))
);

create index idx_platform_plans_status_sort_order
  on public.platform_plans (status, sort_order);

create trigger trg_platform_plans_set_updated_at
  before update on public.platform_plans
  for each row
  execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. platform_plan_versions: Versioned commercial terms for subscription plans
-- ---------------------------------------------------------------------------
create table public.platform_plan_versions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  version_number integer not null,
  billing_interval text not null,
  price numeric(14,2) not null,
  currency text not null,
  trial_days integer not null default 0,
  effective_from timestamptz not null,
  status text not null default 'draft',
  created_by uuid not null,
  created_at timestamptz not null default now(),

  constraint fk_platform_plan_versions_plan
    foreign key (plan_id) references public.platform_plans (id) on delete restrict,
  constraint fk_platform_plan_versions_created_by
    foreign key (created_by) references public.platform_auth (id) on delete restrict,
  constraint uq_platform_plan_versions_plan_interval_version
    unique (plan_id, billing_interval, version_number),
  constraint chk_platform_plan_versions_version_positive check (version_number > 0),
  constraint chk_platform_plan_versions_billing_interval
    check (billing_interval in ('monthly', 'annual')),
  constraint chk_platform_plan_versions_price_nonnegative check (price >= 0),
  constraint chk_platform_plan_versions_currency_format check (currency ~ '^[A-Z]{3}$'),
  constraint chk_platform_plan_versions_trial_days_nonnegative check (trial_days >= 0),
  constraint chk_platform_plan_versions_status
    check (status in ('draft', 'published', 'retired'))
);

create index idx_platform_plan_versions_plan_interval_status
  on public.platform_plan_versions (plan_id, billing_interval, status);

create index idx_platform_plan_versions_plan_effective_from
  on public.platform_plan_versions (plan_id, effective_from);

create index idx_platform_plan_versions_created_by
  on public.platform_plan_versions (created_by);

-- ---------------------------------------------------------------------------
-- 3. platform_features: Global catalog of subscription-controlled capabilities
-- ---------------------------------------------------------------------------
create table public.platform_features (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  name text not null,
  description text null,
  feature_type text not null,
  unit text null,
  status text not null default 'active',
  created_at timestamptz not null default now(),

  constraint uq_platform_features_key unique (key),
  constraint chk_platform_features_key_format check (
    btrim(key) <> ''
    and key = lower(btrim(key))
    and key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$'
  ),
  constraint chk_platform_features_name_nonempty check (btrim(name) <> ''),
  constraint chk_platform_features_type check (feature_type in ('boolean', 'limit')),
  constraint chk_platform_features_unit_by_type check (
    (feature_type = 'boolean' and unit is null)
    or (feature_type = 'limit' and unit is not null and btrim(unit) <> '')
  ),
  constraint chk_platform_features_status check (status in ('active', 'inactive', 'archived'))
);

create index idx_platform_features_status
  on public.platform_features (status);

create index idx_platform_features_type
  on public.platform_features (feature_type);

-- ---------------------------------------------------------------------------
-- 4. platform_plan_entitlements: Features included within plan versions
-- ---------------------------------------------------------------------------
create table public.platform_plan_entitlements (
  plan_version_id uuid not null,
  feature_id uuid not null,
  is_enabled boolean not null default true,
  limit_value bigint null,

  constraint pk_platform_plan_entitlements primary key (plan_version_id, feature_id),
  constraint fk_platform_plan_entitlements_version
    foreign key (plan_version_id) references public.platform_plan_versions (id) on delete cascade,
  constraint fk_platform_plan_entitlements_feature
    foreign key (feature_id) references public.platform_features (id) on delete restrict,
  constraint chk_platform_plan_entitlements_limit_nonnegative
    check (limit_value is null or limit_value >= 0)
);

create index idx_platform_plan_entitlements_feature_id
  on public.platform_plan_entitlements (feature_id);

-- ---------------------------------------------------------------------------
-- 5. Immutability & Feature-Type Consistency Triggers
-- ---------------------------------------------------------------------------
create or replace function private.protect_platform_plan_version_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'PUBLISHED_VERSION_IMMUTABLE: Only draft plan versions can be deleted'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if old.status = 'retired' then
    raise exception 'RETIRED_VERSION_IMMUTABLE: Retired plan versions cannot be modified'
      using errcode = '42501';
  end if;

  if old.status = 'published' then
    if new.status is distinct from 'retired'
       or new.id is distinct from old.id
       or new.plan_id is distinct from old.plan_id
       or new.version_number is distinct from old.version_number
       or new.billing_interval is distinct from old.billing_interval
       or new.price is distinct from old.price
       or new.currency is distinct from old.currency
       or new.trial_days is distinct from old.trial_days
       or new.effective_from is distinct from old.effective_from
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'PUBLISHED_VERSION_IMMUTABLE: Published plan versions cannot be modified except to retire'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- Draft version updates cannot reassign ownership, version number, or creation metadata
  if new.plan_id is distinct from old.plan_id
     or new.version_number is distinct from old.version_number
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'PLAN_VERSION_IMMUTABLE_METADATA: Plan version ownership metadata cannot be modified'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.protect_platform_plan_version_immutability() from public, anon, authenticated;

create trigger trg_platform_plan_versions_protect_immutable
  before update or delete on public.platform_plan_versions
  for each row
  execute function private.protect_platform_plan_version_immutability();

create or replace function private.protect_platform_feature_contract()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.key is distinct from old.key or new.feature_type is distinct from old.feature_type then
    raise exception 'FEATURE_CONTRACT_IMMUTABLE: Feature key and feature_type cannot be changed'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.protect_platform_feature_contract() from public, anon, authenticated;

create trigger trg_platform_features_protect_contract
  before update on public.platform_features
  for each row
  execute function private.protect_platform_feature_contract();

create or replace function private.validate_platform_plan_entitlement()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_version_id uuid;
  v_version_status text;
  v_feature_type text;
begin
  v_version_id := case when tg_op = 'DELETE' then old.plan_version_id else new.plan_version_id end;

  select v.status into v_version_status
  from public.platform_plan_versions v
  where v.id = v_version_id;

  if not found then
    raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_version_status <> 'draft' then
    raise exception 'PUBLISHED_ENTITLEMENTS_IMMUTABLE: Published or retired plan entitlements cannot be modified'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  select f.feature_type into v_feature_type
  from public.platform_features f
  where f.id = new.feature_id;

  if not found then
    raise exception 'FEATURE_NOT_FOUND' using errcode = '23503';
  end if;

  if v_feature_type = 'boolean' and new.limit_value is not null then
    raise exception 'BOOLEAN_FEATURE_LIMIT_MUST_BE_NULL: Boolean features must have a null limit_value'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.validate_platform_plan_entitlement() from public, anon, authenticated;

create trigger trg_platform_plan_entitlements_validate
  before insert or update or delete on public.platform_plan_entitlements
  for each row
  execute function private.validate_platform_plan_entitlement();

-- ---------------------------------------------------------------------------
-- 6. RLS & Least-Privilege Grants (Zero Anon Access)
-- ---------------------------------------------------------------------------
alter table public.platform_plans enable row level security;
alter table public.platform_plan_versions enable row level security;
alter table public.platform_features enable row level security;
alter table public.platform_plan_entitlements enable row level security;

revoke all on table
  public.platform_plans,
  public.platform_plan_versions,
  public.platform_features,
  public.platform_plan_entitlements
from public, anon, authenticated;

grant select, insert, update on table public.platform_plans to authenticated;
grant select, insert, update, delete on table public.platform_plan_versions to authenticated;
grant select, insert, update on table public.platform_features to authenticated;
grant select, insert, update, delete on table public.platform_plan_entitlements to authenticated;

grant all on table
  public.platform_plans,
  public.platform_plan_versions,
  public.platform_features,
  public.platform_plan_entitlements
to service_role;

create policy platform_plans_select_platform
  on public.platform_plans
  for select
  to authenticated
  using ((select private.current_platform_auth_id()) is not null);

create policy platform_plans_insert_authorized
  on public.platform_plans
  for insert
  to authenticated
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_plans_update_authorized
  on public.platform_plans
  for update
  to authenticated
  using ((select private.has_platform_permission('plans.manage')))
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_plan_versions_select_platform
  on public.platform_plan_versions
  for select
  to authenticated
  using ((select private.current_platform_auth_id()) is not null);

create policy platform_plan_versions_insert_authorized
  on public.platform_plan_versions
  for insert
  to authenticated
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_plan_versions_update_authorized
  on public.platform_plan_versions
  for update
  to authenticated
  using ((select private.has_platform_permission('plans.manage')))
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_plan_versions_delete_authorized
  on public.platform_plan_versions
  for delete
  to authenticated
  using ((select private.has_platform_permission('plans.manage')));

create policy platform_features_select_platform
  on public.platform_features
  for select
  to authenticated
  using ((select private.current_platform_auth_id()) is not null);

create policy platform_features_insert_authorized
  on public.platform_features
  for insert
  to authenticated
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_features_update_authorized
  on public.platform_features
  for update
  to authenticated
  using ((select private.has_platform_permission('plans.manage')))
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_plan_entitlements_select_platform
  on public.platform_plan_entitlements
  for select
  to authenticated
  using ((select private.current_platform_auth_id()) is not null);

create policy platform_plan_entitlements_insert_authorized
  on public.platform_plan_entitlements
  for insert
  to authenticated
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_plan_entitlements_update_authorized
  on public.platform_plan_entitlements
  for update
  to authenticated
  using ((select private.has_platform_permission('plans.manage')))
  with check ((select private.has_platform_permission('plans.manage')));

create policy platform_plan_entitlements_delete_authorized
  on public.platform_plan_entitlements
  for delete
  to authenticated
  using ((select private.has_platform_permission('plans.manage')));

-- ---------------------------------------------------------------------------
-- 7. Atomic Plan Version & Entitlement RPCs (Permission-Checked)
-- ---------------------------------------------------------------------------
create or replace function public.create_platform_plan_version(
  p_plan_id uuid,
  p_billing_interval text,
  p_price numeric,
  p_currency text,
  p_trial_days integer,
  p_effective_from timestamptz,
  p_entitlements jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_plan_status text;
  v_next_version integer;
  v_version public.platform_plan_versions%rowtype;
  v_item jsonb;
  v_feature_id uuid;
  v_feature_status text;
  v_is_enabled boolean;
  v_limit_value bigint;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('plans.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if jsonb_typeof(coalesce(p_entitlements, '[]'::jsonb)) <> 'array' then
    raise exception 'INVALID_ENTITLEMENTS_PAYLOAD' using errcode = '22023';
  end if;

  select p.status into v_plan_status
  from public.platform_plans p
  where p.id = p_plan_id
  for update;

  if not found then
    raise exception 'PLAN_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_plan_status = 'archived' then
    raise exception 'PLAN_ARCHIVED: Cannot create versions for an archived plan' using errcode = '42501';
  end if;

  select coalesce(max(v.version_number), 0) + 1
    into v_next_version
  from public.platform_plan_versions v
  where v.plan_id = p_plan_id
    and v.billing_interval = p_billing_interval;

  insert into public.platform_plan_versions (
    plan_id,
    version_number,
    billing_interval,
    price,
    currency,
    trial_days,
    effective_from,
    status,
    created_by
  ) values (
    p_plan_id,
    v_next_version,
    p_billing_interval,
    p_price,
    upper(btrim(p_currency)),
    p_trial_days,
    p_effective_from,
    'draft',
    v_actor_id
  )
  returning * into v_version;

  for v_item in select * from jsonb_array_elements(coalesce(p_entitlements, '[]'::jsonb))
  loop
    v_feature_id := (v_item ->> 'feature_id')::uuid;
    v_is_enabled := coalesce((v_item ->> 'is_enabled')::boolean, true);
    v_limit_value := case
      when v_item -> 'limit_value' is null or jsonb_typeof(v_item -> 'limit_value') = 'null'
        then null
      else (v_item ->> 'limit_value')::bigint
    end;

    select f.status into v_feature_status
    from public.platform_features f
    where f.id = v_feature_id;

    if not found or v_feature_status = 'archived' then
      raise exception 'INVALID_FEATURE_REFERENCE: Feature not found or archived' using errcode = '23503';
    end if;

    insert into public.platform_plan_entitlements (
      plan_version_id,
      feature_id,
      is_enabled,
      limit_value
    ) values (
      v_version.id,
      v_feature_id,
      v_is_enabled,
      v_limit_value
    );
  end loop;

  return to_jsonb(v_version);
end;
$$;

revoke all on function public.create_platform_plan_version(
  uuid, text, numeric, text, integer, timestamptz, jsonb
) from public, anon;

grant execute on function public.create_platform_plan_version(
  uuid, text, numeric, text, integer, timestamptz, jsonb
) to authenticated, service_role;

create or replace function public.set_platform_plan_version_entitlements(
  p_plan_id uuid,
  p_version_id uuid,
  p_entitlements jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version_status text;
  v_item jsonb;
  v_feature_id uuid;
  v_feature_status text;
  v_is_enabled boolean;
  v_limit_value bigint;
begin
  if private.current_platform_auth_id() is null
     or not private.has_platform_permission('plans.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  if jsonb_typeof(p_entitlements) <> 'array' then
    raise exception 'INVALID_ENTITLEMENTS_PAYLOAD' using errcode = '22023';
  end if;

  select v.status into v_version_status
  from public.platform_plan_versions v
  where v.id = p_version_id
    and v.plan_id = p_plan_id
  for update;

  if not found then
    raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_version_status <> 'draft' then
    raise exception 'PUBLISHED_ENTITLEMENTS_IMMUTABLE: Only draft plan version entitlements can be modified'
      using errcode = '42501';
  end if;

  delete from public.platform_plan_entitlements e
  where e.plan_version_id = p_version_id;

  for v_item in select * from jsonb_array_elements(p_entitlements)
  loop
    v_feature_id := (v_item ->> 'feature_id')::uuid;
    v_is_enabled := coalesce((v_item ->> 'is_enabled')::boolean, true);
    v_limit_value := case
      when v_item -> 'limit_value' is null or jsonb_typeof(v_item -> 'limit_value') = 'null'
        then null
      else (v_item ->> 'limit_value')::bigint
    end;

    select f.status into v_feature_status
    from public.platform_features f
    where f.id = v_feature_id;

    if not found or v_feature_status = 'archived' then
      raise exception 'INVALID_FEATURE_REFERENCE: Feature not found or archived' using errcode = '23503';
    end if;

    insert into public.platform_plan_entitlements (
      plan_version_id,
      feature_id,
      is_enabled,
      limit_value
    ) values (
      p_version_id,
      v_feature_id,
      v_is_enabled,
      v_limit_value
    );
  end loop;
end;
$$;

revoke all on function public.set_platform_plan_version_entitlements(uuid, uuid, jsonb)
  from public, anon;

grant execute on function public.set_platform_plan_version_entitlements(uuid, uuid, jsonb)
  to authenticated, service_role;

create or replace function public.publish_platform_plan_version(
  p_plan_id uuid,
  p_version_id uuid,
  p_retire_previous boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan_status text;
  v_version public.platform_plan_versions%rowtype;
  v_updated public.platform_plan_versions%rowtype;
begin
  if private.current_platform_auth_id() is null
     or not private.has_platform_permission('plans.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED' using errcode = '42501';
  end if;

  select p.status into v_plan_status
  from public.platform_plans p
  where p.id = p_plan_id
  for update;

  if not found then
    raise exception 'PLAN_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_plan_status = 'archived' then
    raise exception 'PLAN_ARCHIVED: Cannot publish versions for an archived plan' using errcode = '42501';
  end if;

  select * into v_version
  from public.platform_plan_versions v
  where v.id = p_version_id
    and v.plan_id = p_plan_id
  for update;

  if not found then
    raise exception 'PLAN_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_version.status <> 'draft' then
    raise exception 'VERSION_NOT_DRAFT: Only draft plan versions can be published' using errcode = '42501';
  end if;

  if p_retire_previous then
    update public.platform_plan_versions v
    set status = 'retired'
    where v.plan_id = p_plan_id
      and v.billing_interval = v_version.billing_interval
      and v.status = 'published'
      and v.id <> p_version_id;
  end if;

  update public.platform_plan_versions
  set status = 'published'
  where id = p_version_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

revoke all on function public.publish_platform_plan_version(uuid, uuid, boolean)
  from public, anon;

grant execute on function public.publish_platform_plan_version(uuid, uuid, boolean)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Seed plans.manage Permission & Stable Feature Capability Catalog
-- ---------------------------------------------------------------------------
insert into public.platform_permissions (key, module, description)
values
  ('plans.manage', 'plans', 'Create and manage subscription plans, plan versions, features, and entitlements')
on conflict (key) do nothing;

insert into public.platform_role_permissions (role_id, permission_id)
select r.id, p.id
from public.platform_roles r
cross join public.platform_permissions p
where r.system_key = 'super_admin'
  and p.key = 'plans.manage'
on conflict (role_id, permission_id) do nothing;

-- Stable capability definitions (zero hardcoded plans, prices, or commercial limits).
insert into public.platform_features (key, name, description, feature_type, unit, status)
values
  ('institutes.limit', 'Institute Limit', 'Maximum number of institutes an owner can create', 'limit', 'institutes', 'active'),
  ('branches.limit', 'Branch Limit', 'Maximum number of active branches per institute', 'limit', 'branches', 'active'),
  ('students.limit', 'Student Limit', 'Maximum number of active students per institute', 'limit', 'students', 'active'),
  ('employees.limit', 'Employee Limit', 'Maximum number of active employees per institute', 'limit', 'employees', 'active'),
  ('academic.enabled', 'Academic Management', 'Enable courses, subjects, batches, scheduling, and examinations', 'boolean', null, 'active'),
  ('fees.enabled', 'Fee Management', 'Enable student fee structures, collections, receipts, and refunds', 'boolean', null, 'active'),
  ('student_portal.enabled', 'Student Portal', 'Enable student portal login and digital student access', 'boolean', null, 'active'),
  ('website.enabled', 'Institute Website', 'Enable public institute website and CMS management', 'boolean', null, 'active'),
  ('website.custom_domain', 'Custom Domain', 'Enable custom domain provisioning for institute website', 'boolean', null, 'active')
on conflict (key) do nothing;
