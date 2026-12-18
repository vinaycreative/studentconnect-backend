-- BE-04 optional checkout policy: a student may start a new local-day visit
-- while a prior visit remains open. Open history is not occupancy evidence.

drop index public.uq_institute_attendance_visits_open_student;
create unique index uq_institute_attendance_visits_open_student_date
  on public.institute_attendance_visits (institute_id, student_id, attendance_date)
  where status = 'open';

alter table public.institute_attendance_visits
  drop constraint excl_institute_attendance_visits_student_time;
alter table public.institute_attendance_visits
  add constraint excl_institute_attendance_visits_student_time
  exclude using gist (
    institute_id extensions.gist_uuid_ops with =,
    student_id extensions.gist_uuid_ops with =,
    (tstzrange(checked_in_at, checked_out_at, '[)')) with &&
  ) where (status = 'closed');

drop index public.idx_institute_attendance_visits_open_branch;
create index idx_institute_attendance_visits_open_branch_date
  on public.institute_attendance_visits (institute_id, attendance_date, branch_id, checked_in_at desc)
  where status = 'open';

create or replace function public.manage_institute_attendance_visit(
  p_institute_id uuid,
  p_action text,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid;
  v_token text;
  v_resolved jsonb;
  v_student_id uuid;
  v_student public.students%rowtype;
  v_branch public.institute_branches%rowtype;
  v_visit public.institute_attendance_visits%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_reason text;
  v_checked_in timestamptz;
  v_checked_out timestamptz;
  v_local_date date;
  v_timezone text;
  v_branch_id uuid;
  v_visit_id uuid;
begin
  if p_action not in ('check_in', 'check_out', 'manual', 'correct') then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  if p_institute_id not in (select private.user_institute_ids()) then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  if p_action = 'correct' then
    if not private.has_institute_permission(p_institute_id, 'institute.attendance.correct') then
      raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
    end if;
  elsif not private.has_institute_permission(p_institute_id, 'institute.attendance.manage') then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.institutes i where i.id = p_institute_id and i.status = 'active') then
    raise exception 'INSTITUTE_NOT_ACTIVE' using errcode = '42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
  v_member := private.current_institute_member_id(p_institute_id);
  if v_member is null then raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501'; end if;
  select i.timezone into v_timezone from public.institutes i where i.id = p_institute_id;

  if p_action in ('check_in', 'check_out') then
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
      where k <> all(array['branch_id', 'card_token'])) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    begin
      v_branch_id := (p_payload->>'branch_id')::uuid;
      v_token := p_payload->>'card_token';
    exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
    if v_branch_id is null or nullif(btrim(v_token), '') is null then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if not private.has_branch_access(p_institute_id, v_branch_id) then
      raise exception 'ATTENDANCE_BRANCH_ACCESS_DENIED' using errcode = '42501';
    end if;
    select * into v_branch from public.institute_branches b
    where b.institute_id = p_institute_id and b.id = v_branch_id for share;
    if not found then raise exception 'ATTENDANCE_BRANCH_NOT_FOUND' using errcode = 'P0002'; end if;
    if p_action = 'check_in' and v_branch.status <> 'active' then
      raise exception 'ATTENDANCE_BRANCH_INACTIVE' using errcode = '23514';
    end if;
    v_resolved := public.resolve_student_id_card(p_institute_id, v_token);
    begin v_student_id := (v_resolved->>'student_id')::uuid;
    exception when others then raise exception 'CARD_TOKEN_NOT_RESOLVED' using errcode = 'P0002'; end;
    select * into v_student from public.students s
    where s.institute_id = p_institute_id and s.id = v_student_id for update;
    if not found or v_student.status <> 'active' then raise exception 'ATTENDANCE_STUDENT_INELIGIBLE' using errcode = '23514'; end if;

    if p_action = 'check_in' then
      if not exists (select 1 from public.student_enrollments e
        where e.institute_id = p_institute_id and e.student_id = v_student_id and e.status = 'active') then
        raise exception 'ATTENDANCE_STUDENT_INELIGIBLE' using errcode = '23514';
      end if;
      v_checked_in := clock_timestamp();
      v_local_date := (v_checked_in at time zone v_timezone)::date;
      begin
        insert into public.institute_attendance_visits(
          institute_id, branch_id, student_id, attendance_date, checked_in_at, status, source, checked_in_by
        ) values (
          p_institute_id, v_branch_id, v_student_id, v_local_date, v_checked_in, 'open', 'card_scan', v_member
        ) returning * into v_visit;
      exception when unique_violation or exclusion_violation then
        raise exception 'ATTENDANCE_VISIT_ALREADY_OPEN' using errcode = '23505';
      end;
      insert into public.institute_attendance_visit_events(
        institute_id, visit_id, actor_member_id, event_type, after_state
      ) values (p_institute_id, v_visit.id, v_member, 'checked_in', to_jsonb(v_visit));
      return to_jsonb(v_visit);
    end if;

    select * into v_visit from public.institute_attendance_visits v
    where v.institute_id = p_institute_id and v.student_id = v_student_id and v.status = 'open'
    order by v.attendance_date desc, v.checked_in_at desc, v.id
    limit 1 for update;
    if not found then raise exception 'ATTENDANCE_OPEN_VISIT_NOT_FOUND' using errcode = 'P0002'; end if;
    if v_visit.branch_id <> v_branch_id then raise exception 'ATTENDANCE_VISIT_BRANCH_MISMATCH' using errcode = '23514'; end if;
    v_before := to_jsonb(v_visit);
    v_checked_out := clock_timestamp();
    if v_checked_out <= v_visit.checked_in_at then raise exception 'ATTENDANCE_INVALID_TIME_RANGE' using errcode = '22023'; end if;
    update public.institute_attendance_visits v set
      status = 'closed', checked_out_at = v_checked_out, checked_out_by = v_member, updated_at = now()
    where v.institute_id = p_institute_id and v.id = v_visit.id returning * into v_visit;
    insert into public.institute_attendance_visit_events(
      institute_id, visit_id, actor_member_id, event_type, before_state, after_state
    ) values (p_institute_id, v_visit.id, v_member, 'checked_out', v_before, to_jsonb(v_visit));
    return to_jsonb(v_visit);
  end if;

  if p_action = 'manual' then
    if exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
      where k <> all(array['branch_id', 'student_id', 'checked_in_at', 'checked_out_at', 'reason'])) then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    begin
      v_branch_id := (p_payload->>'branch_id')::uuid;
      v_student_id := (p_payload->>'student_id')::uuid;
      v_checked_in := coalesce((p_payload->>'checked_in_at')::timestamptz, clock_timestamp());
      v_checked_out := nullif(p_payload->>'checked_out_at', '')::timestamptz;
    exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
    v_reason := nullif(btrim(p_payload->>'reason'), '');
    if v_branch_id is null or v_student_id is null or v_reason is null or char_length(v_reason) > 1000 then
      raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
    end if;
    if v_checked_in > clock_timestamp() or (v_checked_out is not null and v_checked_out > clock_timestamp())
      or (v_checked_out is not null and v_checked_out <= v_checked_in) then
      raise exception 'ATTENDANCE_INVALID_TIME_RANGE' using errcode = '22023';
    end if;
    if not private.has_branch_access(p_institute_id, v_branch_id) then
      raise exception 'ATTENDANCE_BRANCH_ACCESS_DENIED' using errcode = '42501';
    end if;
    select * into v_branch from public.institute_branches b
    where b.institute_id = p_institute_id and b.id = v_branch_id and b.status = 'active' for share;
    if not found then raise exception 'ATTENDANCE_BRANCH_INACTIVE' using errcode = '23514'; end if;
    select * into v_student from public.students s
    where s.institute_id = p_institute_id and s.id = v_student_id for update;
    if not found or v_student.status <> 'active' then raise exception 'ATTENDANCE_STUDENT_INELIGIBLE' using errcode = '23514'; end if;
    if not exists (select 1 from public.student_enrollments e
      where e.institute_id = p_institute_id and e.student_id = v_student_id and e.status = 'active') then
      raise exception 'ATTENDANCE_STUDENT_INELIGIBLE' using errcode = '23514';
    end if;
    v_local_date := (v_checked_in at time zone v_timezone)::date;
    begin
      insert into public.institute_attendance_visits(
        institute_id, branch_id, student_id, attendance_date, checked_in_at, checked_out_at,
        status, source, checked_in_by, checked_out_by
      ) values (
        p_institute_id, v_branch_id, v_student_id, v_local_date, v_checked_in, v_checked_out,
        case when v_checked_out is null then 'open' else 'closed' end, 'manual', v_member,
        case when v_checked_out is null then null else v_member end
      ) returning * into v_visit;
    exception when unique_violation or exclusion_violation then
      raise exception 'ATTENDANCE_VISIT_OVERLAP' using errcode = '23505';
    end;
    insert into public.institute_attendance_visit_events(
      institute_id, visit_id, actor_member_id, event_type, reason, after_state
    ) values (p_institute_id, v_visit.id, v_member, 'manually_recorded', v_reason, to_jsonb(v_visit));
    return to_jsonb(v_visit);
  end if;

  -- Historical corrections retain immutable before/after snapshots in the visit-specific event ledger.
  begin
    v_visit_id := (p_payload->>'visit_id')::uuid;
  exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
  v_reason := nullif(btrim(p_payload->>'reason'), '');
  if v_visit_id is null or v_reason is null or char_length(v_reason) > 1000
     or exists (select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) k
       where k <> all(array['visit_id', 'checked_in_at', 'checked_out_at', 'void', 'reason'])) then
    raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023';
  end if;
  select * into v_visit from public.institute_attendance_visits v
  where v.institute_id = p_institute_id and v.id = v_visit_id for update;
  if not found then raise exception 'ATTENDANCE_VISIT_NOT_FOUND' using errcode = 'P0002'; end if;
  if not private.has_branch_access(p_institute_id, v_visit.branch_id) then
    raise exception 'ATTENDANCE_BRANCH_ACCESS_DENIED' using errcode = '42501';
  end if;
  select * into v_student from public.students s
  where s.institute_id = p_institute_id and s.id = v_visit.student_id for update;
  v_before := to_jsonb(v_visit);
  if coalesce((p_payload->>'void')::boolean, false) then
    if v_visit.status = 'voided' then raise exception 'ATTENDANCE_VISIT_VOIDED' using errcode = '23514'; end if;
    update public.institute_attendance_visits v set
      status = 'voided', voided_at = now(), voided_by = v_member, void_reason = v_reason, updated_at = now()
    where v.institute_id = p_institute_id and v.id = v_visit.id returning * into v_visit;
    insert into public.institute_attendance_visit_events(
      institute_id, visit_id, actor_member_id, event_type, reason, before_state, after_state
    ) values (p_institute_id, v_visit.id, v_member, 'voided', v_reason, v_before, to_jsonb(v_visit));
    return to_jsonb(v_visit);
  end if;
  if v_visit.status = 'voided' then raise exception 'ATTENDANCE_VISIT_VOIDED' using errcode = '23514'; end if;
  begin
    if p_payload ? 'checked_in_at' then v_checked_in := (p_payload->>'checked_in_at')::timestamptz; else v_checked_in := v_visit.checked_in_at; end if;
    if p_payload ? 'checked_out_at' then v_checked_out := nullif(p_payload->>'checked_out_at', '')::timestamptz; else v_checked_out := v_visit.checked_out_at; end if;
  exception when others then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end;
  if v_checked_in is null or v_checked_in > clock_timestamp()
     or (v_checked_out is not null and (v_checked_out > clock_timestamp() or v_checked_out <= v_checked_in)) then
    raise exception 'ATTENDANCE_INVALID_TIME_RANGE' using errcode = '22023';
  end if;
  if (v_visit.status = 'closed' and v_checked_out is null) or (v_visit.status = 'open' and v_checked_out is not null) then
    raise exception 'ATTENDANCE_REOPEN_NOT_ALLOWED' using errcode = '23514';
  end if;
  v_local_date := (v_checked_in at time zone v_timezone)::date;
  update public.institute_attendance_visits v set
    checked_in_at = v_checked_in,
    checked_out_at = v_checked_out,
    attendance_date = v_local_date,
    updated_at = now()
  where v.institute_id = p_institute_id and v.id = v_visit.id returning * into v_visit;
  insert into public.institute_attendance_visit_events(
    institute_id, visit_id, actor_member_id, event_type, reason, before_state, after_state
  ) values (p_institute_id, v_visit.id, v_member, 'corrected', v_reason, v_before, to_jsonb(v_visit));
  return to_jsonb(v_visit);
