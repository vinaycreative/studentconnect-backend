-- Migration 7: Institute Auth Activation Reconciliation, Foundation Permissions, and Atomic Onboarding RPCs
-- Authority: docs/DECISIONS.md, docs/database/01-foundation.md

-- 1. Reconcile institute_auth for password-less pending registration and hashed single-use activation tokens.
alter table public.institute_auth
  alter column password_hash drop not null,
  add column if not exists activation_token_hash text null,
  add column if not exists activation_token_expires_at timestamptz null,
  add column if not exists activation_sent_at timestamptz null;

alter table public.institute_auth
  drop constraint if exists chk_institute_auth_password_hash_nonempty,
  drop constraint if exists chk_institute_auth_active_requires_password,
  drop constraint if exists chk_institute_auth_activation_token_pair;

alter table public.institute_auth
  add constraint chk_institute_auth_password_hash_nonempty
    check (password_hash is null or btrim(password_hash) <> ''),
  add constraint chk_institute_auth_active_requires_password
    check (status <> 'active' or (password_hash is not null and btrim(password_hash) <> '')),
  add constraint chk_institute_auth_activation_token_pair
    check (
      (activation_token_hash is null and activation_token_expires_at is null)
      or (
        activation_token_hash is not null
        and btrim(activation_token_hash) <> ''
        and activation_token_expires_at is not null
      )
    );

create unique index if not exists uq_institute_auth_activation_token_hash
  on public.institute_auth (activation_token_hash)
  where activation_token_hash is not null;

-- 2. Seed approved Foundation permission keys referenced by RLS policies (20261201103747).
insert into public.institute_permissions (key, module, description)
values
  ('institute.update', 'institute', 'Update institute profile and configuration'),
  ('branches.manage', 'branches', 'Create, update, and manage institute branches and branch access'),
  ('members.manage', 'members', 'Create, update, and manage institute members'),
  ('employees.manage', 'employees', 'Create, update, and manage institute employee profiles'),
  ('professors.manage', 'professors', 'Create, update, and manage institute professor profiles'),
  ('roles.manage', 'roles', 'Create, update, and assign institute roles and permissions')
on conflict (key) do nothing;

