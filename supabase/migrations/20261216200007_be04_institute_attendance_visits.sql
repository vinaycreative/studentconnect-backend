-- BE-04: Institute arrival/departure visits. This data is independent of academic attendance.

insert into public.institute_permissions (key, module, description)
values
  ('institute.attendance.read', 'institute', 'Read institute student arrival and departure records'),
  ('institute.attendance.manage', 'institute', 'Record institute student arrivals and departures'),
  ('institute.attendance.correct', 'institute', 'Correct or void institute attendance visits')
on conflict (key) do update set description = excluded.description;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select i.id, r.id, p.id
from public.institutes i
join public.institute_roles r on r.institute_id = i.id and r.system_key = 'administrator'
join public.institute_permissions p on p.key in (
  'institute.attendance.read', 'institute.attendance.manage', 'institute.attendance.correct'
)
on conflict do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select i.id, r.id, p.id
from public.institutes i
join public.institute_roles r on r.institute_id = i.id and r.system_key = 'receptionist'
join public.institute_permissions p on p.key in ('institute.attendance.read', 'institute.attendance.manage')
on conflict do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select i.id, r.id, p.id
from public.institutes i
join public.institute_roles r on r.institute_id = i.id and r.system_key = 'accountant'
join public.institute_permissions p on p.key = 'institute.attendance.read'
on conflict do nothing;

alter function private.initialize_institute_roles(uuid) rename to initialize_institute_roles_be04_base;

create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_result jsonb; v_role record; v_permission_id uuid;
begin
  v_result := private.initialize_institute_roles_be04_base(p_institute_id);
  for v_role in
    select r.id, r.system_key from public.institute_roles r where r.institute_id = p_institute_id
  loop
    for v_permission_id in
      select p.id from public.institute_permissions p
      where (v_role.system_key = 'administrator' and p.key in (
        'institute.attendance.read', 'institute.attendance.manage', 'institute.attendance.correct'
      )) or (v_role.system_key = 'receptionist' and p.key in (
        'institute.attendance.read', 'institute.attendance.manage'
      )) or (v_role.system_key = 'accountant' and p.key = 'institute.attendance.read')
    loop
      insert into public.institute_role_permissions(institute_id, role_id, permission_id)
      values (p_institute_id, v_role.id, v_permission_id) on conflict do nothing;
    end loop;
  end loop;
  return v_result;
end;
$$;
revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
grant execute on function private.initialize_institute_roles(uuid) to service_role;

create table public.institute_attendance_visits (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  branch_id uuid not null,
  student_id uuid not null,
  attendance_date date not null,
  checked_in_at timestamptz not null default now(),
  checked_out_at timestamptz,
  status text not null default 'open',
  source text not null,
  checked_in_by uuid not null,
  checked_out_by uuid,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_institute_attendance_visits_tenant_id unique (institute_id, id),
  constraint fk_institute_attendance_visits_branch foreign key (institute_id, branch_id)
    references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_institute_attendance_visits_student foreign key (institute_id, student_id)
    references public.students(institute_id, id) on delete restrict,
  constraint fk_institute_attendance_visits_checkin_actor foreign key (institute_id, checked_in_by)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_attendance_visits_checkout_actor foreign key (institute_id, checked_out_by)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_attendance_visits_void_actor foreign key (institute_id, voided_by)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_institute_attendance_visits_status check (status in ('open', 'closed', 'voided')),
  constraint chk_institute_attendance_visits_source check (source in ('card_scan', 'manual')),
  constraint chk_institute_attendance_visits_checkout check (checked_out_at is null or checked_out_at > checked_in_at),
  constraint chk_institute_attendance_visits_lifecycle check (
    (status = 'open' and checked_out_at is null and checked_out_by is null and voided_at is null and voided_by is null and void_reason is null)
    or (status = 'closed' and checked_out_at is not null and checked_out_by is not null and voided_at is null and voided_by is null and void_reason is null)
    or (status = 'voided' and voided_at is not null and voided_by is not null and nullif(btrim(void_reason), '') is not null)
  ),
  constraint excl_institute_attendance_visits_student_time exclude using gist (
    institute_id extensions.gist_uuid_ops with =,
    student_id extensions.gist_uuid_ops with =,
    (tstzrange(checked_in_at, coalesce(checked_out_at, 'infinity'::timestamptz), '[)')) with &&
  ) where (status <> 'voided')
);

create unique index uq_institute_attendance_visits_open_student
  on public.institute_attendance_visits (institute_id, student_id)
  where status = 'open';
create index idx_institute_attendance_visits_branch_date
  on public.institute_attendance_visits (institute_id, branch_id, attendance_date, checked_in_at desc);
create index idx_institute_attendance_visits_student_history
  on public.institute_attendance_visits (institute_id, student_id, checked_in_at desc);
create index idx_institute_attendance_visits_open_branch
  on public.institute_attendance_visits (institute_id, branch_id, checked_in_at)
  where status = 'open';

