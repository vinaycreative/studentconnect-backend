-- Migration 3: Institutes, Branches, Members, and Circular Owner Integrity
-- Sequence (01-foundation.md §16):
--   4. institutes (with staged owner constraint)
--   5. institute_branches
--   6. institute_members
--   7. Complete institute owner foreign key & lifecycle integrity triggers

-- 4. institutes: Root tenant and authoritative customer entity.
create table public.institutes (
  id uuid primary key default gen_random_uuid(),
  owner_member_id uuid not null,
  code text not null,
  slug text not null,
  name text not null,
  legal_name text null,
  description text null,
  email text null,
  phone text null,
  gstin text null,
  address text null,
  city text null,
  state text null,
  postal_code text null,
  country_code text not null default 'IN',
  timezone text not null default 'Asia/Kolkata',
  currency text not null default 'INR',
  branding jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_institutes_code unique (code),
  constraint uq_institutes_slug unique (slug),
  constraint chk_institutes_code_nonempty check (btrim(code) <> ''),
  constraint chk_institutes_slug_format check (
    btrim(slug) <> ''
    and slug = lower(btrim(slug))
    and slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
  ),
  constraint chk_institutes_name_nonempty check (btrim(name) <> ''),
  constraint chk_institutes_country_code check (country_code ~ '^[A-Z]{2}$'),
  constraint chk_institutes_currency check (currency ~ '^[A-Z]{3}$'),
  constraint chk_institutes_timezone_nonempty check (btrim(timezone) <> ''),
  constraint chk_institutes_branding_object check (jsonb_typeof(branding) = 'object'),
  constraint chk_institutes_settings_object check (jsonb_typeof(settings) = 'object'),
  constraint chk_institutes_status check (status in ('pending', 'active', 'suspended', 'deactivated'))
);

create index idx_institutes_status
  on public.institutes (status);

create index idx_institutes_created_at
  on public.institutes (created_at);

create index idx_institutes_owner_member_id
  on public.institutes (owner_member_id);

create trigger trg_institutes_set_updated_at
  before update on public.institutes
  for each row
  execute function private.set_updated_at();

-- 5. institute_branches: Operational branches belonging to an institute.
create table public.institute_branches (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  code text not null,
  name text not null,
  email text null,
  phone text null,
  address text null,
  city text null,
  state text null,
  postal_code text null,
  is_default boolean not null default false,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_institute_branches_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint uq_institute_branches_institute_id_id unique (institute_id, id),
  constraint uq_institute_branches_institute_id_code unique (institute_id, code),
  constraint chk_institute_branches_code_nonempty check (btrim(code) <> ''),
  constraint chk_institute_branches_name_nonempty check (btrim(name) <> ''),
  constraint chk_institute_branches_status check (status in ('active', 'inactive', 'archived')),
  constraint chk_institute_branches_default_must_be_active check (not is_default or status = 'active')
);

create unique index uq_institute_branches_default_per_institute
  on public.institute_branches (institute_id)
  where is_default = true;

create index idx_institute_branches_institute_status
  on public.institute_branches (institute_id, status);

create trigger trg_institute_branches_set_updated_at
  before update on public.institute_branches
  for each row
  execute function private.set_updated_at();

-- 6. institute_members: Common institute-specific personal profile and membership.
create table public.institute_members (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  auth_id uuid null,
  first_name text not null,
  last_name text null,
  email text null,
  phone text null,
  avatar_url text null,
  date_of_birth date null,
  gender text null,
  address text null,
  branch_access_type text not null default 'selected',
  notification_preferences jsonb not null default '{}'::jsonb,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_institute_members_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_members_auth
    foreign key (auth_id) references public.institute_auth (id) on delete restrict,
  constraint uq_institute_members_institute_id_id unique (institute_id, id),
  constraint chk_institute_members_first_name_nonempty check (btrim(first_name) <> ''),
  constraint chk_institute_members_branch_access_type check (branch_access_type in ('all', 'selected')),
  constraint chk_institute_members_notification_preferences_object check (
    jsonb_typeof(notification_preferences) = 'object'
  ),
  constraint chk_institute_members_status check (status in ('active', 'inactive', 'archived'))
);

