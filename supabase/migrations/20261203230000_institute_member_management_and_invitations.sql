-- Migration 14: Institute Member Management, Invitations Persistence, Permissions, RLS Tightening, and Atomic RPCs
-- Authority: docs/database/01-foundation.md, docs/domains/foundation.md, docs/DECISIONS.md (DEC-2026-014)

-- ---------------------------------------------------------------------------
-- 1. Register Member Permissions & Update Predefined Administrator Role
-- ---------------------------------------------------------------------------
insert into public.institute_permissions (key, module, description)
values
  ('members.read', 'members', 'View institute members and their membership details'),
  ('members.invite', 'members', 'Invite institute members and manage CRM access invitations')
on conflict (key) do nothing;

-- Backfill members.read and members.invite onto existing predefined Administrator roles.
-- Other predefined roles (receptionist, accountant, counselor, professor) remain unchanged.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
inner join public.institute_permissions p
  on p.key in ('members.read', 'members.invite')
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Create public.institute_member_invitations
-- ---------------------------------------------------------------------------
create table public.institute_member_invitations (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  member_id uuid not null,
  email text not null,
  token_hash text null,
  status text not null default 'pending',
  invited_by_member_id uuid not null,
  sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz null,
  accepted_auth_id uuid null,
  revoked_at timestamptz null,
  revoked_by_member_id uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fk_institute_member_invitations_institute
    foreign key (institute_id) references public.institutes (id) on delete restrict,
  constraint fk_institute_member_invitations_member
    foreign key (institute_id, member_id)
    references public.institute_members (institute_id, id) on delete restrict,
  constraint fk_institute_member_invitations_invited_by
    foreign key (institute_id, invited_by_member_id)
    references public.institute_members (institute_id, id) on delete restrict,
  constraint fk_institute_member_invitations_revoked_by
    foreign key (institute_id, revoked_by_member_id)
    references public.institute_members (institute_id, id) on delete restrict,
  constraint fk_institute_member_invitations_accepted_auth
    foreign key (accepted_auth_id) references public.institute_auth (id) on delete restrict,
  constraint chk_institute_member_invitations_email_normalized
    check (btrim(email) <> '' and email = lower(btrim(email))),
  constraint chk_institute_member_invitations_status
    check (status in ('pending', 'accepted', 'revoked', 'expired')),
  constraint chk_institute_member_invitations_expires_after_sent
    check (expires_at > sent_at),
  constraint chk_institute_member_invitations_pending_token
    check (
      (status = 'pending' and token_hash is not null and btrim(token_hash) <> '')
      or (status <> 'pending' and token_hash is null)
    ),
  constraint chk_institute_member_invitations_accepted_fields
    check (
      (status = 'accepted' and accepted_at is not null and accepted_auth_id is not null)
      or (status <> 'accepted' and accepted_at is null and accepted_auth_id is null)
    ),
  constraint chk_institute_member_invitations_revoked_fields
    check (
      (status = 'revoked' and revoked_at is not null and revoked_by_member_id is not null)
      or (status <> 'revoked' and revoked_at is null and revoked_by_member_id is null)
    )
);

create unique index uq_institute_member_invitations_token_hash
  on public.institute_member_invitations (token_hash)
  where token_hash is not null;

create unique index uq_institute_member_invitations_pending_member
  on public.institute_member_invitations (institute_id, member_id)
  where status = 'pending';

create unique index uq_institute_member_invitations_pending_email
  on public.institute_member_invitations (institute_id, email)
  where status = 'pending';

create index idx_institute_member_invitations_institute_status
  on public.institute_member_invitations (institute_id, status);

create index idx_institute_member_invitations_member_created
  on public.institute_member_invitations (institute_id, member_id, created_at desc);

create index idx_institute_member_invitations_pending_expires
  on public.institute_member_invitations (expires_at)
  where status = 'pending';

create trigger trg_institute_member_invitations_set_updated_at
  before update on public.institute_member_invitations
  for each row
  execute function private.set_updated_at();

alter table public.institute_member_invitations enable row level security;

revoke all on table public.institute_member_invitations from public, anon, authenticated;

-- Never expose token_hash to authenticated clients.
grant select (
  id, institute_id, member_id, email, status, invited_by_member_id,
  sent_at, expires_at, accepted_at, accepted_auth_id, revoked_at, revoked_by_member_id,
  created_at, updated_at
) on table public.institute_member_invitations to authenticated;

grant all on table public.institute_member_invitations to service_role;

