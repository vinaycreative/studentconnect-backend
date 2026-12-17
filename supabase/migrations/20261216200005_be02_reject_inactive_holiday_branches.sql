-- BE-02: require an active branch when creating or reassigning a branch holiday.
-- This replaces the RPC from 20261216200004; existing holiday rows remain editable
-- without reassignment and holiday changes still do not reconcile generated lectures.

create or replace function public.manage_academic_holiday(
  p_institute_id uuid,
  p_action text,
  p_holiday_id uuid default null,
  p_payload jsonb default '{}'::jsonb
) returns public.academic_holidays
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.academic_holidays;
  v_branch_id uuid;
  v_branch_status text;
  v_name text;
  v_description text;
  v_start date;
  v_end date;
  v_member uuid;
  v_allowed text[];
begin
  if p_action not in ('create', 'update', 'delete') then
    raise exception 'INVALID_ACTION' using errcode = '22023';
  end if;
  if p_institute_id not in (select private.user_institute_ids())
     or not private.has_institute_permission(p_institute_id, 'academic.timetables.manage') then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.institutes i where i.id = p_institute_id and i.status = 'active') then
    raise exception 'INSTITUTE_NOT_ACTIVE' using errcode = '42501';
  end if;

  if p_action = 'create' then
    v_allowed := array['branch_id', 'name', 'description', 'start_date', 'end_date'];
  elsif p_action = 'update' then
    v_allowed := array['branch_id', 'name', 'description', 'start_date', 'end_date'];
  else
    v_allowed := array[]::text[];
  end if;
  if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k where k <> all(v_allowed)) then
    raise exception 'INVALID_HOLIDAY_FIELDS' using errcode = '22023';
  end if;

  if p_action <> 'create' then
    select * into v_row from public.academic_holidays h
    where h.institute_id = p_institute_id and h.id = p_holiday_id for update;
    if not found then raise exception 'HOLIDAY_NOT_FOUND' using errcode = 'P0002'; end if;
    if v_row.branch_id is null then
      if not private.actor_has_all_branch_access(p_institute_id) then
        raise exception 'BRANCH_ACCESS_DENIED' using errcode = '42501';
      end if;
    elsif not private.has_branch_access(p_institute_id, v_row.branch_id) then
      raise exception 'BRANCH_ACCESS_DENIED' using errcode = '42501';
    end if;
    if p_action = 'delete' then
      perform private.assert_institute_subscription_active(p_institute_id);
      perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
      delete from public.academic_holidays where institute_id = p_institute_id and id = p_holiday_id returning * into v_row;
      return v_row;
    end if;
  end if;

  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');

  if p_action = 'create' then
    v_branch_id := nullif(p_payload->>'branch_id', '')::uuid;
    v_name := p_payload->>'name';
    v_description := p_payload->>'description';
    v_start := (p_payload->>'start_date')::date;
    v_end := (p_payload->>'end_date')::date;
  else
    v_branch_id := case when p_payload ? 'branch_id' then nullif(p_payload->>'branch_id', '')::uuid else v_row.branch_id end;
    v_name := case when p_payload ? 'name' then p_payload->>'name' else v_row.name end;
    v_description := case when p_payload ? 'description' then p_payload->>'description' else v_row.description end;
    v_start := coalesce(nullif(p_payload->>'start_date', '')::date, v_row.start_date);
    v_end := coalesce(nullif(p_payload->>'end_date', '')::date, v_row.end_date);
  end if;

  if v_branch_id is null then
    if not private.actor_has_all_branch_access(p_institute_id) then
      raise exception 'BRANCH_ACCESS_DENIED' using errcode = '42501';
    end if;
  else
    if not exists (select 1 from public.institute_branches b where b.institute_id = p_institute_id and b.id = v_branch_id) then
      raise exception 'BRANCH_NOT_FOUND' using errcode = 'P0002';
    end if;
    if not private.has_branch_access(p_institute_id, v_branch_id) then
      raise exception 'BRANCH_ACCESS_DENIED' using errcode = '42501';
    end if;
    if p_action = 'create' or v_branch_id is distinct from v_row.branch_id then
      select b.status into v_branch_status from public.institute_branches b
      where b.institute_id = p_institute_id and b.id = v_branch_id for update;
      if v_branch_status <> 'active' then
        raise exception 'BRANCH_NOT_ACTIVE' using errcode = '23514';
      end if;
    end if;
  end if;
  if v_name is null or btrim(v_name) = '' or char_length(v_name) > 160 or v_start is null or v_end < v_start then
    raise exception 'INVALID_HOLIDAY' using errcode = '23514';
  end if;

  if p_action = 'create' then
    v_member := private.current_institute_member_id(p_institute_id);
    insert into public.academic_holidays(institute_id, branch_id, name, description, start_date, end_date, created_by)
    values (p_institute_id, v_branch_id, btrim(v_name), v_description, v_start, v_end, v_member)
    returning * into v_row;
  else
    update public.academic_holidays set branch_id = v_branch_id, name = btrim(v_name),
      description = v_description, start_date = v_start, end_date = v_end, updated_at = now()
    where institute_id = p_institute_id and id = p_holiday_id returning * into v_row;
  end if;
  return v_row;
end;
$$;

revoke all on function public.manage_academic_holiday(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.manage_academic_holiday(uuid, text, uuid, jsonb) to authenticated;