create unique index uq_institute_members_institute_auth_id
  on public.institute_members (institute_id, auth_id)
  where auth_id is not null;

create index idx_institute_members_auth_id
  on public.institute_members (auth_id)
  where auth_id is not null;

create index idx_institute_members_institute_status
  on public.institute_members (institute_id, status);

create trigger trg_institute_members_set_updated_at
  before update on public.institute_members
  for each row
  execute function private.set_updated_at();

-- 7. Complete circular tenant-aware institute owner FK (deferred for atomic onboarding).
alter table public.institutes
  add constraint fk_institutes_owner_member
  foreign key (id, owner_member_id)
  references public.institute_members (institute_id, id)
  on delete restrict
  deferrable initially deferred;

-- Enforce that an institute owner membership remains active and linked to a non-disabled auth account.
create or replace function private.enforce_institute_owner_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_institute_id uuid;
  v_institute_status text;
  v_owner_member_id uuid;
  v_member_status text;
  v_auth_id uuid;
  v_auth_status text;
begin
  if tg_table_name = 'institutes' then
    v_institute_id := new.id;
  elsif tg_table_name = 'institute_members' then
    v_institute_id := coalesce(new.institute_id, old.institute_id);
  else
    return null;
  end if;

  select i.status, i.owner_member_id
    into v_institute_status, v_owner_member_id
  from public.institutes i
  where i.id = v_institute_id;

  if not found or v_institute_status = 'deactivated' then
    return null;
  end if;

  select m.status, m.auth_id, a.status
    into v_member_status, v_auth_id, v_auth_status
  from public.institute_members m
  left join public.institute_auth a on a.id = m.auth_id
  where m.institute_id = v_institute_id
    and m.id = v_owner_member_id;

  if not found or v_member_status <> 'active' or v_auth_id is null or v_auth_status = 'disabled' then
    raise exception 'Institute % must reference an active owner membership linked to an eligible authentication account', v_institute_id
      using errcode = '23514';
  end if;

  return null;
end;
$$;

revoke all on function private.enforce_institute_owner_integrity() from public, anon, authenticated;

create constraint trigger trg_institutes_validate_owner
  after insert or update of owner_member_id, status on public.institutes
  deferrable initially deferred
  for each row
  execute function private.enforce_institute_owner_integrity();

create constraint trigger trg_institute_members_protect_owner
  after update of status, auth_id, institute_id or delete on public.institute_members
  deferrable initially deferred
  for each row
  execute function private.enforce_institute_owner_integrity();

-- Prevent deactivating or removing the default branch of a non-deactivated institute without assigning a replacement.
create or replace function private.enforce_default_branch_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_institute_status text;
  v_has_active_default boolean;
begin
  if old.is_default is not true then
    return null;
  end if;

  if tg_op = 'UPDATE' and new.institute_id = old.institute_id and new.is_default is true and new.status = 'active' then
    return null;
  end if;

  select i.status
    into v_institute_status
  from public.institutes i
  where i.id = old.institute_id;

  if not found or v_institute_status = 'deactivated' then
    return null;
  end if;

  select exists (
    select 1
    from public.institute_branches b
    where b.institute_id = old.institute_id
      and b.is_default = true
      and b.status = 'active'
  ) into v_has_active_default;

  if not v_has_active_default then
    raise exception 'Institute % must retain at least one active default branch', old.institute_id
      using errcode = '23514';
  end if;

  return null;
end;
$$;

revoke all on function private.enforce_default_branch_integrity() from public, anon, authenticated;

create constraint trigger trg_institute_branches_enforce_default
  after update of is_default, status, institute_id or delete on public.institute_branches
  deferrable initially deferred
  for each row
  execute function private.enforce_default_branch_integrity();
