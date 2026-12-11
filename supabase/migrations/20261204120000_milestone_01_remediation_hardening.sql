-- Milestone 01 Remediation & Hardening
-- Resolves:
--   H1: Authorization-aware academic summary retrieval & cross-module filtering helpers
--   H2: Platform RBAC anti-escalation safeguards at DB & service layers
--   H3: Active institute status & subscription gating inside all 7 institute RBAC RPCs
--   H4: Session-lifetime refresh-token replay detection & atomic session revocation
--   M1: Predefined system role deactivation/archival/deletion locks & Administrator permission protection
--   M4: Missing covering indexes on foreign keys
--   M5: DB-side member/staff/course filtering & onboarding eligibility summary RPCs
--   M6: Branch-unassigned selected-branch professor expertise guard
--   Low: Revoke public/anon/authenticated execution on rls_auto_enable() & tighten PostgREST write grants

-- ---------------------------------------------------------------------------
-- 1. Revoke Unnecessary Execution Grants on public.rls_auto_enable()
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'rls_auto_enable'
      and p.pronargs = 0
  ) then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. M4: Missing Foreign Key Covering Indexes
-- ---------------------------------------------------------------------------
create index if not exists idx_institute_member_invitations_accepted_auth
  on public.institute_member_invitations (accepted_auth_id);

create index if not exists idx_institute_member_invitations_invited_by
  on public.institute_member_invitations (institute_id, invited_by_member_id);

create index if not exists idx_institute_member_invitations_revoked_by
  on public.institute_member_invitations (institute_id, revoked_by_member_id);

create index if not exists idx_platform_subscription_overrides_created_by
  on public.platform_subscription_overrides (created_by);

create index if not exists idx_platform_subscriptions_owner_previous
  on public.platform_subscriptions (owner_auth_id, previous_subscription_id);

-- ---------------------------------------------------------------------------
-- 3. H4: Full Session-Lifetime Refresh-Token Replay Detection
-- ---------------------------------------------------------------------------
create table if not exists public.institute_auth_refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  auth_id uuid not null,
  token_hash text not null,
  rotated_at timestamptz not null default now(),

  constraint fk_institute_auth_refresh_tokens_session
    foreign key (session_id) references public.institute_auth_sessions (id) on delete cascade,
  constraint fk_institute_auth_refresh_tokens_auth
    foreign key (auth_id) references public.institute_auth (id) on delete cascade,
  constraint uq_institute_auth_refresh_tokens_hash unique (token_hash)
);

create index if not exists idx_institute_auth_refresh_tokens_session_id
  on public.institute_auth_refresh_tokens (session_id);

create index if not exists idx_institute_auth_refresh_tokens_auth_id
  on public.institute_auth_refresh_tokens (auth_id);

alter table public.institute_auth_refresh_tokens enable row level security;

revoke all on table public.institute_auth_refresh_tokens from public, anon, authenticated;
grant all on table public.institute_auth_refresh_tokens to service_role;

create table if not exists public.platform_auth_refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  auth_id uuid not null,
  token_hash text not null,
  rotated_at timestamptz not null default now(),

  constraint fk_platform_auth_refresh_tokens_session
    foreign key (session_id) references public.platform_auth_sessions (id) on delete cascade,
  constraint fk_platform_auth_refresh_tokens_auth
    foreign key (auth_id) references public.platform_auth (id) on delete cascade,
  constraint uq_platform_auth_refresh_tokens_hash unique (token_hash)
);

create index if not exists idx_platform_auth_refresh_tokens_session_id
  on public.platform_auth_refresh_tokens (session_id);

create index if not exists idx_platform_auth_refresh_tokens_auth_id
  on public.platform_auth_refresh_tokens (auth_id);

alter table public.platform_auth_refresh_tokens enable row level security;

revoke all on table public.platform_auth_refresh_tokens from public, anon, authenticated;
grant all on table public.platform_auth_refresh_tokens to service_role;