create table public.institute_attendance_visit_events (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  visit_id uuid not null,
  actor_member_id uuid not null,
  event_type text not null,
  reason text,
  before_state jsonb not null default '{}'::jsonb,
  after_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint uq_institute_attendance_visit_events_tenant_id unique (institute_id, id),
  constraint fk_institute_attendance_visit_events_visit foreign key (institute_id, visit_id)
    references public.institute_attendance_visits(institute_id, id) on delete restrict,
  constraint fk_institute_attendance_visit_events_actor foreign key (institute_id, actor_member_id)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_institute_attendance_visit_events_type check (event_type in ('checked_in', 'checked_out', 'manually_recorded', 'corrected', 'voided')),
  constraint chk_institute_attendance_visit_events_reason check (
    event_type not in ('manually_recorded', 'corrected', 'voided') or nullif(btrim(reason), '') is not null
  ),
  constraint chk_institute_attendance_visit_events_json check (
    jsonb_typeof(before_state) = 'object' and jsonb_typeof(after_state) = 'object'
  )
);
create index idx_institute_attendance_visit_events_visit
  on public.institute_attendance_visit_events (institute_id, visit_id, created_at desc);

alter table public.institute_attendance_visits enable row level security;
alter table public.institute_attendance_visit_events enable row level security;

create policy institute_attendance_visits_select on public.institute_attendance_visits
for select to authenticated using (
  (private.has_institute_permission(institute_id, 'institute.attendance.read')
   or private.has_institute_permission(institute_id, 'institute.attendance.manage')
   or private.has_institute_permission(institute_id, 'institute.attendance.correct'))
  and private.has_branch_access(institute_id, branch_id)
);
create policy institute_attendance_visit_events_select on public.institute_attendance_visit_events
for select to authenticated using (
  exists (
    select 1 from public.institute_attendance_visits v
    where v.institute_id = institute_attendance_visit_events.institute_id
      and v.id = institute_attendance_visit_events.visit_id
      and private.has_branch_access(v.institute_id, v.branch_id)
  )
  and (private.has_institute_permission(institute_id, 'institute.attendance.read')
       or private.has_institute_permission(institute_id, 'institute.attendance.manage')
       or private.has_institute_permission(institute_id, 'institute.attendance.correct'))
);
grant select on public.institute_attendance_visits, public.institute_attendance_visit_events to authenticated;
revoke all on public.institute_attendance_visits, public.institute_attendance_visit_events from public, anon;
revoke insert, update, delete on public.institute_attendance_visits, public.institute_attendance_visit_events from authenticated;
grant select on public.institute_attendance_visits, public.institute_attendance_visit_events to authenticated;

-- Permit attendance managers to reuse the existing BE-03 card resolver without duplicating token lookup.
create or replace function public.resolve_student_id_card(p_institute_id uuid, p_card_token text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  if p_institute_id not in (select private.user_institute_ids())
     or not (private.has_institute_permission(p_institute_id, 'student.profiles.read')
       or private.has_institute_permission(p_institute_id, 'student.profiles.manage')
       or private.has_institute_permission(p_institute_id, 'institute.attendance.manage')) then
    raise exception 'CARD_ACCESS_DENIED' using errcode = '42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  select jsonb_build_object(
    'student_id', s.id,
    'student_code', s.student_code,
    'name', concat_ws(' ', s.first_name, s.last_name),
    'photo_url', s.photo_url
  ) into v_result
  from public.student_id_cards c
  join public.students s on s.institute_id = c.institute_id and s.id = c.student_id
  where c.institute_id = p_institute_id and c.card_token = p_card_token
    and c.status = 'active' and s.status = 'active';
  if v_result is null then raise exception 'CARD_TOKEN_NOT_RESOLVED' using errcode = 'P0002'; end if;
  return v_result;
end;
$$;
revoke all on function public.resolve_student_id_card(uuid, text) from public, anon;
grant execute on function public.resolve_student_id_card(uuid, text) to authenticated;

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
    for update;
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
    and (not p_open_only or v.status = 'open')
    and v.status <> 'voided'
    and v.branch_id in (select private.authorized_branch_ids(p_institute_id));
  select coalesce(jsonb_agg(jsonb_build_object(
      'visit', to_jsonb(q.visit),
      'student', jsonb_build_object(
        'id', q.s.id,
        'student_code', q.s.student_code,
        'name', concat_ws(' ', q.s.first_name, q.s.last_name),
        'photo_url', q.s.photo_url
      ),
      'branch', jsonb_build_object('id', q.b.id, 'code', q.b.code, 'name', q.b.name)
    ) order by q.visit.checked_in_at desc, q.visit.id), '[]'::jsonb) into v_visits
  from (
    select v as visit
    from public.institute_attendance_visits v
    join public.students s on s.institute_id = v.institute_id and s.id = v.student_id
    join public.institute_branches b on b.institute_id = v.institute_id and b.id = v.branch_id
    where v.institute_id = p_institute_id
      and (p_branch_id is null or v.branch_id = p_branch_id)
      and (p_attendance_date is null or v.attendance_date = p_attendance_date)
      and (p_student_id is null or v.student_id = p_student_id)
      and (not p_open_only or v.status = 'open')
      and v.status <> 'voided'
      and v.branch_id in (select private.authorized_branch_ids(p_institute_id))
    order by v.checked_in_at desc, v.id
    limit p_limit offset p_offset
  ) q
  join public.students s on s.institute_id = (q.visit).institute_id and s.id = (q.visit).student_id
  join public.institute_branches b on b.institute_id = (q.visit).institute_id and b.id = (q.visit).branch_id;
  return jsonb_build_object('visits', v_visits, 'total', v_total);
end;
$$;
revoke all on function public.list_institute_attendance_visits(uuid, uuid, date, uuid, boolean, integer, integer) from public, anon;
grant execute on function public.list_institute_attendance_visits(uuid, uuid, date, uuid, boolean, integer, integer) to authenticated;