-- 3. Internal helper to allocate a unique institute code and slug.
create or replace function private.allocate_institute_identifiers(
  p_name text,
  p_requested_slug text default null,
  out out_code text,
  out out_slug text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt integer;
  v_candidate text;
  v_base_slug text;
begin
  for v_attempt in 1..10 loop
    v_candidate := 'INST-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (select 1 from public.institutes i where i.code = v_candidate) then
      out_code := v_candidate;
      exit;
    end if;
  end loop;

  if out_code is null then
    raise exception 'Unable to allocate unique institute code'
      using errcode = '23505';
  end if;

  if nullif(btrim(p_requested_slug), '') is not null then
    out_slug := lower(btrim(p_requested_slug));
  else
    v_base_slug := trim(both '-' from regexp_replace(lower(btrim(coalesce(p_name, ''))), '[^a-z0-9]+', '-', 'g'));
    if v_base_slug = '' then
      v_base_slug := 'institute';
    end if;
    v_base_slug := left(v_base_slug, 64);
    out_slug := v_base_slug;

    if exists (select 1 from public.institutes i where i.slug = out_slug) then
      for v_attempt in 1..10 loop
        v_candidate := left(v_base_slug, 55) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
        if not exists (select 1 from public.institutes i where i.slug = v_candidate) then
          out_slug := v_candidate;
          exit;
        end if;
      end loop;
    end if;
  end if;
end;
$$;

revoke all on function private.allocate_institute_identifiers(text, text) from public, anon, authenticated;

-- 4. Internal helper to initialize predefined roles and approved permission mappings for an institute.
create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_role_id uuid;
  v_roles jsonb;
begin
  with inserted_roles as (
    insert into public.institute_roles (institute_id, name, description, system_key, status)
    values
      (p_institute_id, 'Administrator', 'Full administrative access across the institute', 'administrator', 'active'),
      (p_institute_id, 'Receptionist', 'Front-desk enquiries, admissions, and visitor coordination', 'receptionist', 'active'),
      (p_institute_id, 'Accountant', 'Fee collection, receipts, and financial reporting', 'accountant', 'active'),
      (p_institute_id, 'Counselor', 'Lead management, student counseling, and follow-ups', 'counselor', 'active'),
      (p_institute_id, 'Professor', 'Academic instruction, attendance, and assessments', 'professor', 'active')
    returning *
  )
  select
    (select r.id from inserted_roles r where r.system_key = 'administrator'),
    coalesce(jsonb_agg(to_jsonb(r) order by r.name), '[]'::jsonb)
    into v_admin_role_id, v_roles
  from inserted_roles r;

  -- Grant approved Foundation permissions to the predefined Administrator role.
  if v_admin_role_id is not null then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, v_admin_role_id, p.id
    from public.institute_permissions p
    on conflict (role_id, permission_id) do nothing;
  end if;

  return v_roles;
end;
$$;

revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;

-- 5. Public self-service registration RPC (atomically creates pending auth + pending institute + owner + branch + roles).
drop function if exists public.onboard_institute(
  uuid, text, text, boolean, text, text, text, text, text, text, text, text, text, text,
  text, text, text, text, text, text, text, text, text, text, text, text, text, text
);

create or replace function public.register_institute(
  p_first_name text,
  p_last_name text,
  p_email text,
  p_phone text,
  p_institute_name text,
  p_city text,
  p_state text,
  p_activation_token_hash text,
  p_activation_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth_id uuid := gen_random_uuid();
  v_institute_id uuid := gen_random_uuid();
  v_owner_member_id uuid := gen_random_uuid();
  v_code text;
  v_slug text;
  v_auth public.institute_auth%rowtype;
  v_institute public.institutes%rowtype;
  v_member public.institute_members%rowtype;
  v_branch public.institute_branches%rowtype;
  v_roles jsonb;
begin
  -- 1. Create pending password-less institute_auth with hashed activation token.
  insert into public.institute_auth (
    id,
    email,
    phone,
    password_hash,
    status,
    activation_token_hash,
    activation_token_expires_at,
    activation_sent_at
  ) values (
    v_auth_id,
    lower(btrim(p_email)),
    btrim(p_phone),
    null,
    'pending',
    p_activation_token_hash,
    p_activation_expires_at,
    now()
  )
  returning * into v_auth;

  -- 2. Allocate unique institute code and slug.
  select out_code, out_slug
    into v_code, v_slug
  from private.allocate_institute_identifiers(p_institute_name, null);

  -- 3. Create pending institute (owner FK is DEFERRABLE INITIALLY DEFERRED).
  insert into public.institutes (
    id,
    owner_member_id,
    code,
    slug,
    name,
    email,
    phone,
    city,
    state,
    settings,
    status
  ) values (
    v_institute_id,
    v_owner_member_id,
    v_code,
    v_slug,
    btrim(p_institute_name),
    v_auth.email,
    v_auth.phone,
    btrim(p_city),
    btrim(p_state),
    jsonb_build_object('onboarding', jsonb_build_object('completed', false)),
    'pending'
  )
  returning * into v_institute;

  -- 4. Create primary owner membership linked to auth account.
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
    v_auth_id,
    btrim(p_first_name),
    nullif(btrim(p_last_name), ''),
    v_auth.email,
    v_auth.phone,
    'all',
    'active'
  )
  returning * into v_member;

  -- 5. Automatically initialize default branch.
  insert into public.institute_branches (
    institute_id,
    code,
    name,
    email,
    phone,
    city,
    state,
    is_default,
    status
  ) values (
    v_institute_id,
    'MAIN',
    'Main Branch',
    v_institute.email,
    v_institute.phone,
    v_institute.city,
    v_institute.state,
    true,
    'active'
  )
  returning * into v_branch;

  -- 6. Initialize predefined roles and approved permission mappings.
  v_roles := private.initialize_institute_roles(v_institute_id);

  return jsonb_build_object(
    'account', jsonb_build_object(
      'id', v_auth.id,
      'email', v_auth.email,
      'phone', v_auth.phone,
      'email_verified_at', v_auth.email_verified_at,
      'phone_verified_at', v_auth.phone_verified_at,
      'status', v_auth.status,
      'last_login_at', v_auth.last_login_at,
      'created_at', v_auth.created_at,
      'updated_at', v_auth.updated_at
    ),
    'institute', to_jsonb(v_institute),
    'owner_membership', to_jsonb(v_member),
    'default_branch', to_jsonb(v_branch),
    'roles', v_roles
  );
end;
$$;

revoke all on function public.register_institute(
  text, text, text, text, text, text, text, text, timestamptz
) from public, anon, authenticated;

grant execute on function public.register_institute(
  text, text, text, text, text, text, text, text, timestamptz
) to service_role;

-- 6. Additional institute creation RPC for existing active owners (subject to backend entitlement validation).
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
  p_branch_code text default 'MAIN'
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
  uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text
) from public, anon, authenticated;

grant execute on function public.create_additional_institute(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text
) to service_role;