create or replace function public.rotate_institute_refresh_session(
  p_old_hash text,
  p_new_hash text,
  p_ip_address inet default null,
  p_user_agent text default null,
  p_institute_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.institute_auth_sessions%rowtype;
  v_hist public.institute_auth_refresh_tokens%rowtype;
  v_auth_status text;
  v_has_membership boolean := false;
  v_updated public.institute_auth_sessions%rowtype;
begin
  select * into v_session
  from public.institute_auth_sessions s
  where s.refresh_token_hash = p_old_hash
  for update;

  if not found then
    select * into v_hist
    from public.institute_auth_refresh_tokens t
    where t.token_hash = p_old_hash;

    if found then
      update public.institute_auth_sessions
      set revoked_at = coalesce(revoked_at, now())
      where id = v_hist.session_id
        and revoked_at is null;

      return jsonb_build_object(
        'outcome', 'replay_detected',
        'session_id', v_hist.session_id,
        'auth_id', v_hist.auth_id
      );
    end if;

    return jsonb_build_object('outcome', 'invalid');
  end if;

  if v_session.revoked_at is not null then
    return jsonb_build_object(
      'outcome', 'session_revoked',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  if v_session.expires_at <= now() then
    return jsonb_build_object(
      'outcome', 'session_expired',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  select a.status into v_auth_status
  from public.institute_auth a
  where a.id = v_session.auth_id
  for share;

  if not found or v_auth_status <> 'active' then
    update public.institute_auth_sessions
    set revoked_at = coalesce(revoked_at, now())
    where id = v_session.id
      and revoked_at is null;

    return jsonb_build_object(
      'outcome', 'account_disabled',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  if p_institute_id is not null then
    select exists (
      select 1
      from public.institute_members m
      inner join public.institutes i on i.id = m.institute_id
      where m.institute_id = p_institute_id
        and m.auth_id = v_session.auth_id
        and m.status = 'active'
        and i.status <> 'deactivated'
    ) into v_has_membership;

    if not v_has_membership then
      return jsonb_build_object(
        'outcome', 'institute_access_denied',
        'session_id', v_session.id,
        'auth_id', v_session.auth_id
      );
    end if;
  end if;

  insert into public.institute_auth_refresh_tokens (session_id, auth_id, token_hash)
  values (v_session.id, v_session.auth_id, p_old_hash)
  on conflict (token_hash) do nothing;

  update public.institute_auth_sessions
  set
    refresh_token_hash = p_new_hash,
    last_used_at = now(),
    ip_address = p_ip_address,
    user_agent = p_user_agent
  where id = v_session.id
    and refresh_token_hash = p_old_hash
    and revoked_at is null
  returning * into v_updated;

  if not found then
    update public.institute_auth_sessions
    set revoked_at = coalesce(revoked_at, now())
    where id = v_session.id
      and revoked_at is null;

    return jsonb_build_object(
      'outcome', 'replay_detected',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  return jsonb_build_object(
    'outcome', 'rotated',
    'auth_id', v_updated.auth_id,
    'session', jsonb_build_object(
      'id', v_updated.id,
      'auth_id', v_updated.auth_id,
      'ip_address', host(v_updated.ip_address),
      'user_agent', v_updated.user_agent,
      'created_at', v_updated.created_at,
      'last_used_at', v_updated.last_used_at,
      'expires_at', v_updated.expires_at,
      'revoked_at', v_updated.revoked_at
    )
  );
end;
$$;

revoke all on function public.rotate_institute_refresh_session(text, text, inet, text, uuid) from public, anon, authenticated;
grant execute on function public.rotate_institute_refresh_session(text, text, inet, text, uuid) to service_role;

create or replace function public.rotate_platform_refresh_session(
  p_old_hash text,
  p_new_hash text,
  p_ip_address inet default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.platform_auth_sessions%rowtype;
  v_hist public.platform_auth_refresh_tokens%rowtype;
  v_account public.platform_auth%rowtype;
  v_updated public.platform_auth_sessions%rowtype;
begin
  select * into v_session
  from public.platform_auth_sessions s
  where s.refresh_token_hash = p_old_hash
  for update;

  if not found then
    select * into v_hist
    from public.platform_auth_refresh_tokens t
    where t.token_hash = p_old_hash;

    if found then
      update public.platform_auth_sessions
      set revoked_at = coalesce(revoked_at, now())
      where id = v_hist.session_id
        and revoked_at is null;

      return jsonb_build_object(
        'outcome', 'replay_detected',
        'session_id', v_hist.session_id,
        'auth_id', v_hist.auth_id
      );
    end if;

    return jsonb_build_object('outcome', 'invalid');
  end if;

  if v_session.revoked_at is not null then
    return jsonb_build_object(
      'outcome', 'session_revoked',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  if v_session.expires_at <= now() then
    return jsonb_build_object(
      'outcome', 'session_expired',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  select * into v_account
  from public.platform_auth a
  where a.id = v_session.auth_id
  for share;

  if not found
     or v_account.status <> 'active'
     or v_account.email_verified_at is null
     or v_account.mfa_enabled_at is null then
    update public.platform_auth_sessions
    set revoked_at = coalesce(revoked_at, now())
    where id = v_session.id
      and revoked_at is null;

    return jsonb_build_object(
      'outcome', 'account_disabled',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  insert into public.platform_auth_refresh_tokens (session_id, auth_id, token_hash)
  values (v_session.id, v_session.auth_id, p_old_hash)
  on conflict (token_hash) do nothing;

  update public.platform_auth_sessions
  set
    refresh_token_hash = p_new_hash,
    last_used_at = now(),
    ip_address = p_ip_address,
    user_agent = p_user_agent
  where id = v_session.id
    and refresh_token_hash = p_old_hash
    and revoked_at is null
  returning * into v_updated;

  if not found then
    update public.platform_auth_sessions
    set revoked_at = coalesce(revoked_at, now())
    where id = v_session.id
      and revoked_at is null;

    return jsonb_build_object(
      'outcome', 'replay_detected',
      'session_id', v_session.id,
      'auth_id', v_session.auth_id
    );
  end if;

  return jsonb_build_object(
    'outcome', 'rotated',
    'auth_id', v_updated.auth_id,
    'session', jsonb_build_object(
      'id', v_updated.id,
      'auth_id', v_updated.auth_id,
      'ip_address', host(v_updated.ip_address),
      'user_agent', v_updated.user_agent,
      'created_at', v_updated.created_at,
      'last_used_at', v_updated.last_used_at,
      'expires_at', v_updated.expires_at,
      'revoked_at', v_updated.revoked_at
    )
  );
end;
$$;

revoke all on function public.rotate_platform_refresh_session(text, text, inet, text) from public, anon, authenticated;
grant execute on function public.rotate_platform_refresh_session(text, text, inet, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. H2: Platform RBAC Anti-Escalation Safeguards (DB Layer)
-- ---------------------------------------------------------------------------
create or replace function private.is_platform_super_admin(p_auth_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_auth a
    inner join public.platform_auth_roles ar on ar.auth_id = a.id
    inner join public.platform_roles r on r.id = ar.role_id
    where a.id = p_auth_id
      and a.status = 'active'
      and a.email_verified_at is not null
      and a.mfa_enabled_at is not null
      and r.system_key = 'super_admin'
      and r.status = 'active'
  );
$$;

create or replace function private.platform_actor_has_permission(
  p_actor_auth_id uuid,
  p_permission_key text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_auth a
    inner join public.platform_auth_roles ar on ar.auth_id = a.id
    inner join public.platform_roles r on r.id = ar.role_id
    inner join public.platform_role_permissions rp on rp.role_id = r.id
    inner join public.platform_permissions p on p.id = rp.permission_id
    where a.id = p_actor_auth_id
      and a.status = 'active'
      and a.email_verified_at is not null
      and a.mfa_enabled_at is not null
      and r.status = 'active'
      and p.key = p_permission_key
  );
$$;

create or replace function private.platform_actor_has_all_role_permissions(
  p_actor_auth_id uuid,
  p_role_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_platform_super_admin(p_actor_auth_id)
    or not exists (
      select 1
      from public.platform_role_permissions rp
      inner join public.platform_permissions p on p.id = rp.permission_id
      where rp.role_id = p_role_id
        and not private.platform_actor_has_permission(p_actor_auth_id, p.key)
    );
$$;

revoke all on function private.is_platform_super_admin(uuid) from public, anon, authenticated;
revoke all on function private.platform_actor_has_permission(uuid, text) from public, anon, authenticated;
revoke all on function private.platform_actor_has_all_role_permissions(uuid, uuid) from public, anon, authenticated;

-- Protect platform_roles against direct RLS modifications beyond caller authority.
drop policy if exists platform_roles_insert_authorized on public.platform_roles;
create policy platform_roles_insert_authorized
  on public.platform_roles
  for insert
  to authenticated
  with check (
    system_key is null
    and (select private.has_platform_permission('platform.roles.manage'))
  );

drop policy if exists platform_roles_update_authorized on public.platform_roles;
create policy platform_roles_update_authorized
  on public.platform_roles
  for update
  to authenticated
  using (
    (select private.has_platform_permission('platform.roles.manage'))
    and (
      system_key is distinct from 'super_admin'
      or (select private.is_platform_super_admin((select private.current_platform_auth_id())))
    )
    and (select private.platform_actor_has_all_role_permissions((select private.current_platform_auth_id()), id))
  )
  with check (
    (select private.has_platform_permission('platform.roles.manage'))
    and (
      system_key is distinct from 'super_admin'
      or (select private.is_platform_super_admin((select private.current_platform_auth_id())))
    )
  );

-- Direct table writes on platform_role_permissions and platform_auth_roles are removed from authenticated;
-- mutations must pass through the authenticated RPCs below so actor identity and anti-escalation are enforced.
revoke insert, delete, update on table public.platform_role_permissions from authenticated;
revoke insert, delete, update on table public.platform_auth_roles from authenticated;
revoke insert, delete, update on table public.platform_plan_entitlements from authenticated;

create or replace function public.set_platform_role_permissions(
  p_role_id uuid,
  p_permission_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_role public.platform_roles%rowtype;
  v_distinct_ids uuid[];
  v_found_count integer;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null or not private.has_platform_permission('platform.roles.manage') then
    raise exception 'PLATFORM_PERMISSION_DENIED: platform.roles.manage permission is required'
      using errcode = '42501';
  end if;

  select * into v_role
  from public.platform_roles r
  where r.id = p_role_id
  for update;

  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role.system_key = 'super_admin' and not private.is_platform_super_admin(v_actor_id) then
    raise exception 'SUPER_ADMIN_PROTECTED: Only a super_admin can manage super_admin role permissions'
      using errcode = '42501';
  end if;

  if not private.platform_actor_has_all_role_permissions(v_actor_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot modify a platform role holding permissions beyond your authority'
      using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct p_id), '{}'::uuid[])
    into v_distinct_ids
  from unnest(coalesce(p_permission_ids, '{}'::uuid[])) as p_id
  where p_id is not null;

  if coalesce(array_length(v_distinct_ids, 1), 0) > 0 then
    select count(*)::integer into v_found_count
    from public.platform_permissions p
    where p.id = any(v_distinct_ids);

    if v_found_count <> array_length(v_distinct_ids, 1) then
      raise exception 'INVALID_PERMISSION_ID' using errcode = '23503';
    end if;

    if not private.is_platform_super_admin(v_actor_id) then
      if exists (
        select 1
        from public.platform_permissions p
        where p.id = any(v_distinct_ids)
          and not private.platform_actor_has_permission(v_actor_id, p.key)
      ) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot assign platform permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end if;
  end if;

  if v_role.system_key = 'super_admin' then
    if exists (
      select 1
      from public.platform_role_permissions rp
      where rp.role_id = p_role_id
        and not (rp.permission_id = any(v_distinct_ids))
    ) then
      raise exception 'SUPER_ADMIN_PERMISSION_PROTECTED: Superadmin role permissions cannot be removed'
        using errcode = '42501';
    end if;
  end if;

  delete from public.platform_role_permissions rp
  where rp.role_id = p_role_id
    and not (rp.permission_id = any(v_distinct_ids));

  insert into public.platform_role_permissions (role_id, permission_id)
  select p_role_id, p_id
  from unnest(v_distinct_ids) as p_id
  on conflict (role_id, permission_id) do nothing;
end;
$$;

revoke all on function public.set_platform_role_permissions(uuid, uuid[]) from public, anon, service_role;
grant execute on function public.set_platform_role_permissions(uuid, uuid[]) to authenticated;

create or replace function public.set_platform_auth_roles(
  p_auth_id uuid,
  p_role_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_is_super_admin boolean;
  v_distinct_ids uuid[];
  v_active_count integer;
  v_role_id uuid;
begin
  v_actor_id := private.current_platform_auth_id();
  if v_actor_id is null
     or (
       not private.has_platform_permission('platform.auth.manage')
       and not private.has_platform_permission('platform.roles.manage')
     ) then
    raise exception 'PLATFORM_PERMISSION_DENIED: platform.auth.manage or platform.roles.manage permission is required'
      using errcode = '42501';
  end if;

  perform 1 from public.platform_auth a where a.id = p_auth_id for update;
  if not found then
    raise exception 'ACCOUNT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(distinct r_id), '{}'::uuid[])
    into v_distinct_ids
  from unnest(coalesce(p_role_ids, '{}'::uuid[])) as r_id
  where r_id is not null;

  if coalesce(array_length(v_distinct_ids, 1), 0) > 0 then
    select count(*)::integer into v_active_count
    from public.platform_roles r
    where r.id = any(v_distinct_ids)
      and r.status = 'active';

    if v_active_count <> array_length(v_distinct_ids, 1) then
      raise exception 'INVALID_PLATFORM_ROLE' using errcode = '23503';
    end if;
  end if;

  v_is_super_admin := private.is_platform_super_admin(v_actor_id);

  if not v_is_super_admin then
    if private.is_platform_super_admin(p_auth_id)
       or exists (
         select 1
         from public.platform_auth_roles ar
         inner join public.platform_roles r on r.id = ar.role_id
         where ar.auth_id = p_auth_id
           and r.system_key = 'super_admin'
       ) then
      raise exception 'SUPER_ADMIN_PROTECTED: Only a super_admin can modify a super_admin account'
        using errcode = '42501';
    end if;

    if exists (
      select 1
      from public.platform_roles r
      where r.id = any(v_distinct_ids)
        and r.system_key = 'super_admin'
    ) then
      raise exception 'SUPER_ADMIN_PROTECTED: Only a super_admin can assign the super_admin role'
        using errcode = '42501';
    end if;

    for v_role_id in select unnest(v_distinct_ids) loop
      if not private.platform_actor_has_all_role_permissions(v_actor_id, v_role_id) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot assign a platform role holding permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end loop;

    for v_role_id in
      select ar.role_id
      from public.platform_auth_roles ar
      where ar.auth_id = p_auth_id
        and not (ar.role_id = any(v_distinct_ids))
    loop
      if not private.platform_actor_has_all_role_permissions(v_actor_id, v_role_id) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot revoke a platform role holding permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end loop;
  end if;

  delete from public.platform_auth_roles ar
  where ar.auth_id = p_auth_id
    and not (ar.role_id = any(v_distinct_ids));

  insert into public.platform_auth_roles (auth_id, role_id)
  select p_auth_id, r_id
  from unnest(v_distinct_ids) as r_id
  on conflict (auth_id, role_id) do nothing;
end;
$$;

revoke all on function public.set_platform_auth_roles(uuid, uuid[]) from public, anon, service_role;
grant execute on function public.set_platform_auth_roles(uuid, uuid[]) to authenticated;

drop function if exists public.create_platform_account(text, text, text, text, uuid[], text, timestamptz);

create or replace function public.create_platform_account(
  p_first_name text,
  p_last_name text,
  p_email text,
  p_phone text,
  p_role_ids uuid[],
  p_activation_token_hash text,
  p_activation_expires_at timestamptz,
  p_actor_auth_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth public.platform_auth%rowtype;
  v_distinct_role_ids uuid[];
  v_active_role_count integer;
  v_role_id uuid;
begin
  select coalesce(array_agg(distinct r_id), '{}'::uuid[])
    into v_distinct_role_ids
  from unnest(coalesce(p_role_ids, '{}'::uuid[])) as r_id
  where r_id is not null;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) = 0 then
    raise exception 'ROLE_REQUIRED: At least one active platform role is required'
      using errcode = '22023';
  end if;

  select count(*)::integer into v_active_role_count
  from public.platform_roles r
  where r.id = any(v_distinct_role_ids)
    and r.status = 'active';

  if v_active_role_count <> array_length(v_distinct_role_ids, 1) then
    raise exception 'INVALID_PLATFORM_ROLE: One or more roles do not exist or are not active'
      using errcode = '23503';
  end if;

  if p_actor_auth_id is not null and not private.is_platform_super_admin(p_actor_auth_id) then
    if not private.platform_actor_has_permission(p_actor_auth_id, 'platform.auth.manage') then
      raise exception 'PLATFORM_PERMISSION_DENIED: platform.auth.manage permission is required'
        using errcode = '42501';
    end if;

    if exists (
      select 1
      from public.platform_roles r
      where r.id = any(v_distinct_role_ids)
        and r.system_key = 'super_admin'
    ) then
      raise exception 'SUPER_ADMIN_PROTECTED: Only a super_admin can provision a super_admin account'
        using errcode = '42501';
    end if;

    for v_role_id in select unnest(v_distinct_role_ids) loop
      if not private.platform_actor_has_all_role_permissions(p_actor_auth_id, v_role_id) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot provision an account with roles holding permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end loop;
  end if;

  insert into public.platform_auth (
    first_name,
    last_name,
    email,
    phone,
    password_hash,
    status,
    activation_token_hash,
    activation_token_expires_at,
    activation_sent_at
  ) values (
    btrim(p_first_name),
    nullif(btrim(p_last_name), ''),
    lower(btrim(p_email)),
    nullif(btrim(p_phone), ''),
    null,
    'pending',
    p_activation_token_hash,
    p_activation_expires_at,
    now()
  )
  returning * into v_auth;

  insert into public.platform_auth_roles (auth_id, role_id)
  select v_auth.id, r_id
  from unnest(v_distinct_role_ids) as r_id;

  return jsonb_build_object(
    'id', v_auth.id,
    'first_name', v_auth.first_name,
    'last_name', v_auth.last_name,
    'email', v_auth.email,
    'phone', v_auth.phone,
    'avatar_url', v_auth.avatar_url,
    'email_verified_at', v_auth.email_verified_at,
    'mfa_enabled_at', v_auth.mfa_enabled_at,
    'status', v_auth.status,
    'last_login_at', v_auth.last_login_at,
    'created_at', v_auth.created_at,
    'updated_at', v_auth.updated_at
  );
end;
$$;

revoke all on function public.create_platform_account(
  text, text, text, text, uuid[], text, timestamptz, uuid
) from public, anon, authenticated;

grant execute on function public.create_platform_account(
  text, text, text, text, uuid[], text, timestamptz, uuid
) to service_role;

-- ---------------------------------------------------------------------------
-- 5. H3 + M1 + M6 + PostgREST Table Write Grant Hardening
-- ---------------------------------------------------------------------------

-- Revoke residual direct PostgREST write privileges from authenticated on RPC-governed institute & academic tables.
revoke insert, update, delete, truncate, references, trigger on table
  public.institute_members,
  public.institute_roles,
  public.institute_role_permissions,
  public.institute_member_roles,
  public.institute_member_branches,
  public.academic_sessions,
  public.academic_courses,
  public.academic_course_branches,
  public.academic_course_subjects,
  public.academic_subjects,
  public.academic_batches,
  public.institute_classrooms,
  public.academic_professor_subjects,
  public.academic_professor_batch_assignments
from authenticated;

-- M1: Predefined system roles cannot be deactivated, archived, or deleted.
create or replace function private.protect_institute_system_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.system_key is not null then
      raise exception 'SYSTEM_ROLE_PROTECTED: Predefined system roles cannot be deleted'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if old.system_key is not null then
    if new.system_key is distinct from old.system_key then
      raise exception 'SYSTEM_ROLE_PROTECTED: System role key cannot be modified'
        using errcode = '42501';
    end if;
    if new.status in ('inactive', 'archived') then
      raise exception 'SYSTEM_ROLE_PROTECTED: Predefined system roles cannot be deactivated or archived'
        using errcode = '42501';
    end if;
  elsif new.system_key is not null then
    raise exception 'SYSTEM_ROLE_PROTECTED: Custom roles cannot be assigned a system key'
      using errcode = '42501';
  end if;

  if old.status <> 'archived' and new.status = 'archived' then
    if exists (
      select 1
      from public.institute_member_roles mr
      inner join public.institute_members m
        on m.institute_id = mr.institute_id
       and m.id = mr.member_id
      where mr.institute_id = old.institute_id
        and mr.role_id = old.id
        and m.status = 'active'
    ) then
      raise exception 'ROLE_IN_USE: Cannot archive a role that is currently assigned to active members'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.protect_institute_system_role() from public, anon, authenticated;

-- H3 & M1: Update all 7 institute RBAC RPCs to require active institute + active subscription + M1 protections.
create or replace function public.create_institute_role(
  p_institute_id uuid,
  p_name text,
  p_description text default null,
  p_permission_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_clean_name text;
  v_distinct_perm_ids uuid[];
  v_perm_count integer;
  v_role public.institute_roles%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  v_clean_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_clean_name is null then
    raise exception 'INVALID_ROLE_NAME: Role name is required'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct p_id), '{}'::uuid[])
    into v_distinct_perm_ids
  from unnest(coalesce(p_permission_ids, '{}'::uuid[])) as p_id
  where p_id is not null;

  if coalesce(array_length(v_distinct_perm_ids, 1), 0) > 0 then
    select count(*)::integer into v_perm_count
    from public.institute_permissions p
    where p.id = any(v_distinct_perm_ids);

    if v_perm_count <> array_length(v_distinct_perm_ids, 1) then
      raise exception 'INVALID_PERMISSION_ID: One or more permission IDs do not exist'
        using errcode = '23503';
    end if;

    if not private.is_institute_owner(p_institute_id) then
      if exists (
        select 1
        from public.institute_permissions p
        where p.id = any(v_distinct_perm_ids)
          and not private.has_institute_permission(p_institute_id, p.key)
      ) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot assign permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end if;
  end if;

  insert into public.institute_roles (institute_id, name, description, system_key, status)
  values (p_institute_id, v_clean_name, nullif(btrim(p_description), ''), null, 'active')
  returning * into v_role;

  if coalesce(array_length(v_distinct_perm_ids, 1), 0) > 0 then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, v_role.id, p_id
    from unnest(v_distinct_perm_ids) as p_id
    on conflict (role_id, permission_id) do nothing;
  end if;

  return private.format_institute_role_json(p_institute_id, v_role.id);
end;
$$;

create or replace function public.update_institute_role(
  p_institute_id uuid,
  p_role_id uuid,
  p_name text default null,
  p_description text default null,
  p_set_description boolean default false,
  p_status text default null,
  p_permission_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_role public.institute_roles%rowtype;
  v_next_name text;
  v_next_desc text;
  v_next_status text;
  v_distinct_perm_ids uuid[];
  v_perm_count integer;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id
  for update;

  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role.status = 'archived' then
    raise exception 'ROLE_ARCHIVED: Archived roles cannot be modified'
      using errcode = '23514';
  end if;

  if not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot modify a role holding permissions beyond your own authority'
      using errcode = '42501';
  end if;

  if p_permission_ids is not null then
    if v_role.system_key is not null and not private.is_institute_owner(p_institute_id) then
      raise exception 'OWNER_PROTECTED: Only the institute primary owner can customize predefined system role permissions'
        using errcode = '42501';
    end if;

    select coalesce(array_agg(distinct p_id), '{}'::uuid[])
      into v_distinct_perm_ids
    from unnest(p_permission_ids) as p_id
    where p_id is not null;

    if coalesce(array_length(v_distinct_perm_ids, 1), 0) > 0 then
      select count(*)::integer into v_perm_count
      from public.institute_permissions p
      where p.id = any(v_distinct_perm_ids);

      if v_perm_count <> array_length(v_distinct_perm_ids, 1) then
        raise exception 'INVALID_PERMISSION_ID: One or more permission IDs do not exist'
          using errcode = '23503';
      end if;

      if not private.is_institute_owner(p_institute_id) then
        if exists (
          select 1
          from public.institute_permissions p
          where p.id = any(v_distinct_perm_ids)
            and not private.has_institute_permission(p_institute_id, p.key)
        ) then
          raise exception 'PRIVILEGE_ESCALATION: Cannot assign permissions beyond your own authority'
            using errcode = '42501';
        end if;
      end if;
    end if;

    if v_role.system_key = 'administrator' then
      if exists (
        select 1
        from public.institute_role_permissions rp
        where rp.institute_id = p_institute_id
          and rp.role_id = p_role_id
          and not (rp.permission_id = any(v_distinct_perm_ids))
      ) then
        raise exception 'SYSTEM_ROLE_PROTECTED: Administrator role permissions cannot be removed'
          using errcode = '42501';
      end if;
    end if;
  end if;

  v_next_name := case
    when p_name is not null then nullif(btrim(p_name), '')
    else v_role.name
  end;
  if v_next_name is null then
    raise exception 'INVALID_ROLE_NAME: Role name cannot be empty' using errcode = '22023';
  end if;

  v_next_desc := case
    when p_set_description then nullif(btrim(p_description), '')
    else v_role.description
  end;

  v_next_status := coalesce(p_status, v_role.status);

  update public.institute_roles
  set name = v_next_name,
      description = v_next_desc,
      status = v_next_status
  where institute_id = p_institute_id
    and id = p_role_id;

  if p_permission_ids is not null then
    delete from public.institute_role_permissions rp
    where rp.institute_id = p_institute_id
      and rp.role_id = p_role_id
      and not (rp.permission_id = any(v_distinct_perm_ids));

    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, p_role_id, p_id
    from unnest(v_distinct_perm_ids) as p_id
    on conflict (role_id, permission_id) do nothing;
  end if;

  return private.format_institute_role_json(p_institute_id, p_role_id);
end;
$$;

create or replace function public.archive_institute_role(
  p_institute_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_role public.institute_roles%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status into v_inst_status
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id
  for update;

  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role.system_key is not null then
    raise exception 'SYSTEM_ROLE_PROTECTED: Predefined system roles cannot be archived'
      using errcode = '42501';
  end if;

  if v_role.status = 'archived' then
    raise exception 'ROLE_ALREADY_ARCHIVED: Role is already archived'
      using errcode = '23514';
  end if;

  if not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot archive a role holding permissions beyond your own authority'
      using errcode = '42501';
  end if;

  update public.institute_roles
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_role_id;

  return private.format_institute_role_json(p_institute_id, p_role_id);
end;
$$;

create or replace function public.set_institute_member_roles(
  p_institute_id uuid,
  p_member_id uuid,
  p_role_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_distinct_role_ids uuid[];
  v_active_role_count integer;
  v_removed_role_id uuid;
  v_role_id uuid;
  v_had_admin boolean := false;
  v_will_have_admin boolean := false;
  v_has_explicit_branches boolean := false;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner role assignments'
      using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct r_id), '{}'::uuid[])
    into v_distinct_role_ids
  from unnest(coalesce(p_role_ids, '{}'::uuid[])) as r_id
  where r_id is not null;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) > 0 then
    if v_member.status <> 'active' then
      raise exception 'INACTIVE_MEMBER: Only active members can be assigned roles'
        using errcode = '23514';
    end if;

    select count(*)::integer into v_active_role_count
    from public.institute_roles r
    where r.institute_id = p_institute_id
      and r.id = any(v_distinct_role_ids)
      and r.status = 'active';

    if v_active_role_count <> array_length(v_distinct_role_ids, 1) then
      raise exception 'INVALID_ROLE: One or more roles do not exist in this institute or are not active'
        using errcode = '23503';
    end if;
  end if;

  if not private.is_institute_owner(p_institute_id) then
    for v_role_id in select unnest(v_distinct_role_ids)
    loop
      if not private.actor_has_all_role_permissions(p_institute_id, v_role_id) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot assign a role with permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end loop;

    for v_removed_role_id in
      select mr.role_id
      from public.institute_member_roles mr
      where mr.institute_id = p_institute_id
        and mr.member_id = p_member_id
        and not (mr.role_id = any(v_distinct_role_ids))
    loop
      if not private.actor_has_all_role_permissions(p_institute_id, v_removed_role_id) then
        raise exception 'PRIVILEGE_ESCALATION: Cannot revoke a role with permissions beyond your own authority'
          using errcode = '42501';
      end if;
    end loop;
  end if;

  select exists (
    select 1
    from public.institute_member_roles mr
    inner join public.institute_roles r
      on r.institute_id = mr.institute_id
     and r.id = mr.role_id
    where mr.institute_id = p_institute_id
      and mr.member_id = p_member_id
      and r.system_key = 'administrator'
  ) into v_had_admin;

  select exists (
    select 1
    from public.institute_roles r
    where r.institute_id = p_institute_id
      and r.id = any(v_distinct_role_ids)
      and r.system_key = 'administrator'
  ) into v_will_have_admin;

  if not v_had_admin and v_will_have_admin and v_member.branch_access_type = 'selected' then
    select exists (
      select 1
      from public.institute_member_branches imb
      where imb.institute_id = p_institute_id
        and imb.member_id = p_member_id
    ) into v_has_explicit_branches;

    if not v_has_explicit_branches then
      if not private.actor_has_all_branch_access(p_institute_id) then
        raise exception 'BRANCH_ACCESS_ESCALATION: Cannot assign Administrator role without all-branch delegation authority'
          using errcode = '42501';
      end if;

      update public.institute_members
      set branch_access_type = 'all'
      where institute_id = p_institute_id
        and id = p_member_id;
    end if;
  end if;

  delete from public.institute_member_roles mr
  where mr.institute_id = p_institute_id
    and mr.member_id = p_member_id
    and not (mr.role_id = any(v_distinct_role_ids));

  insert into public.institute_member_roles (institute_id, member_id, role_id)
  select p_institute_id, p_member_id, r_id
  from unnest(v_distinct_role_ids) as r_id
  on conflict (member_id, role_id) do nothing;

  return private.format_institute_member_authorization_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.assign_institute_member_role(
  p_institute_id uuid,
  p_member_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_role public.institute_roles%rowtype;
  v_already_assigned boolean := false;
  v_has_explicit_branches boolean := false;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner role assignments'
      using errcode = '42501';
  end if;

  if v_member.status <> 'active' then
    raise exception 'INACTIVE_MEMBER: Only active members can be assigned roles'
      using errcode = '23514';
  end if;

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id;

  if not found or v_role.status <> 'active' then
    raise exception 'INVALID_ROLE: Role does not exist in this institute or is not active'
      using errcode = '23503';
  end if;

  if not private.is_institute_owner(p_institute_id)
     and not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot assign a role with permissions beyond your own authority'
      using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.institute_member_roles mr
    where mr.institute_id = p_institute_id
      and mr.member_id = p_member_id
      and mr.role_id = p_role_id
  ) into v_already_assigned;

  if not v_already_assigned and v_role.system_key = 'administrator' and v_member.branch_access_type = 'selected' then
    select exists (
      select 1
      from public.institute_member_branches imb
      where imb.institute_id = p_institute_id
        and imb.member_id = p_member_id
    ) into v_has_explicit_branches;

    if not v_has_explicit_branches then
      if not private.actor_has_all_branch_access(p_institute_id) then
        raise exception 'BRANCH_ACCESS_ESCALATION: Cannot assign Administrator role without all-branch delegation authority'
          using errcode = '42501';
      end if;

      update public.institute_members
      set branch_access_type = 'all'
      where institute_id = p_institute_id
        and id = p_member_id;
    end if;
  end if;

  insert into public.institute_member_roles (institute_id, member_id, role_id)
  values (p_institute_id, p_member_id, p_role_id)
  on conflict (member_id, role_id) do nothing;

  return private.format_institute_member_authorization_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.revoke_institute_member_role(
  p_institute_id uuid,
  p_member_id uuid,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_role public.institute_roles%rowtype;
  v_deleted integer := 0;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'roles.manage') then
    raise exception 'PERMISSION_DENIED: roles.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id and not private.is_institute_owner(p_institute_id) then
    raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner role assignments'
      using errcode = '42501';
  end if;

  select r.* into v_role
  from public.institute_roles r
  where r.institute_id = p_institute_id
    and r.id = p_role_id;

  if not found then
    raise exception 'ROLE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not private.is_institute_owner(p_institute_id)
     and not private.actor_has_all_role_permissions(p_institute_id, p_role_id) then
    raise exception 'PRIVILEGE_ESCALATION: Cannot revoke a role with permissions beyond your own authority'
      using errcode = '42501';
  end if;

  delete from public.institute_member_roles mr
  where mr.institute_id = p_institute_id
    and mr.member_id = p_member_id
    and mr.role_id = p_role_id;

  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    raise exception 'ROLE_ASSIGNMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  return private.format_institute_member_authorization_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.set_institute_member_branch_access(
  p_institute_id uuid,
  p_member_id uuid,
  p_branch_access_type text,
  p_branch_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_distinct_branch_ids uuid[];
  v_valid_branch_count integer;
  v_branch_id uuid;
  v_removed_branch_id uuid;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or (
       not private.has_institute_permission(p_institute_id, 'members.manage')
       and not private.has_institute_permission(p_institute_id, 'branches.manage')
     ) then
    raise exception 'PERMISSION_DENIED: members.manage or branches.manage permission is required'
      using errcode = '42501';
  end if;

  select i.status, i.owner_member_id
    into v_inst_status, v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst_status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  if p_branch_access_type not in ('all', 'selected') then
    raise exception 'INVALID_BRANCH_ACCESS_TYPE: branch_access_type must be all or selected'
      using errcode = '22023';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id then
    if p_branch_access_type = 'selected' then
      raise exception 'OWNER_BRANCH_ACCESS_PROTECTED: Institute owner must retain all-branch access'
        using errcode = '42501';
    end if;
    if not private.is_institute_owner(p_institute_id) then
      raise exception 'OWNER_PROTECTED: Only the institute owner can modify owner branch access'
        using errcode = '42501';
    end if;
  end if;

  select coalesce(array_agg(distinct b_id), '{}'::uuid[])
    into v_distinct_branch_ids
  from unnest(coalesce(p_branch_ids, '{}'::uuid[])) as b_id
  where b_id is not null;

  if p_branch_access_type = 'all' then
    if coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
      raise exception 'INVALID_BRANCH_ASSIGNMENT: branch_ids must be empty when branch_access_type is all'
        using errcode = '22023';
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: Cannot grant all-branch access beyond your own branch scope'
        using errcode = '42501';
    end if;

    update public.institute_members
    set branch_access_type = 'all'
    where institute_id = p_institute_id
      and id = p_member_id;

    delete from public.institute_member_branches imb
    where imb.institute_id = p_institute_id
      and imb.member_id = p_member_id;
  else
    if v_member.branch_access_type = 'all' and not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: Cannot modify branch access for an all-branch member'
        using errcode = '42501';
    end if;

    if coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
      select count(*)::integer into v_valid_branch_count
      from public.institute_branches b
      where b.institute_id = p_institute_id
        and b.id = any(v_distinct_branch_ids)
        and b.status <> 'archived';

      if v_valid_branch_count <> array_length(v_distinct_branch_ids, 1) then
        raise exception 'INVALID_BRANCH: One or more branch IDs do not belong to this institute or are archived'
          using errcode = '23503';
      end if;
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      for v_branch_id in select unnest(v_distinct_branch_ids)
      loop
        if not private.has_branch_access(p_institute_id, v_branch_id) then
          raise exception 'BRANCH_ACCESS_DENIED: Cannot assign branches outside your own authorized scope'
            using errcode = '42501';
        end if;
      end loop;

      for v_removed_branch_id in
        select imb.branch_id
        from public.institute_member_branches imb
        where imb.institute_id = p_institute_id
          and imb.member_id = p_member_id
          and not (imb.branch_id = any(v_distinct_branch_ids))
      loop
        if not private.has_branch_access(p_institute_id, v_removed_branch_id) then
          raise exception 'BRANCH_ACCESS_DENIED: Cannot revoke branches outside your own authorized scope'
            using errcode = '42501';
        end if;
      end loop;
    end if;

    update public.institute_members
    set branch_access_type = 'selected'
    where institute_id = p_institute_id
      and id = p_member_id;

    delete from public.institute_member_branches imb
    where imb.institute_id = p_institute_id
      and imb.member_id = p_member_id
      and not (imb.branch_id = any(v_distinct_branch_ids));

    insert into public.institute_member_branches (institute_id, member_id, branch_id)
    select p_institute_id, p_member_id, b_id
    from unnest(v_distinct_branch_ids) as b_id
    on conflict (member_id, branch_id) do nothing;
  end if;

  return jsonb_build_object(
    'institute_id', p_institute_id,
    'member_id', p_member_id,
    'is_owner', (p_member_id = v_owner_member_id),
    'branch_access_type', p_branch_access_type,
    'assigned_branch_ids', coalesce((
      select jsonb_agg(imb.branch_id order by imb.branch_id)
      from public.institute_member_branches imb
      where imb.institute_id = p_institute_id
        and imb.member_id = p_member_id
    ), '[]'::jsonb)
  );
end;
$$;

-- M6: Branch-unassigned selected-branch professors may only have expertise managed by all-branch actors.
create or replace function private.can_manage_professor_expertise_scope(
  p_institute_id uuid,
  p_professor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select private.actor_has_all_branch_access(p_institute_id))
    or exists (
      select 1
      from public.institute_professors p
      inner join public.institute_members m
        on m.institute_id = p.institute_id
       and m.id = p.member_id
      where p.institute_id = p_institute_id
        and p.id = p_professor_id
        and m.branch_access_type = 'selected'
        and exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
        )
        and not exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and not (select private.has_branch_access(p_institute_id, imb.branch_id))
        )
    );
$$;

-- ---------------------------------------------------------------------------
-- 6. H1: Authorization-Aware Related Academic Summary RPCs (Non-Sensitive Fields)
-- ---------------------------------------------------------------------------
create or replace function public.list_academic_branch_summaries(
  p_institute_id uuid,
  p_branch_ids uuid[] default null,
  p_include_assignment_scope boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true then
    raise exception 'PERMISSION_DENIED: Authorized institute membership is required'
      using errcode = '42501';
  end if;

  if not (
    private.has_institute_permission(p_institute_id, 'branches.read')
    or private.has_institute_permission(p_institute_id, 'branches.manage')
    or private.has_institute_permission(p_institute_id, 'institute.read')
    or private.has_institute_permission(p_institute_id, 'institute.update')
    or private.has_institute_permission(p_institute_id, 'academic.courses.read')
    or private.has_institute_permission(p_institute_id, 'academic.courses.manage')
    or private.has_institute_permission(p_institute_id, 'academic.batches.read')
    or private.has_institute_permission(p_institute_id, 'academic.batches.manage')
    or private.has_institute_permission(p_institute_id, 'academic.classrooms.read')
    or private.has_institute_permission(p_institute_id, 'academic.classrooms.manage')
    or private.has_institute_permission(p_institute_id, 'academic.professor_assignments.read')
    or private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage')
    or private.has_institute_permission(p_institute_id, 'members.read')
    or private.has_institute_permission(p_institute_id, 'members.manage')
    or private.has_institute_permission(p_institute_id, 'employees.read')
    or private.has_institute_permission(p_institute_id, 'employees.manage')
    or private.has_institute_permission(p_institute_id, 'professors.read')
    or private.has_institute_permission(p_institute_id, 'professors.manage')
    or (
      p_include_assignment_scope
      and exists (
        select 1
        from public.institute_professors p
        where p.institute_id = p_institute_id
          and p.member_id = (select private.current_institute_member_id(p_institute_id))
      )
    )
  ) then
    raise exception 'PERMISSION_DENIED: Authorized institute permission is required'
      using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'code', b.code,
        'name', b.name,
        'is_default', b.is_default,
        'status', b.status
      )
      order by b.is_default desc, b.name asc, b.id asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.institute_branches b
  where b.institute_id = p_institute_id
    and (p_branch_ids is null or b.id = any(p_branch_ids))
    and (
      (select private.actor_has_all_branch_access(p_institute_id))
      or (select private.has_branch_access(p_institute_id, b.id))
      or (p_include_assignment_scope and (select private.professor_has_active_batch_branch(p_institute_id, b.id)))
    );

  return v_result;
end;
$$;

create or replace function public.list_academic_course_summaries(
  p_institute_id uuid,
  p_course_ids uuid[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or (
       not private.has_institute_permission(p_institute_id, 'academic.courses.read')
       and not private.has_institute_permission(p_institute_id, 'academic.courses.manage')
       and not private.has_institute_permission(p_institute_id, 'academic.batches.read')
       and not private.has_institute_permission(p_institute_id, 'academic.batches.manage')
       and not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.read')
       and not private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage')
     ) then
    raise exception 'PERMISSION_DENIED: Academic course or batch permission is required'
      using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'code', c.code,
        'name', c.name,
        'status', c.status
      )
      order by c.name asc, c.code asc, c.id asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.academic_courses c
  where c.institute_id = p_institute_id
    and (p_course_ids is null or c.id = any(p_course_ids));

  return v_result;
end;
$$;

create or replace function public.list_academic_session_summaries(
  p_institute_id uuid,
  p_session_ids uuid[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or (
       not private.has_institute_permission(p_institute_id, 'academic.sessions.read')
       and not private.has_institute_permission(p_institute_id, 'academic.sessions.manage')
       and not private.has_institute_permission(p_institute_id, 'academic.batches.read')
       and not private.has_institute_permission(p_institute_id, 'academic.batches.manage')
     ) then
    raise exception 'PERMISSION_DENIED: Academic session or batch permission is required'
      using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'start_date', s.start_date,
        'end_date', s.end_date,
        'status', s.status
      )
      order by s.start_date desc, s.name asc, s.id asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.academic_sessions s
  where s.institute_id = p_institute_id
    and (p_session_ids is null or s.id = any(p_session_ids));

  return v_result;
end;
$$;

create or replace function public.list_academic_subject_summaries(
  p_institute_id uuid,
  p_subject_ids uuid[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_has_perm boolean;
  v_member_id uuid;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true then
    raise exception 'PERMISSION_DENIED: Authorized institute membership is required'
      using errcode = '42501';
  end if;

  v_has_perm :=
    private.has_institute_permission(p_institute_id, 'academic.subjects.read')
    or private.has_institute_permission(p_institute_id, 'academic.subjects.manage')
    or private.has_institute_permission(p_institute_id, 'academic.courses.read')
    or private.has_institute_permission(p_institute_id, 'academic.courses.manage')
    or private.has_institute_permission(p_institute_id, 'academic.professor_assignments.read')
    or private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage');

  v_member_id := private.current_institute_member_id(p_institute_id);

  if not v_has_perm and not exists (
    select 1
    from public.institute_professors p
    where p.institute_id = p_institute_id
      and p.member_id = v_member_id
  ) then
    raise exception 'PERMISSION_DENIED: Academic subject read permission is required'
      using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'code', s.code,
        'name', s.name,
        'description', s.description,
        'status', s.status
      )
      order by s.name asc, s.code asc, s.id asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.academic_subjects s
  where s.institute_id = p_institute_id
    and (p_subject_ids is null or s.id = any(p_subject_ids))
    and (
      v_has_perm
      or exists (
        select 1
        from public.academic_professor_subjects ps
        inner join public.institute_professors p
          on p.institute_id = ps.institute_id
         and p.id = ps.professor_id
        where ps.institute_id = p_institute_id
          and ps.subject_id = s.id
          and p.member_id = v_member_id
      )
      or exists (
        select 1
        from public.academic_professor_batch_assignments pba
        inner join public.institute_professors p
          on p.institute_id = pba.institute_id
         and p.id = pba.professor_id
        where pba.institute_id = p_institute_id
          and pba.subject_id = s.id
          and p.member_id = v_member_id
      )
    );

  return v_result;
end;
$$;

create or replace function public.list_academic_batch_summaries(
  p_institute_id uuid,
  p_batch_ids uuid[] default null,
  p_branch_id uuid default null,
  p_course_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_has_perm boolean;
  v_member_id uuid;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true then
    raise exception 'PERMISSION_DENIED: Authorized institute membership is required'
      using errcode = '42501';
  end if;

  v_has_perm :=
    private.has_institute_permission(p_institute_id, 'academic.batches.read')
    or private.has_institute_permission(p_institute_id, 'academic.batches.manage')
    or private.has_institute_permission(p_institute_id, 'academic.professor_assignments.read')
    or private.has_institute_permission(p_institute_id, 'academic.professor_assignments.manage');

  v_member_id := private.current_institute_member_id(p_institute_id);

  if not v_has_perm and not exists (
    select 1
    from public.institute_professors p
    where p.institute_id = p_institute_id
      and p.member_id = v_member_id
  ) then
    raise exception 'PERMISSION_DENIED: Academic batch or assignment permission is required'
      using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'branch_id', b.branch_id,
        'course_id', b.course_id,
        'code', b.code,
        'name', b.name,
        'status', b.status
      )
      order by b.name asc, b.code asc, b.id asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.academic_batches b
  where b.institute_id = p_institute_id
    and (p_batch_ids is null or b.id = any(p_batch_ids))
    and (p_branch_id is null or b.branch_id = p_branch_id)
    and (p_course_id is null or b.course_id = p_course_id)
    and (
      (
        v_has_perm
        and (select private.has_batch_or_classroom_branch_read_access(p_institute_id, b.branch_id))
      )
      or exists (
        select 1
        from public.academic_professor_batch_assignments pba
        inner join public.institute_professors p
          on p.institute_id = pba.institute_id
         and p.id = pba.professor_id
        where pba.institute_id = p_institute_id
          and pba.batch_id = b.id
          and p.member_id = v_member_id
      )
    );

  return v_result;
end;
$$;

revoke all on function public.list_academic_branch_summaries(uuid, uuid[], boolean) from public, anon, service_role;
revoke all on function public.list_academic_course_summaries(uuid, uuid[]) from public, anon, service_role;
revoke all on function public.list_academic_session_summaries(uuid, uuid[]) from public, anon, service_role;
revoke all on function public.list_academic_subject_summaries(uuid, uuid[]) from public, anon, service_role;
revoke all on function public.list_academic_batch_summaries(uuid, uuid[], uuid, uuid) from public, anon, service_role;

grant execute on function public.list_academic_branch_summaries(uuid, uuid[], boolean) to authenticated;
grant execute on function public.list_academic_course_summaries(uuid, uuid[]) to authenticated;
grant execute on function public.list_academic_session_summaries(uuid, uuid[]) to authenticated;
grant execute on function public.list_academic_subject_summaries(uuid, uuid[]) to authenticated;
grant execute on function public.list_academic_batch_summaries(uuid, uuid[], uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. M5: Efficient DB-Side Filtering & Eligibility RPCs (SECURITY INVOKER)
-- ---------------------------------------------------------------------------
create or replace function public.get_my_institute_onboarding_counts()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'total_count', count(*),
    'active_count', count(*) filter (where i.status = 'active'),
    'owned_count', count(*) filter (where i.owner_member_id = m.id)
  )
  from public.institute_members m
  inner join public.institutes i on i.id = m.institute_id
  where m.status = 'active'
    and i.status <> 'deactivated'
    and m.auth_id = (select auth.uid());
$$;

create or replace function public.list_filtered_institute_member_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_id uuid default null,
  p_role_id uuid default null,
  p_branch_access_type text default null,
  p_has_auth boolean default null,
  p_invitation_status text default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with latest_inv as (
    select distinct on (inv.member_id)
      inv.member_id,
      case
        when inv.status = 'pending' and inv.expires_at <= now() then 'expired'
        else inv.status
      end as effective_status
    from public.institute_member_invitations inv
    where inv.institute_id = p_institute_id
    order by inv.member_id, inv.created_at desc
  ),
  filtered as (
    select
      m.id,
      m.created_at,
      m.first_name
    from public.institute_members m
    left join latest_inv li on li.member_id = m.id
    where m.institute_id = p_institute_id
      and (
        (p_status is not null and m.status = p_status)
        or (p_status is null and (p_include_archived or m.status <> 'archived'))
      )
      and (p_branch_access_type is null or m.branch_access_type = p_branch_access_type)
      and (
        p_has_auth is null
        or (p_has_auth = true and m.auth_id is not null)
        or (p_has_auth = false and m.auth_id is null)
      )
      and (
        p_branch_id is null
        or m.branch_access_type = 'all'
        or exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and imb.branch_id = p_branch_id
        )
      )
      and (
        p_role_id is null
        or exists (
          select 1
          from public.institute_member_roles mr
          where mr.institute_id = p_institute_id
            and mr.member_id = m.id
            and mr.role_id = p_role_id
        )
      )
      and (
        p_invitation_status is null
        or (p_invitation_status = 'none' and li.member_id is null)
        or (p_invitation_status <> 'none' and li.effective_status = p_invitation_status)
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or m.first_name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.last_name, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.email, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.phone, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
  select
    f.id,
    count(*) over () as total_count
  from filtered f
  order by f.created_at desc, f.first_name asc, f.id asc
  limit greatest(1, least(coalesce(p_limit, 25), 100))
  offset greatest(0, coalesce(p_offset, 0));
$$;

create or replace function public.list_filtered_institute_employee_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_id uuid default null,
  p_employment_type text default null,
  p_member_id uuid default null,
  p_is_professor boolean default null,
  p_joining_date_from date default null,
  p_joining_date_to date default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    select
      e.id,
      e.created_at,
      e.employee_code
    from public.institute_employees e
    inner join public.institute_members m
      on m.institute_id = e.institute_id
     and m.id = e.member_id
    where e.institute_id = p_institute_id
      and (
        (p_status is not null and e.status = p_status)
        or (p_status is null and (p_include_archived or e.status <> 'archived'))
      )
      and (p_employment_type is null or e.employment_type = p_employment_type)
      and (p_member_id is null or e.member_id = p_member_id)
      and (p_joining_date_from is null or e.joining_date >= p_joining_date_from)
      and (p_joining_date_to is null or e.joining_date <= p_joining_date_to)
      and (
        p_branch_id is null
        or m.branch_access_type = 'all'
        or exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and imb.branch_id = p_branch_id
        )
      )
      and (
        p_is_professor is null
        or (
          p_is_professor = true and exists (
            select 1
            from public.institute_professors p
            where p.institute_id = p_institute_id
              and p.member_id = e.member_id
          )
        )
        or (
          p_is_professor = false and not exists (
            select 1
            from public.institute_professors p
            where p.institute_id = p_institute_id
              and p.member_id = e.member_id
          )
        )
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or e.employee_code ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or e.designation ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or m.first_name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.last_name, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.email, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.phone, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
  select
    f.id,
    count(*) over () as total_count
  from filtered f
  order by f.created_at desc, f.employee_code asc, f.id asc
  limit greatest(1, least(coalesce(p_limit, 25), 100))
  offset greatest(0, coalesce(p_offset, 0));
$$;

create or replace function public.list_filtered_institute_professor_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_id uuid default null,
  p_member_id uuid default null,
  p_is_employee boolean default null,
  p_min_experience_months integer default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    select
      p.id,
      p.created_at,
      p.professor_code
    from public.institute_professors p
    inner join public.institute_members m
      on m.institute_id = p.institute_id
     and m.id = p.member_id
    where p.institute_id = p_institute_id
      and (
        (p_status is not null and p.status = p_status)
        or (p_status is null and (p_include_archived or p.status <> 'archived'))
      )
      and (p_member_id is null or p.member_id = p_member_id)
      and (p_min_experience_months is null or coalesce(p.teaching_experience_months, 0) >= p_min_experience_months)
      and (
        p_branch_id is null
        or m.branch_access_type = 'all'
        or exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and imb.branch_id = p_branch_id
        )
      )
      and (
        p_is_employee is null
        or (
          p_is_employee = true and exists (
            select 1
            from public.institute_employees e
            where e.institute_id = p_institute_id
              and e.member_id = p.member_id
          )
        )
        or (
          p_is_employee = false and not exists (
            select 1
            from public.institute_employees e
            where e.institute_id = p_institute_id
              and e.member_id = p.member_id
          )
        )
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or p.professor_code ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(p.qualifications, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(p.bio, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or m.first_name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.last_name, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.email, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.phone, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
  select
    f.id,
    count(*) over () as total_count
  from filtered f
  order by f.created_at desc, f.professor_code asc, f.id asc
  limit greatest(1, least(coalesce(p_limit, 25), 100))
  offset greatest(0, coalesce(p_offset, 0));
$$;

create or replace function public.list_filtered_academic_course_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_availability_type text default null,
  p_branch_id uuid default null,
  p_subject_id uuid default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    select
      c.id,
      c.name,
      c.code
    from public.academic_courses c
    where c.institute_id = p_institute_id
      and (
        (p_status is not null and c.status = p_status)
        or (p_status is null and (p_include_archived or c.status <> 'archived'))
      )
      and (p_branch_availability_type is null or c.branch_availability_type = p_branch_availability_type)
      and (
        p_branch_id is null
        or c.branch_availability_type = 'all'
        or exists (
          select 1
          from public.academic_course_branches cb
          where cb.institute_id = p_institute_id
            and cb.course_id = c.id
            and cb.branch_id = p_branch_id
        )
      )
      and (
        p_subject_id is null
        or exists (
          select 1
          from public.academic_course_subjects cs
          where cs.institute_id = p_institute_id
            and cs.course_id = c.id
            and cs.subject_id = p_subject_id
        )
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or c.code ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or c.name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(c.description, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
  select
    f.id,
    count(*) over () as total_count
  from filtered f
  order by f.name asc, f.code asc, f.id asc
  limit greatest(1, least(coalesce(p_limit, 25), 100))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.get_my_institute_onboarding_counts() from public, anon;
revoke all on function public.list_filtered_institute_member_ids(uuid, text, boolean, uuid, uuid, text, boolean, text, text, integer, integer) from public, anon;
revoke all on function public.list_filtered_institute_employee_ids(uuid, text, boolean, uuid, text, uuid, boolean, date, date, text, integer, integer) from public, anon;
revoke all on function public.list_filtered_institute_professor_ids(uuid, text, boolean, uuid, uuid, boolean, integer, text, integer, integer) from public, anon;
revoke all on function public.list_filtered_academic_course_ids(uuid, text, boolean, text, uuid, uuid, text, integer, integer) from public, anon;

grant execute on function public.get_my_institute_onboarding_counts() to authenticated;
grant execute on function public.list_filtered_institute_member_ids(uuid, text, boolean, uuid, uuid, text, boolean, text, text, integer, integer) to authenticated;
grant execute on function public.list_filtered_institute_employee_ids(uuid, text, boolean, uuid, text, uuid, boolean, date, date, text, integer, integer) to authenticated;
grant execute on function public.list_filtered_institute_professor_ids(uuid, text, boolean, uuid, uuid, boolean, integer, text, integer, integer) to authenticated;
grant execute on function public.list_filtered_academic_course_ids(uuid, text, boolean, text, uuid, uuid, text, integer, integer) to authenticated;