-- ---------------------------------------------------------------------------
-- 3. Private Member Authorization Helpers & RLS Tightening
-- ---------------------------------------------------------------------------
create or replace function private.current_institute_member_id(p_institute_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id
  from public.institute_members m
  inner join public.institute_auth a
    on a.id = m.auth_id
  inner join public.institutes i
    on i.id = m.institute_id
  where m.institute_id = p_institute_id
    and m.auth_id = (select auth.uid())
    and ((select auth.jwt()) -> 'app_metadata' ->> 'actor_type') = 'institute'
    and a.status = 'active'
    and m.status = 'active'
    and i.status <> 'deactivated'
    and (
      nullif((select auth.jwt()) -> 'app_metadata' ->> 'institute_id', '') is null
      or m.institute_id = ((select auth.jwt()) -> 'app_metadata' ->> 'institute_id')::uuid
    )
  limit 1;
$$;

create or replace function private.can_access_institute_member(
  p_institute_id uuid,
  p_target_member_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.institute_members target_m
    where target_m.institute_id = p_institute_id
      and target_m.id = p_target_member_id
      and (p_institute_id in (select private.user_institute_ids()))
      and (
        target_m.auth_id = (select private.current_institute_auth_id())
        or (
          (
            private.is_institute_owner(p_institute_id)
            or private.has_institute_permission(p_institute_id, 'members.read')
            or private.has_institute_permission(p_institute_id, 'members.manage')
            or private.has_institute_permission(p_institute_id, 'members.invite')
            or private.has_institute_permission(p_institute_id, 'roles.manage')
            or private.has_institute_permission(p_institute_id, 'branches.manage')
          )
          and (
            private.actor_has_all_branch_access(p_institute_id)
            or (
              target_m.branch_access_type = 'selected'
              and (
                not exists (
                  select 1
                  from public.institute_member_branches imb
                  where imb.institute_id = p_institute_id
                    and imb.member_id = target_m.id
                )
                or exists (
                  select 1
                  from public.institute_member_branches imb
                  where imb.institute_id = p_institute_id
                    and imb.member_id = target_m.id
                    and imb.branch_id in (select private.authorized_branch_ids(p_institute_id))
                )
              )
            )
          )
        )
      )
  );
$$;

create or replace function private.assert_actor_can_manage_member(
  p_institute_id uuid,
  p_target_member_id uuid
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_target public.institute_members%rowtype;
begin
  if private.actor_has_all_branch_access(p_institute_id) then
    return;
  end if;

  select m.* into v_target
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_target_member_id;

  if not found then
    return;
  end if;

  if v_target.branch_access_type = 'all' then
    raise exception 'BRANCH_ACCESS_DENIED: Cannot manage a member with all-branch access'
      using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.institute_member_branches imb
    where imb.institute_id = p_institute_id
      and imb.member_id = p_target_member_id
      and not private.has_branch_access(p_institute_id, imb.branch_id)
  ) then
    raise exception 'BRANCH_ACCESS_DENIED: Target member has access to branches outside your scope'
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function private.current_institute_member_id(uuid) from public, anon;
revoke all on function private.can_access_institute_member(uuid, uuid) from public, anon;
revoke all on function private.assert_actor_can_manage_member(uuid, uuid) from public, anon, authenticated;

grant execute on function private.current_institute_member_id(uuid) to authenticated, service_role;
grant execute on function private.can_access_institute_member(uuid, uuid) to authenticated, service_role;

-- Tighten institute_members RLS policies while preserving self-access, auth switching, and onboarding.
drop policy if exists institute_members_select_member on public.institute_members;
create policy institute_members_select_member
  on public.institute_members
  for select
  to authenticated
  using (
    institute_id in (select private.user_institute_ids())
    and (select private.can_access_institute_member(institute_id, id))
  );

drop policy if exists institute_members_insert_authorized on public.institute_members;
create policy institute_members_insert_authorized
  on public.institute_members
  for insert
  to authenticated
  with check (
    (select private.has_institute_permission(institute_id, 'members.manage'))
    and auth_id is null
    and (
      branch_access_type = 'selected'
      or (select private.actor_has_all_branch_access(institute_id))
    )
  );

drop policy if exists institute_members_update_authorized on public.institute_members;
create policy institute_members_update_authorized
  on public.institute_members
  for update
  to authenticated
  using (
    (select private.has_institute_permission(institute_id, 'members.manage'))
    and (
      (select private.is_institute_owner(institute_id))
      or (
        id <> (select i.owner_member_id from public.institutes i where i.id = institute_id)
        and (select private.can_access_institute_member(institute_id, id))
      )
    )
  )
  with check (
    (select private.has_institute_permission(institute_id, 'members.manage'))
    and (
      (select private.is_institute_owner(institute_id))
      or id <> (select i.owner_member_id from public.institutes i where i.id = institute_id)
    )
    and (
      branch_access_type = 'selected'
      or (select private.actor_has_all_branch_access(institute_id))
    )
  );

-- Invitation RLS (read-only for authorized members within branch scope; mutations via SECURITY DEFINER RPCs).
create policy institute_member_invitations_select_authorized
  on public.institute_member_invitations
  for select
  to authenticated
  using (
    (
      (select private.has_institute_permission(institute_id, 'members.read'))
      or (select private.has_institute_permission(institute_id, 'members.manage'))
      or (select private.has_institute_permission(institute_id, 'members.invite'))
    )
    and (select private.can_access_institute_member(institute_id, member_id))
  );

-- ---------------------------------------------------------------------------
-- 4. Internal Formatting Helpers
-- ---------------------------------------------------------------------------
create or replace function private.format_institute_member_invitation_json(p_invitation_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', inv.id,
    'institute_id', inv.institute_id,
    'member_id', inv.member_id,
    'email', inv.email,
    'status', case
      when inv.status = 'pending' and inv.expires_at <= now() then 'expired'
      else inv.status
    end,
    'invited_by_member_id', inv.invited_by_member_id,
    'sent_at', inv.sent_at,
    'expires_at', inv.expires_at,
    'accepted_at', inv.accepted_at,
    'accepted_auth_id', inv.accepted_auth_id,
    'revoked_at', inv.revoked_at,
    'revoked_by_member_id', inv.revoked_by_member_id,
    'created_at', inv.created_at,
    'updated_at', inv.updated_at
  )
  from public.institute_member_invitations inv
  where inv.id = p_invitation_id;
$$;

create or replace function private.format_institute_member_json(
  p_institute_id uuid,
  p_member_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner_member_id uuid;
  v_member public.institute_members%rowtype;
  v_roles jsonb;
  v_branch_ids jsonb;
  v_latest_inv_id uuid;
  v_latest_inv jsonb := null;
begin
  select i.owner_member_id into v_owner_member_id
  from public.institutes i
  where i.id = p_institute_id;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id;

  if not found then
    return null;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'system_key', r.system_key,
        'status', r.status
      ) order by r.name
    ),
    '[]'::jsonb
  )
  into v_roles
  from public.institute_member_roles mr
  inner join public.institute_roles r
    on r.institute_id = mr.institute_id
   and r.id = mr.role_id
  where mr.institute_id = p_institute_id
    and mr.member_id = p_member_id;

  select coalesce(jsonb_agg(imb.branch_id order by imb.branch_id), '[]'::jsonb)
    into v_branch_ids
  from public.institute_member_branches imb
  where imb.institute_id = p_institute_id
    and imb.member_id = p_member_id;

  select inv.id into v_latest_inv_id
  from public.institute_member_invitations inv
  where inv.institute_id = p_institute_id
    and inv.member_id = p_member_id
  order by inv.created_at desc
  limit 1;

  if v_latest_inv_id is not null then
    v_latest_inv := private.format_institute_member_invitation_json(v_latest_inv_id);
  end if;

  return jsonb_build_object(
    'id', v_member.id,
    'institute_id', v_member.institute_id,
    'auth_id', v_member.auth_id,
    'first_name', v_member.first_name,
    'last_name', v_member.last_name,
    'email', v_member.email,
    'phone', v_member.phone,
    'avatar_url', v_member.avatar_url,
    'date_of_birth', v_member.date_of_birth,
    'gender', v_member.gender,
    'address', v_member.address,
    'branch_access_type', v_member.branch_access_type,
    'notification_preferences', v_member.notification_preferences,
    'status', v_member.status,
    'created_at', v_member.created_at,
    'updated_at', v_member.updated_at,
    'is_owner', (v_member.id = v_owner_member_id),
    'has_crm_access', (v_member.auth_id is not null and v_member.status = 'active'),
    'roles', v_roles,
    'assigned_branch_ids', v_branch_ids,
    'latest_invitation', v_latest_inv
  );
