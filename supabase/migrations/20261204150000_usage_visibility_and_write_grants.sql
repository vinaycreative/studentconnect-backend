-- Keep entitlement visibility while enforcing the same usage authority as Express.
create or replace function public.get_institute_entitlement_snapshot(p_institute_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_snapshot jsonb;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true then
    raise exception 'INSTITUTE_ACCESS_DENIED' using errcode = '42501';
  end if;

  v_snapshot := private.build_institute_entitlement_snapshot(p_institute_id);
  if not (
    private.has_institute_permission(p_institute_id, 'institute.read')
    or private.has_institute_permission(p_institute_id, 'institute.update')
    or private.has_institute_permission(p_institute_id, 'branches.manage')
    or private.has_institute_permission(p_institute_id, 'members.manage')
    or private.has_institute_permission(p_institute_id, 'employees.manage')
    or private.has_institute_permission(p_institute_id, 'roles.manage')
  ) then
    v_snapshot := jsonb_set(v_snapshot, '{usage}', '{}'::jsonb);
  end if;
  return v_snapshot;
end;
$$;
revoke all on function public.get_institute_entitlement_snapshot(uuid) from public, anon, service_role;
grant execute on function public.get_institute_entitlement_snapshot(uuid) to authenticated;

-- These modules already mutate exclusively through SECURITY DEFINER RPCs.
-- Table-level REVOKE alone does not revoke the older column-level grants.
do $$
declare
  v_table text;
  v_columns text;
begin
  foreach v_table in array array['institute_branches', 'institute_employees', 'institute_professors'] loop
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_columns
    from pg_attribute a
    where a.attrelid = format('public.%I', v_table)::regclass
      and a.attnum > 0 and not a.attisdropped;
    execute format('revoke insert, update, delete on table public.%I from authenticated, anon', v_table);
    execute format('revoke insert (%s), update (%s) on table public.%I from authenticated, anon', v_columns, v_columns, v_table);
  end loop;
end;
$$;

-- Institute profile updates intentionally use an RLS client. Retain that path
-- and apply its Express subscription/status requirements inside the database.
create or replace function private.enforce_institute_profile_eligibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() = 'authenticated' then
    if old.status <> 'active' then
      raise exception 'INSTITUTE_NOT_ACTIVE: Active institute status is required' using errcode = '42501';
    end if;
    perform private.assert_institute_subscription_active(old.id);
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_institute_profile_eligibility() from public, anon, authenticated;
create trigger trg_institutes_profile_eligibility
  before update on public.institutes
  for each row execute function private.enforce_institute_profile_eligibility();