end;
$$;

revoke all on function public.manage_institute_attendance_visit(uuid, text, jsonb) from public, anon;
grant execute on function public.manage_institute_attendance_visit(uuid, text, jsonb) to authenticated;

create or replace function public.list_institute_attendance_visits(
  p_institute_id uuid,
  p_branch_id uuid default null,
  p_attendance_date date default null,
  p_student_id uuid default null,
  p_open_only boolean default false,
  p_limit integer default 50,
  p_offset integer default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_total bigint; v_visits jsonb;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not (private.has_institute_permission(p_institute_id, 'institute.attendance.read')
       or private.has_institute_permission(p_institute_id, 'institute.attendance.manage')
       or private.has_institute_permission(p_institute_id, 'institute.attendance.correct')) then
    raise exception 'ATTENDANCE_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
  if p_limit < 1 or p_limit > 100 or p_offset < 0 then raise exception 'ATTENDANCE_INVALID_PAYLOAD' using errcode = '22023'; end if;
  if p_branch_id is not null and not private.has_branch_access(p_institute_id, p_branch_id) then
    raise exception 'ATTENDANCE_BRANCH_ACCESS_DENIED' using errcode = '42501';
  end if;

  select count(*) into v_total
  from public.institute_attendance_visits v
  where v.institute_id = p_institute_id
    and (p_branch_id is null or v.branch_id = p_branch_id)
    and (p_attendance_date is null or v.attendance_date = p_attendance_date)
    and (p_student_id is null or v.student_id = p_student_id)
    and (not p_open_only or (
      v.status = 'open'
      and v.attendance_date = (now() at time zone (
        select i.timezone from public.institutes i where i.id = p_institute_id
      ))::date
    ))
    and v.status <> 'voided'
    and v.branch_id in (select private.authorized_branch_ids(p_institute_id));

  select coalesce(jsonb_agg(jsonb_build_object(
      'visit', q.visit,
      'student', jsonb_build_object(
        'id', q.student_id,
        'student_code', q.student_code,
        'name', concat_ws(' ', q.first_name, q.last_name),
        'photo_url', q.photo_url
      ),
      'branch', jsonb_build_object('id', q.branch_id, 'code', q.branch_code, 'name', q.branch_name)
    ) order by q.checked_in_at desc, q.visit_id), '[]'::jsonb) into v_visits
  from (
    select to_jsonb(v) as visit, v.id as visit_id, v.checked_in_at,
      v.branch_id, s.id as student_id, s.student_code, s.first_name, s.last_name, s.photo_url,
      b.code as branch_code, b.name as branch_name
    from public.institute_attendance_visits v
    join public.students s on s.institute_id = v.institute_id and s.id = v.student_id
    join public.institute_branches b on b.institute_id = v.institute_id and b.id = v.branch_id
    where v.institute_id = p_institute_id
      and (p_branch_id is null or v.branch_id = p_branch_id)
      and (p_attendance_date is null or v.attendance_date = p_attendance_date)
      and (p_student_id is null or v.student_id = p_student_id)
      and (not p_open_only or (
      v.status = 'open'
      and v.attendance_date = (now() at time zone (
        select i.timezone from public.institutes i where i.id = p_institute_id
      ))::date
    ))
      and v.status <> 'voided'
      and v.branch_id in (select private.authorized_branch_ids(p_institute_id))
    order by v.checked_in_at desc, v.id
    limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('visits', v_visits, 'total', v_total);
end;
$$;