end;
$$;

revoke all on function private.format_institute_member_invitation_json(uuid) from public, anon, authenticated;
revoke all on function private.format_institute_member_json(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Authenticated Atomic Member Management RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_institute_member(
  p_institute_id uuid,
  p_first_name text,
  p_last_name text default null,
  p_email text default null,
  p_phone text default null,
  p_avatar_url text default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_address text default null,
  p_notification_preferences jsonb default '{}'::jsonb,
  p_branch_access_type text default null,
  p_branch_ids uuid[] default null,
  p_role_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_clean_first_name text;
  v_distinct_role_ids uuid[] := '{}'::uuid[];
  v_distinct_branch_ids uuid[] := '{}'::uuid[];
  v_active_role_count integer;
  v_valid_branch_count integer;
  v_has_admin_role boolean := false;
  v_effective_branch_access_type text;
  v_role_id uuid;
  v_branch_id uuid;
  v_member_id uuid;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.manage') then
    raise exception 'PERMISSION_DENIED: members.manage permission is required'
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

  v_clean_first_name := nullif(btrim(coalesce(p_first_name, '')), '');
  if v_clean_first_name is null then
    raise exception 'INVALID_MEMBER_NAME: first_name is required'
      using errcode = '22023';
  end if;

  if p_notification_preferences is null or jsonb_typeof(p_notification_preferences) <> 'object' then
    raise exception 'INVALID_NOTIFICATION_PREFERENCES: notification_preferences must be a JSON object'
      using errcode = '22023';
  end if;

  if p_date_of_birth is not null and p_date_of_birth > current_date then
    raise exception 'INVALID_DATE_OF_BIRTH: date_of_birth cannot be in the future'
      using errcode = '22023';
  end if;

  if p_role_ids is not null then
    select coalesce(array_agg(distinct r_id), '{}'::uuid[])
      into v_distinct_role_ids
    from unnest(p_role_ids) as r_id
    where r_id is not null;
  end if;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) > 0 then
    if not private.has_institute_permission(p_institute_id, 'roles.manage') then
      raise exception 'PERMISSION_DENIED: roles.manage permission is required to assign roles'
        using errcode = '42501';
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

    if not private.is_institute_owner(p_institute_id) then
      for v_role_id in select unnest(v_distinct_role_ids)
      loop
        if not private.actor_has_all_role_permissions(p_institute_id, v_role_id) then
          raise exception 'PRIVILEGE_ESCALATION: Cannot assign a role with permissions beyond your own authority'
            using errcode = '42501';
        end if;
      end loop;
    end if;

    select exists (
      select 1
      from public.institute_roles r
      where r.institute_id = p_institute_id
        and r.id = any(v_distinct_role_ids)
        and r.system_key = 'administrator'
    ) into v_has_admin_role;
  end if;

  if p_branch_ids is not null then
    select coalesce(array_agg(distinct b_id), '{}'::uuid[])
      into v_distinct_branch_ids
    from unnest(p_branch_ids) as b_id
    where b_id is not null;
  end if;

  if p_branch_access_type is not null then
    if p_branch_access_type not in ('all', 'selected') then
      raise exception 'INVALID_BRANCH_ACCESS_TYPE: branch_access_type must be all or selected'
        using errcode = '22023';
    end if;
    v_effective_branch_access_type := p_branch_access_type;
  elsif coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
    v_effective_branch_access_type := 'selected';
  elsif v_has_admin_role then
    v_effective_branch_access_type := 'all';
  else
    v_effective_branch_access_type := 'selected';
  end if;

  if v_effective_branch_access_type = 'all' then
    if coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
      raise exception 'INVALID_BRANCH_ASSIGNMENT: branch_ids must be empty when branch_access_type is all'
        using errcode = '22023';
    end if;

    if not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED: Cannot grant all-branch access beyond your own branch scope'
        using errcode = '42501';
    end if;
  else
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

      if not private.actor_has_all_branch_access(p_institute_id) then
        for v_branch_id in select unnest(v_distinct_branch_ids)
        loop
          if not private.has_branch_access(p_institute_id, v_branch_id) then
            raise exception 'BRANCH_ACCESS_DENIED: Cannot assign branches outside your own authorized scope'
              using errcode = '42501';
          end if;
        end loop;
      end if;
    end if;
  end if;

  -- Members exist independently of authentication accounts and do not consume employees.limit.
  insert into public.institute_members (
    institute_id,
    auth_id,
    first_name,
    last_name,
    email,
    phone,
    avatar_url,
    date_of_birth,
    gender,
    address,
    branch_access_type,
    notification_preferences,
    status
  ) values (
    p_institute_id,
    null,
    v_clean_first_name,
    nullif(btrim(p_last_name), ''),
    nullif(lower(btrim(p_email)), ''),
    nullif(btrim(p_phone), ''),
    nullif(btrim(p_avatar_url), ''),
    p_date_of_birth,
    nullif(btrim(p_gender), ''),
    nullif(btrim(p_address), ''),
    v_effective_branch_access_type,
    p_notification_preferences,
    'active'
  )
  returning id into v_member_id;

  if coalesce(array_length(v_distinct_role_ids, 1), 0) > 0 then
    insert into public.institute_member_roles (institute_id, member_id, role_id)
    select p_institute_id, v_member_id, r_id
    from unnest(v_distinct_role_ids) as r_id
    on conflict (member_id, role_id) do nothing;
  end if;

  if v_effective_branch_access_type = 'selected'
     and coalesce(array_length(v_distinct_branch_ids, 1), 0) > 0 then
    insert into public.institute_member_branches (institute_id, member_id, branch_id)
    select p_institute_id, v_member_id, b_id
    from unnest(v_distinct_branch_ids) as b_id
    on conflict (member_id, branch_id) do nothing;
  end if;

  return private.format_institute_member_json(p_institute_id, v_member_id);
end;
$$;

create or replace function public.update_institute_member(
  p_institute_id uuid,
  p_member_id uuid,
  p_first_name text default null,
  p_last_name text default null,
  p_set_last_name boolean default false,
  p_email text default null,
  p_set_email boolean default false,
  p_phone text default null,
  p_set_phone boolean default false,
  p_avatar_url text default null,
  p_set_avatar_url boolean default false,
  p_date_of_birth date default null,
  p_set_date_of_birth boolean default false,
  p_gender text default null,
  p_set_gender boolean default false,
  p_address text default null,
  p_set_address boolean default false,
  p_notification_preferences jsonb default null,
  p_set_notification_preferences boolean default false,
  p_set_branches boolean default false,
  p_branch_access_type text default null,
  p_branch_ids uuid[] default '{}'::uuid[],
  p_set_roles boolean default false,
  p_role_ids uuid[] default '{}'::uuid[]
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
  v_next_first_name text;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.manage') then
    raise exception 'PERMISSION_DENIED: members.manage permission is required'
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
    raise exception 'OWNER_PROTECTED: Only the institute primary owner can update the owner profile'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, p_member_id);

  if v_member.status = 'archived' then
    raise exception 'MEMBER_ARCHIVED: Archived members cannot be modified'
      using errcode = '23514';
  end if;

  if p_first_name is not null then
    v_next_first_name := nullif(btrim(p_first_name), '');
    if v_next_first_name is null then
      raise exception 'INVALID_MEMBER_NAME: first_name cannot be empty'
        using errcode = '22023';
    end if;
  else
    v_next_first_name := v_member.first_name;
  end if;

  if p_set_date_of_birth and p_date_of_birth is not null and p_date_of_birth > current_date then
    raise exception 'INVALID_DATE_OF_BIRTH: date_of_birth cannot be in the future'
      using errcode = '22023';
  end if;

  if p_set_notification_preferences and (
    p_notification_preferences is null or jsonb_typeof(p_notification_preferences) <> 'object'
  ) then
    raise exception 'INVALID_NOTIFICATION_PREFERENCES: notification_preferences must be a JSON object'
      using errcode = '22023';
  end if;

  update public.institute_members
  set first_name = v_next_first_name,
      last_name = case when p_set_last_name then nullif(btrim(p_last_name), '') else v_member.last_name end,
      email = case when p_set_email then nullif(lower(btrim(p_email)), '') else v_member.email end,
      phone = case when p_set_phone then nullif(btrim(p_phone), '') else v_member.phone end,
      avatar_url = case when p_set_avatar_url then nullif(btrim(p_avatar_url), '') else v_member.avatar_url end,
      date_of_birth = case when p_set_date_of_birth then p_date_of_birth else v_member.date_of_birth end,
      gender = case when p_set_gender then nullif(btrim(p_gender), '') else v_member.gender end,
      address = case when p_set_address then nullif(btrim(p_address), '') else v_member.address end,
      notification_preferences = case
        when p_set_notification_preferences then p_notification_preferences
        else v_member.notification_preferences
      end
  where institute_id = p_institute_id
    and id = p_member_id;

  if p_set_branches then
    perform public.set_institute_member_branch_access(
      p_institute_id,
      p_member_id,
      coalesce(p_branch_access_type, v_member.branch_access_type),
      coalesce(p_branch_ids, '{}'::uuid[])
    );
  end if;

  if p_set_roles then
    perform public.set_institute_member_roles(
      p_institute_id,
      p_member_id,
      coalesce(p_role_ids, '{}'::uuid[])
    );
  end if;

  return private.format_institute_member_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.deactivate_institute_member(
  p_institute_id uuid,
  p_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_actor_member_id uuid;
  v_member public.institute_members%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.manage') then
    raise exception 'PERMISSION_DENIED: members.manage permission is required'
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

  v_actor_member_id := private.current_institute_member_id(p_institute_id);

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id then
    raise exception 'OWNER_PROTECTED: Primary owner membership cannot be deactivated until ownership is transferred'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, p_member_id);

  if v_member.status = 'archived' then
    raise exception 'MEMBER_ARCHIVED: Archived members cannot be deactivated'
      using errcode = '23514';
  end if;

  if v_member.status = 'inactive' then
    raise exception 'MEMBER_ALREADY_INACTIVE: Member is already inactive'
      using errcode = '23514';
  end if;

  update public.institute_members
  set status = 'inactive'
  where institute_id = p_institute_id
    and id = p_member_id;

  -- Revoke any pending invitations for this member without altering global auth or other institutes.
  update public.institute_member_invitations
  set status = 'revoked',
      token_hash = null,
      revoked_at = now(),
      revoked_by_member_id = v_actor_member_id
  where institute_id = p_institute_id
    and member_id = p_member_id
    and status = 'pending';

  return private.format_institute_member_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.reactivate_institute_member(
  p_institute_id uuid,
  p_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_member public.institute_members%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.manage') then
    raise exception 'PERMISSION_DENIED: members.manage permission is required'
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

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, p_member_id);

  if v_member.status = 'archived' then
    raise exception 'MEMBER_ARCHIVED: Archived members cannot be reactivated'
      using errcode = '23514';
  end if;

  if v_member.status = 'active' then
    raise exception 'MEMBER_ALREADY_ACTIVE: Member is already active'
      using errcode = '23514';
  end if;

  update public.institute_members
  set status = 'active'
  where institute_id = p_institute_id
    and id = p_member_id;

  return private.format_institute_member_json(p_institute_id, p_member_id);
end;
$$;

create or replace function public.archive_institute_member(
  p_institute_id uuid,
  p_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_owner_member_id uuid;
  v_actor_member_id uuid;
  v_member public.institute_members%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.manage') then
    raise exception 'PERMISSION_DENIED: members.manage permission is required'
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

  v_actor_member_id := private.current_institute_member_id(p_institute_id);

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_member_id = v_owner_member_id then
    raise exception 'OWNER_PROTECTED: Primary owner membership cannot be archived until ownership is transferred'
      using errcode = '42501';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, p_member_id);

  if v_member.status = 'archived' then
    raise exception 'MEMBER_ALREADY_ARCHIVED: Member is already archived'
      using errcode = '23514';
  end if;

  update public.institute_members
  set status = 'archived'
  where institute_id = p_institute_id
    and id = p_member_id;

  update public.institute_member_invitations
  set status = 'revoked',
      token_hash = null,
      revoked_at = now(),
      revoked_by_member_id = v_actor_member_id
  where institute_id = p_institute_id
    and member_id = p_member_id
    and status = 'pending';

  return private.format_institute_member_json(p_institute_id, p_member_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Authenticated Atomic Member Invitation Management RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_institute_member_invitation(
  p_institute_id uuid,
  p_member_id uuid,
  p_email text default null,
  p_token_hash text default null,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst public.institutes%rowtype;
  v_actor_member_id uuid;
  v_member public.institute_members%rowtype;
  v_clean_email text;
  v_clean_token_hash text;
  v_invitation_id uuid;
  v_account_exists boolean := false;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.invite') then
    raise exception 'PERMISSION_DENIED: members.invite permission is required'
      using errcode = '42501';
  end if;

  select i.* into v_inst
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst.status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  v_actor_member_id := private.current_institute_member_id(p_institute_id);
  if v_actor_member_id is null then
    raise exception 'PERMISSION_DENIED: Active membership is required'
      using errcode = '42501';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = p_member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, p_member_id);

  if v_member.status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE: Only active members can be invited to CRM access'
      using errcode = '23514';
  end if;

  if v_member.auth_id is not null then
    raise exception 'MEMBER_ALREADY_LINKED: Member already has a linked authentication account'
      using errcode = '23505';
  end if;

  v_clean_email := nullif(lower(btrim(coalesce(p_email, v_member.email, ''))), '');
  if v_clean_email is null then
    raise exception 'INVITATION_EMAIL_REQUIRED: An email address is required to send an invitation'
      using errcode = '22023';
  end if;

  v_clean_token_hash := nullif(btrim(coalesce(p_token_hash, '')), '');
  if v_clean_token_hash is null or p_expires_at is null or p_expires_at <= now() then
    raise exception 'INVALID_INVITATION_TOKEN_PAYLOAD: Valid token hash and future expiry are required'
      using errcode = '22023';
  end if;

  -- Clean up expired pending invitations in this institute before checking duplicates.
  update public.institute_member_invitations
  set status = 'expired',
      token_hash = null
  where institute_id = p_institute_id
    and status = 'pending'
    and expires_at <= now();

  if exists (
    select 1
    from public.institute_member_invitations inv
    where inv.institute_id = p_institute_id
      and inv.status = 'pending'
      and (inv.member_id = p_member_id or inv.email = v_clean_email)
  ) then
    raise exception 'INVITATION_ALREADY_PENDING: An active invitation is already pending for this member or email'
      using errcode = '23505';
  end if;

  -- Prevent inviting an email whose auth account already holds a membership in this institute.
  if exists (
    select 1
    from public.institute_members m2
    inner join public.institute_auth a
      on a.id = m2.auth_id
    where m2.institute_id = p_institute_id
      and a.email = v_clean_email
  ) then
    raise exception 'AUTH_ALREADY_MEMBER: This email already belongs to a linked member in this institute'
      using errcode = '23505';
  end if;

  select exists (
    select 1
    from public.institute_auth a
    where a.email = v_clean_email
      and a.status = 'active'
  ) into v_account_exists;

  insert into public.institute_member_invitations (
    institute_id,
    member_id,
    email,
    token_hash,
    status,
    invited_by_member_id,
    sent_at,
    expires_at
  ) values (
    p_institute_id,
    p_member_id,
    v_clean_email,
    v_clean_token_hash,
    'pending',
    v_actor_member_id,
    now(),
    p_expires_at
  )
  returning id into v_invitation_id;

  return jsonb_build_object(
    'invitation', private.format_institute_member_invitation_json(v_invitation_id),
    'institute_name', v_inst.name,
    'account_exists', v_account_exists
  );
end;
$$;

create or replace function public.resend_institute_member_invitation(
  p_institute_id uuid,
  p_invitation_id uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_cooldown_seconds integer default 60
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst public.institutes%rowtype;
  v_inv public.institute_member_invitations%rowtype;
  v_member public.institute_members%rowtype;
  v_clean_token_hash text;
  v_account_exists boolean := false;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.invite') then
    raise exception 'PERMISSION_DENIED: members.invite permission is required'
      using errcode = '42501';
  end if;

  select i.* into v_inst
  from public.institutes i
  where i.id = p_institute_id
  for share;

  if not found or v_inst.status <> 'active' then
    raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required'
      using errcode = '42501';
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);

  select inv.* into v_inv
  from public.institute_member_invitations inv
  where inv.institute_id = p_institute_id
    and inv.id = p_invitation_id
  for update;

  if not found then
    raise exception 'INVITATION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = p_institute_id
    and m.id = v_inv.member_id
  for update;

  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_member.id);

  if v_inv.status = 'accepted' then
    raise exception 'INVITATION_ALREADY_ACCEPTED: Accepted invitations cannot be resent'
      using errcode = '23514';
  end if;

  if v_inv.status = 'revoked' then
    raise exception 'INVITATION_REVOKED: Revoked invitations cannot be resent'
      using errcode = '23514';
  end if;

  if v_member.status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE: Only active members can receive invitations'
      using errcode = '23514';
  end if;

  if v_member.auth_id is not null then
    raise exception 'MEMBER_ALREADY_LINKED: Member already has a linked authentication account'
      using errcode = '23505';
  end if;

  if v_inv.status = 'pending' and v_inv.expires_at > now() and coalesce(p_cooldown_seconds, 0) > 0 then
    if v_inv.sent_at + make_interval(secs => p_cooldown_seconds) > now() then
      raise exception 'INVITATION_RESEND_COOLDOWN: Please wait before resending this invitation'
        using errcode = '42901';
    end if;
  end if;

  -- If resending an expired invitation, verify no newer pending invitation exists for member/email.
  if v_inv.status = 'expired' then
    if exists (
      select 1
      from public.institute_member_invitations other_inv
      where other_inv.institute_id = p_institute_id
        and other_inv.id <> v_inv.id
        and other_inv.status = 'pending'
        and other_inv.expires_at > now()
        and (other_inv.member_id = v_inv.member_id or other_inv.email = v_inv.email)
    ) then
      raise exception 'INVITATION_ALREADY_PENDING: Another active invitation is already pending'
        using errcode = '23505';
    end if;
  end if;

  v_clean_token_hash := nullif(btrim(coalesce(p_token_hash, '')), '');
  if v_clean_token_hash is null or p_expires_at is null or p_expires_at <= now() then
    raise exception 'INVALID_INVITATION_TOKEN_PAYLOAD: Valid token hash and future expiry are required'
      using errcode = '22023';
  end if;

  update public.institute_member_invitations
  set status = 'pending',
      token_hash = v_clean_token_hash,
      sent_at = now(),
      expires_at = p_expires_at
  where id = p_invitation_id;

  select exists (
    select 1
    from public.institute_auth a
    where a.email = v_inv.email
      and a.status = 'active'
  ) into v_account_exists;

  return jsonb_build_object(
    'invitation', private.format_institute_member_invitation_json(p_invitation_id),
    'institute_name', v_inst.name,
    'account_exists', v_account_exists
  );
end;
$$;

create or replace function public.revoke_institute_member_invitation(
  p_institute_id uuid,
  p_invitation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inst_status text;
  v_actor_member_id uuid;
  v_inv public.institute_member_invitations%rowtype;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, 'members.invite') then
    raise exception 'PERMISSION_DENIED: members.invite permission is required'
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

  v_actor_member_id := private.current_institute_member_id(p_institute_id);
  if v_actor_member_id is null then
    raise exception 'PERMISSION_DENIED: Active membership is required'
      using errcode = '42501';
  end if;

  select inv.* into v_inv
  from public.institute_member_invitations inv
  where inv.institute_id = p_institute_id
    and inv.id = p_invitation_id
  for update;

  if not found then
    raise exception 'INVITATION_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform private.assert_actor_can_manage_member(p_institute_id, v_inv.member_id);

  if v_inv.status = 'accepted' then
    raise exception 'INVITATION_ALREADY_ACCEPTED: Accepted invitations cannot be revoked'
      using errcode = '23514';
  end if;

  if v_inv.status = 'revoked' then
    raise exception 'INVITATION_ALREADY_REVOKED: Invitation is already revoked'
      using errcode = '23514';
  end if;

  if v_inv.status = 'expired' then
    raise exception 'INVITATION_EXPIRED: Expired invitations cannot be revoked'
      using errcode = '23514';
  end if;

  update public.institute_member_invitations
  set status = 'revoked',
      token_hash = null,
      revoked_at = now(),
      revoked_by_member_id = v_actor_member_id
  where id = p_invitation_id;

  return private.format_institute_member_invitation_json(p_invitation_id);
end;
$$;

revoke all on function public.create_institute_member(
  uuid, text, text, text, text, text, date, text, text, jsonb, text, uuid[], uuid[]
) from public, anon, service_role;
revoke all on function public.update_institute_member(
  uuid, uuid, text, text, boolean, text, boolean, text, boolean, text, boolean, date, boolean, text, boolean, text, boolean, jsonb, boolean, boolean, text, uuid[], boolean, uuid[]
) from public, anon, service_role;
revoke all on function public.deactivate_institute_member(uuid, uuid) from public, anon, service_role;
revoke all on function public.reactivate_institute_member(uuid, uuid) from public, anon, service_role;
revoke all on function public.archive_institute_member(uuid, uuid) from public, anon, service_role;
revoke all on function public.create_institute_member_invitation(uuid, uuid, text, text, timestamptz) from public, anon, service_role;
revoke all on function public.resend_institute_member_invitation(uuid, uuid, text, timestamptz, integer) from public, anon, service_role;
revoke all on function public.revoke_institute_member_invitation(uuid, uuid) from public, anon, service_role;

grant execute on function public.create_institute_member(
  uuid, text, text, text, text, text, date, text, text, jsonb, text, uuid[], uuid[]
) to authenticated;
grant execute on function public.update_institute_member(
  uuid, uuid, text, text, boolean, text, boolean, text, boolean, text, boolean, date, boolean, text, boolean, text, boolean, jsonb, boolean, boolean, text, uuid[], boolean, uuid[]
) to authenticated;
grant execute on function public.deactivate_institute_member(uuid, uuid) to authenticated;
grant execute on function public.reactivate_institute_member(uuid, uuid) to authenticated;
grant execute on function public.archive_institute_member(uuid, uuid) to authenticated;
grant execute on function public.create_institute_member_invitation(uuid, uuid, text, text, timestamptz) to authenticated;
grant execute on function public.resend_institute_member_invitation(uuid, uuid, text, timestamptz, integer) to authenticated;
grant execute on function public.revoke_institute_member_invitation(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Service-Role-Only Invitation Inspection & Dual-Flow Acceptance RPCs
-- ---------------------------------------------------------------------------
create or replace function public.inspect_institute_member_invitation(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inv public.institute_member_invitations%rowtype;
  v_inst public.institutes%rowtype;
  v_member public.institute_members%rowtype;
  v_auth public.institute_auth%rowtype;
  v_account_exists boolean := false;
  v_flow text := 'create_account';
begin
  select inv.* into v_inv
  from public.institute_member_invitations inv
  where inv.token_hash = nullif(btrim(coalesce(p_token_hash, '')), '');

  if not found or v_inv.status <> 'pending' then
    raise exception 'INVALID_INVITATION_TOKEN: Invalid or already used invitation link'
      using errcode = 'P0002';
  end if;

  if v_inv.expires_at <= now() then
    raise exception 'INVITATION_EXPIRED: Invitation link has expired'
      using errcode = '23514';
  end if;

  select i.* into v_inst
  from public.institutes i
  where i.id = v_inv.institute_id;

  if not found or v_inst.status = 'deactivated' then
    raise exception 'INSTITUTE_NOT_FOUND: Institute is no longer active'
      using errcode = 'P0002';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = v_inv.institute_id
    and m.id = v_inv.member_id;

  if not found or v_member.status <> 'active' or v_member.auth_id is not null then
    raise exception 'INVITATION_NO_LONGER_ELIGIBLE: Member is no longer eligible for invitation acceptance'
      using errcode = '23514';
  end if;

  select a.* into v_auth
  from public.institute_auth a
  where a.email = v_inv.email;

  if found then
    if v_auth.status = 'disabled' then
      raise exception 'ACCOUNT_DISABLED: Authentication account is disabled'
        using errcode = '42501';
    elsif v_auth.status = 'active' then
      v_account_exists := true;
      v_flow := 'link_existing_account';
    end if;
  end if;

  return jsonb_build_object(
    'invitation', jsonb_build_object(
      'id', v_inv.id,
      'institute_id', v_inv.institute_id,
      'institute_name', v_inst.name,
      'member_id', v_inv.member_id,
      'member_first_name', v_member.first_name,
      'member_last_name', v_member.last_name,
      'email', v_inv.email,
      'status', v_inv.status,
      'expires_at', v_inv.expires_at
    ),
    'account_exists', v_account_exists,
    'flow', v_flow
  );
end;
$$;

create or replace function public.accept_member_invitation_new_account(
  p_token_hash text,
  p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.institute_member_invitations%rowtype;
  v_inst public.institutes%rowtype;
  v_member public.institute_members%rowtype;
  v_auth public.institute_auth%rowtype;
  v_now timestamptz := now();
begin
  if nullif(btrim(coalesce(p_password_hash, '')), '') is null then
    raise exception 'PASSWORD_REQUIRED: Password hash is required'
      using errcode = '22023';
  end if;

  select inv.* into v_inv
  from public.institute_member_invitations inv
  where inv.token_hash = nullif(btrim(coalesce(p_token_hash, '')), '')
  for update;

  if not found or v_inv.status <> 'pending' then
    raise exception 'INVALID_INVITATION_TOKEN: Invalid or already used invitation link'
      using errcode = 'P0002';
  end if;

  if v_inv.expires_at <= v_now then
    raise exception 'INVITATION_EXPIRED: Invitation link has expired'
      using errcode = '23514';
  end if;

  select i.* into v_inst
  from public.institutes i
  where i.id = v_inv.institute_id
  for share;

  if not found or v_inst.status = 'deactivated' then
    raise exception 'INSTITUTE_NOT_FOUND: Institute is no longer available'
      using errcode = 'P0002';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = v_inv.institute_id
    and m.id = v_inv.member_id
  for update;

  if not found or v_member.status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE: Membership is not active'
      using errcode = '23514';
  end if;

  if v_member.auth_id is not null then
    raise exception 'MEMBER_ALREADY_LINKED: Membership is already linked to an authentication account'
      using errcode = '23505';
  end if;

  select a.* into v_auth
  from public.institute_auth a
  where a.email = v_inv.email
  for update;

  if found then
    if v_auth.status = 'disabled' then
      raise exception 'ACCOUNT_DISABLED: Authentication account is disabled'
        using errcode = '42501';
    elsif v_auth.status = 'active' then
      raise exception 'ACCOUNT_EXISTS_LOGIN_REQUIRED: An active account already exists for this email; sign in to accept this invitation'
        using errcode = '23505';
    else
      -- Existing pending account (e.g. unactivated registration): verify email & set password atomically.
      update public.institute_auth
      set password_hash = p_password_hash,
          email_verified_at = coalesce(email_verified_at, v_now),
          status = 'active',
          activation_token_hash = null,
          activation_token_expires_at = null
      where id = v_auth.id
      returning * into v_auth;
    end if;
  else
    insert into public.institute_auth (
      email,
      password_hash,
      email_verified_at,
      status
    ) values (
      v_inv.email,
      p_password_hash,
      v_now,
      'active'
    )
    returning * into v_auth;
  end if;

  if exists (
    select 1
    from public.institute_members m2
    where m2.institute_id = v_inv.institute_id
      and m2.auth_id = v_auth.id
  ) then
    raise exception 'AUTH_ALREADY_MEMBER: This authentication account already holds a membership in this institute'
      using errcode = '23505';
  end if;

  update public.institute_members
  set auth_id = v_auth.id
  where institute_id = v_inv.institute_id
    and id = v_inv.member_id;

  update public.institute_member_invitations
  set status = 'accepted',
      token_hash = null,
      accepted_at = v_now,
      accepted_auth_id = v_auth.id
  where id = v_inv.id;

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
    'institute', to_jsonb(v_inst),
    'member', private.format_institute_member_json(v_inv.institute_id, v_inv.member_id),
    'invitation', private.format_institute_member_invitation_json(v_inv.id)
  );
end;
$$;

create or replace function public.accept_member_invitation_existing_account(
  p_token_hash text,
  p_auth_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.institute_member_invitations%rowtype;
  v_inst public.institutes%rowtype;
  v_member public.institute_members%rowtype;
  v_auth public.institute_auth%rowtype;
  v_now timestamptz := now();
begin
  select inv.* into v_inv
  from public.institute_member_invitations inv
  where inv.token_hash = nullif(btrim(coalesce(p_token_hash, '')), '')
  for update;

  if not found or v_inv.status <> 'pending' then
    raise exception 'INVALID_INVITATION_TOKEN: Invalid or already used invitation link'
      using errcode = 'P0002';
  end if;

  if v_inv.expires_at <= v_now then
    raise exception 'INVITATION_EXPIRED: Invitation link has expired'
      using errcode = '23514';
  end if;

  select a.* into v_auth
  from public.institute_auth a
  where a.id = p_auth_id
  for share;

  if not found or v_auth.status <> 'active' then
    raise exception 'ACCOUNT_DISABLED: Active authentication account is required'
      using errcode = '42501';
  end if;

  if v_auth.email is null or v_auth.email <> v_inv.email then
    raise exception 'INVITATION_EMAIL_MISMATCH: Authenticated account email does not match the invitation email'
      using errcode = '42501';
  end if;

  if v_auth.email_verified_at is null then
    raise exception 'IDENTIFIER_NOT_VERIFIED: Verified email on your authentication account is required'
      using errcode = '42501';
  end if;

  select i.* into v_inst
  from public.institutes i
  where i.id = v_inv.institute_id
  for share;

  if not found or v_inst.status = 'deactivated' then
    raise exception 'INSTITUTE_NOT_FOUND: Institute is no longer available'
      using errcode = 'P0002';
  end if;

  select m.* into v_member
  from public.institute_members m
  where m.institute_id = v_inv.institute_id
    and m.id = v_inv.member_id
  for update;

  if not found or v_member.status <> 'active' then
    raise exception 'MEMBER_NOT_ACTIVE: Membership is not active'
      using errcode = '23514';
  end if;

  if v_member.auth_id is not null then
    raise exception 'MEMBER_ALREADY_LINKED: Membership is already linked to an authentication account'
      using errcode = '23505';
  end if;

  if exists (
    select 1
    from public.institute_members m2
    where m2.institute_id = v_inv.institute_id
      and m2.auth_id = v_auth.id
  ) then
    raise exception 'AUTH_ALREADY_MEMBER: This authentication account already holds a membership in this institute'
      using errcode = '23505';
  end if;

  -- Link without modifying existing password_hash or unrelated institute memberships.
  update public.institute_members
  set auth_id = v_auth.id
  where institute_id = v_inv.institute_id
    and id = v_inv.member_id;

  update public.institute_member_invitations
  set status = 'accepted',
      token_hash = null,
      accepted_at = v_now,
      accepted_auth_id = v_auth.id
  where id = v_inv.id;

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
    'institute', to_jsonb(v_inst),
    'member', private.format_institute_member_json(v_inv.institute_id, v_inv.member_id),
    'invitation', private.format_institute_member_invitation_json(v_inv.id)
  );
end;
$$;

revoke all on function public.inspect_institute_member_invitation(text) from public, anon, authenticated;
revoke all on function public.accept_member_invitation_new_account(text, text) from public, anon, authenticated;
revoke all on function public.accept_member_invitation_existing_account(text, uuid) from public, anon, authenticated;

grant execute on function public.inspect_institute_member_invitation(text) to service_role;
grant execute on function public.accept_member_invitation_new_account(text, text) to service_role;
grant execute on function public.accept_member_invitation_existing_account(text, uuid) to service_role;
