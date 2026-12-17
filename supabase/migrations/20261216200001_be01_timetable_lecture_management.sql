-- BE-01: institute-scoped timetable and lecture management.
-- New migration versions advance numerically from the existing history.

insert into public.institute_permissions (key, module, description)
values
  ('academic.timetables.read', 'academic', 'Read academic timetables'),
  ('academic.timetables.manage', 'academic', 'Manage academic timetables'),
  ('academic.lectures.read', 'academic', 'Read academic lectures'),
  ('academic.lectures.manage', 'academic', 'Manage academic lectures')
on conflict (key) do update set description = excluded.description;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select i.id, r.id, p.id
from public.institutes i
join public.institute_roles r on r.institute_id = i.id and r.system_key = 'administrator'
join public.institute_permissions p on p.key in (
  'academic.timetables.read', 'academic.timetables.manage',
  'academic.lectures.read', 'academic.lectures.manage'
)
on conflict do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select i.id, r.id, p.id
from public.institutes i
join public.institute_roles r on r.institute_id = i.id
  and r.system_key in ('receptionist', 'accountant', 'counselor', 'professor')
join public.institute_permissions p on p.key in (
  'academic.timetables.read', 'academic.lectures.read'
)
on conflict do nothing;

alter function private.initialize_institute_roles(uuid) rename to initialize_institute_roles_base;

create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_role record; v_permission_id uuid; v_roles jsonb;
begin
  -- Preserve the existing initializer's behavior by delegating permission additions
  -- through the already-created roles after the base function finishes.
  v_roles := private.initialize_institute_roles_base(p_institute_id);
  for v_role in
    select r.id, r.system_key from public.institute_roles r where r.institute_id = p_institute_id
  loop
    for v_permission_id in
      select p.id from public.institute_permissions p
      where (v_role.system_key = 'administrator' and p.key in (
        'academic.timetables.read', 'academic.lectures.read',
        'academic.timetables.manage', 'academic.lectures.manage'
      )) or (v_role.system_key in ('receptionist','accountant','counselor','professor') and p.key in (
        'academic.timetables.read', 'academic.lectures.read'
      ))
    loop
      insert into public.institute_role_permissions(institute_id, role_id, permission_id)
      values (p_institute_id, v_role.id, v_permission_id) on conflict do nothing;
    end loop;
  end loop;
  return v_roles;
end;
$$;
revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
grant execute on function private.initialize_institute_roles(uuid) to service_role;

create table public.academic_timetables (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  batch_id uuid not null,
  professor_id uuid not null,
  subject_id uuid,
  classroom_id uuid,
  day_of_week smallint not null,
  start_time time not null,
  end_time time not null,
  effective_from date not null,
  effective_until date,
  status text not null default 'active',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_academic_timetables_institute_id_id unique (institute_id, id),
  constraint uq_academic_timetables_id_batch unique(institute_id, id, batch_id),
  constraint fk_academic_timetables_batch foreign key (institute_id, batch_id)
    references public.academic_batches(institute_id, id) on delete restrict,
  constraint fk_academic_timetables_professor foreign key (institute_id, professor_id)
    references public.institute_professors(institute_id, id) on delete restrict,
  constraint fk_academic_timetables_subject foreign key (institute_id, subject_id)
    references public.academic_subjects(institute_id, id) on delete restrict,
  constraint fk_academic_timetables_classroom foreign key (institute_id, classroom_id)
    references public.institute_classrooms(institute_id, id) on delete restrict,
  constraint fk_academic_timetables_created_by foreign key (institute_id, created_by)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_academic_timetables_day check (day_of_week between 1 and 7),
  constraint chk_academic_timetables_time check (end_time > start_time),
  constraint chk_academic_timetables_dates check (effective_until is null or effective_until >= effective_from),
  constraint chk_academic_timetables_status check (status in ('active', 'inactive', 'archived'))
);

create table public.academic_holidays (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  branch_id uuid,
  name text not null,
  description text,
  start_date date not null,
  end_date date not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_academic_holidays_institute_id_id unique (institute_id, id),
  constraint fk_academic_holidays_branch foreign key (institute_id, branch_id)
    references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_academic_holidays_created_by foreign key (institute_id, created_by)
    references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_academic_holidays_name check (btrim(name) <> ''),
  constraint chk_academic_holidays_dates check (end_date >= start_date)
);

create table public.academic_lectures (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  timetable_id uuid,
  batch_id uuid not null,
  professor_id uuid not null,
  subject_id uuid,
  classroom_id uuid,
  title text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  original_starts_at timestamptz,
  topic text,
  notes text,
  status text not null default 'scheduled',
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_academic_lectures_institute_id_id unique (institute_id, id),
  constraint fk_academic_lectures_timetable foreign key (institute_id, timetable_id)
    references public.academic_timetables(institute_id, id) on delete restrict,
  constraint fk_academic_lectures_batch foreign key (institute_id, batch_id)
    references public.academic_batches(institute_id, id) on delete restrict,
  constraint fk_academic_lectures_professor foreign key (institute_id, professor_id)
    references public.institute_professors(institute_id, id) on delete restrict,
  constraint fk_academic_lectures_subject foreign key (institute_id, subject_id)
    references public.academic_subjects(institute_id, id) on delete restrict,
  constraint fk_academic_lectures_classroom foreign key (institute_id, classroom_id)
    references public.institute_classrooms(institute_id, id) on delete restrict,
  constraint chk_academic_lectures_time check (ends_at > starts_at),
  constraint chk_academic_lectures_status check (status in ('scheduled', 'in_progress', 'completed', 'cancelled')),
  constraint chk_academic_lectures_generated check (
    (timetable_id is null and original_starts_at is null)
    or (timetable_id is not null and original_starts_at is not null)
  ),
  constraint chk_academic_lectures_cancel_reason check (status <> 'cancelled' or nullif(btrim(cancellation_reason), '') is not null),
  constraint fk_academic_lectures_timetable_batch foreign key (institute_id, timetable_id, batch_id)
    references public.academic_timetables(institute_id, id, batch_id) on delete restrict,
  constraint uq_academic_lectures_occurrence unique (institute_id, timetable_id, original_starts_at)
);

create index idx_academic_timetables_batch_status on public.academic_timetables(institute_id, batch_id, status);
create index idx_academic_timetables_professor_day on public.academic_timetables(institute_id, professor_id, day_of_week);
create index idx_academic_timetables_classroom_day on public.academic_timetables(institute_id, classroom_id, day_of_week);
create index idx_academic_timetables_status_effective on public.academic_timetables(institute_id, status, effective_from);
create index idx_academic_holidays_period on public.academic_holidays(institute_id, start_date, end_date);
create index idx_academic_holidays_branch_period on public.academic_holidays(institute_id, branch_id, start_date, end_date);
create index idx_academic_lectures_batch_start on public.academic_lectures(institute_id, batch_id, starts_at);
create index idx_academic_lectures_professor_start on public.academic_lectures(institute_id, professor_id, starts_at);
create index idx_academic_lectures_classroom_start on public.academic_lectures(institute_id, classroom_id, starts_at);
create index idx_academic_lectures_status_start on public.academic_lectures(institute_id, status, starts_at);
create index idx_academic_lectures_timetable on public.academic_lectures(institute_id, timetable_id);

alter table public.academic_timetables enable row level security;
alter table public.academic_holidays enable row level security;
alter table public.academic_lectures enable row level security;

create policy academic_timetables_read on public.academic_timetables for select to authenticated using (
  (private.has_institute_permission(institute_id, 'academic.timetables.read')
   or private.has_institute_permission(institute_id, 'academic.timetables.manage'))
  and exists (select 1 from public.academic_batches b where b.institute_id = institute_id and b.id = batch_id and private.has_branch_access(institute_id, b.branch_id))
);
create policy academic_timetables_manage on public.academic_timetables for all to authenticated
using (private.has_institute_permission(institute_id, 'academic.timetables.manage') and exists (
  select 1 from public.academic_batches b where b.institute_id = institute_id and b.id = batch_id and private.has_branch_access(institute_id, b.branch_id)
)) with check (private.has_institute_permission(institute_id, 'academic.timetables.manage') and exists (
  select 1 from public.academic_batches b where b.institute_id = institute_id and b.id = batch_id and private.has_branch_access(institute_id, b.branch_id)
));

create policy academic_lectures_read on public.academic_lectures for select to authenticated using (
  (private.has_institute_permission(institute_id, 'academic.lectures.read') or private.has_institute_permission(institute_id, 'academic.lectures.manage'))
  and exists (select 1 from public.academic_batches b where b.institute_id = institute_id and b.id = batch_id and private.has_branch_access(institute_id, b.branch_id))
);
create policy academic_lectures_manage on public.academic_lectures for all to authenticated
using (private.has_institute_permission(institute_id, 'academic.lectures.manage') and exists (
  select 1 from public.academic_batches b where b.institute_id = institute_id and b.id = batch_id and private.has_branch_access(institute_id, b.branch_id)
)) with check (private.has_institute_permission(institute_id, 'academic.lectures.manage'));

create policy academic_holidays_read on public.academic_holidays for select to authenticated using (
  (private.has_institute_permission(institute_id, 'academic.timetables.read') or private.has_institute_permission(institute_id, 'academic.timetables.manage'))
  and (branch_id is null or private.has_branch_access(institute_id, branch_id))
);

grant select on public.academic_timetables, public.academic_lectures, public.academic_holidays to authenticated;
revoke insert, update, delete on public.academic_timetables, public.academic_lectures, public.academic_holidays from authenticated, anon;

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'initialize_institute_roles_base' and pronamespace = 'private'::regnamespace) then
    raise exception 'Expected private.initialize_institute_roles_base before BE-01 permission extension';
  end if;
end $$;

create or replace function private.assert_academic_scheduling_access(p_institute_id uuid, p_batch_id uuid, p_permission text, p_write boolean default false)
returns public.academic_batches
language plpgsql security definer set search_path = '' as $$
declare v_batch public.academic_batches;
begin
  if (p_institute_id in (select private.user_institute_ids())) is not true
     or not private.has_institute_permission(p_institute_id, p_permission) then
    raise exception 'PERMISSION_DENIED: % permission is required', p_permission using errcode = '42501';
  end if;
  select * into v_batch from public.academic_batches b where b.institute_id=p_institute_id and b.id=p_batch_id;
  if not found then raise exception 'BATCH_NOT_FOUND' using errcode='P0002'; end if;
  if v_batch.status not in ('upcoming','active') then raise exception 'BATCH_NOT_ASSIGNABLE' using errcode='23514'; end if;
  if not private.has_branch_access(p_institute_id, v_batch.branch_id) then
    raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501';
  end if;
  if not exists (select 1 from public.institute_branches br where br.institute_id=p_institute_id and br.id=v_batch.branch_id and br.status='active') then
    raise exception 'BATCH_BRANCH_NOT_ACTIVE' using errcode='23514';
  end if;
  if p_write then
    perform private.assert_institute_subscription_active(p_institute_id);
    perform private.assert_institute_feature_enabled(p_institute_id, 'academic.enabled');
    perform private.assert_actor_branch_scope(p_institute_id, v_batch.branch_id);
  end if;
  return v_batch;
end $$;

create or replace function private.assert_academic_schedule_conflict(
  p_institute_id uuid, p_batch_id uuid, p_professor_id uuid, p_classroom_id uuid,
  p_starts_at timestamptz, p_ends_at timestamptz, p_ignore_lecture_id uuid default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.academic_lectures l
    where l.institute_id=p_institute_id and l.id is distinct from p_ignore_lecture_id
      and l.status <> 'cancelled' and l.starts_at < p_ends_at and l.ends_at > p_starts_at
      and (l.batch_id=p_batch_id or l.professor_id=p_professor_id or (p_classroom_id is not null and l.classroom_id=p_classroom_id))
  ) then raise exception 'SCHEDULE_CONFLICT: Batch, professor, or classroom is already scheduled' using errcode='23P01'; end if;
end $$;

create or replace function public.manage_academic_timetable(
  p_institute_id uuid, p_action text, p_timetable_id uuid default null, p_payload jsonb default '{}'::jsonb
) returns public.academic_timetables language plpgsql security definer set search_path = '' as $$
declare
  v_row public.academic_timetables; v_batch public.academic_batches; v_member uuid;
  v_professor uuid; v_subject uuid; v_classroom uuid; v_day smallint; v_start time; v_end time;
  v_from date; v_until date; v_tz text;
  v_occ record;
begin
  if p_action not in ('create','update','deactivate','reactivate','archive') then raise exception 'INVALID_ACTION'; end if;
  if p_action='create' then
    v_batch := private.assert_academic_scheduling_access(p_institute_id, (p_payload->>'batch_id')::uuid, 'academic.timetables.manage', true);
    v_professor := (p_payload->>'professor_id')::uuid;
    v_subject := nullif(p_payload->>'subject_id','')::uuid;
    v_classroom := nullif(p_payload->>'classroom_id','')::uuid;
    v_day := (p_payload->>'day_of_week')::smallint;
    v_start := (p_payload->>'start_time')::time; v_end := (p_payload->>'end_time')::time;
    v_from := (p_payload->>'effective_from')::date; v_until := nullif(p_payload->>'effective_until','')::date;
    perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
  else
    select * into v_row from public.academic_timetables where institute_id=p_institute_id and id=p_timetable_id for update;
    if not found then raise exception 'TIMETABLE_NOT_FOUND' using errcode='P0002'; end if;
    v_batch := private.assert_academic_scheduling_access(p_institute_id, v_row.batch_id, 'academic.timetables.manage', true);
    if v_row.status='archived' then raise exception 'TIMETABLE_ARCHIVED' using errcode='23514'; end if;
    if p_action in ('deactivate','reactivate','archive') then
      if p_action='deactivate' then
        if v_row.status <> 'active' then raise exception 'TIMETABLE_NOT_ACTIVE' using errcode='23514'; end if;
        update public.academic_timetables set status='inactive', updated_at=now() where institute_id=p_institute_id and id=p_timetable_id returning * into v_row;
      elsif p_action='reactivate' then
        if v_row.status <> 'inactive' then raise exception 'TIMETABLE_NOT_INACTIVE' using errcode='23514'; end if;
        update public.academic_timetables set status='active', updated_at=now() where institute_id=p_institute_id and id=p_timetable_id returning * into v_row;
      else
        update public.academic_timetables set status='archived', updated_at=now() where institute_id=p_institute_id and id=p_timetable_id returning * into v_row;
      end if;
      return v_row;
    end if;
    if v_row.status <> 'active' then raise exception 'TIMETABLE_NOT_ACTIVE' using errcode='23514'; end if;
    v_batch := private.assert_academic_scheduling_access(p_institute_id, v_row.batch_id, 'academic.timetables.manage', true);
    v_professor := coalesce(nullif(p_payload->>'professor_id','')::uuid, v_row.professor_id);
    v_subject := case when p_payload ? 'subject_id' then nullif(p_payload->>'subject_id','')::uuid else v_row.subject_id end;
    v_classroom := case when p_payload ? 'classroom_id' then nullif(p_payload->>'classroom_id','')::uuid else v_row.classroom_id end;
    v_day := coalesce(nullif(p_payload->>'day_of_week','')::smallint, v_row.day_of_week);
    v_start := coalesce(nullif(p_payload->>'start_time','')::time, v_row.start_time);
    v_end := coalesce(nullif(p_payload->>'end_time','')::time, v_row.end_time);
    v_from := coalesce(nullif(p_payload->>'effective_from','')::date, v_row.effective_from);
    v_until := case when p_payload ? 'effective_until' then nullif(p_payload->>'effective_until','')::date else v_row.effective_until end;
    perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
  end if;
  if v_day not between 1 and 7 or v_end <= v_start or (v_until is not null and v_until < v_from) then raise exception 'INVALID_TIMETABLE'; end if;
  if not exists (select 1 from public.institute_professors p join public.institute_members m on m.institute_id=p.institute_id and m.id=p.member_id where p.institute_id=p_institute_id and p.id=v_professor and p.status='active' and m.status='active') then raise exception 'PROFESSOR_NOT_ACTIVE' using errcode='23514'; end if;
  if v_subject is not null and not exists (select 1 from public.academic_course_subjects cs where cs.institute_id=p_institute_id and cs.course_id=v_batch.course_id and cs.subject_id=v_subject) then raise exception 'SUBJECT_NOT_IN_BATCH_COURSE' using errcode='23514'; end if;
  if v_classroom is not null and not exists (select 1 from public.institute_classrooms c where c.institute_id=p_institute_id and c.id=v_classroom and c.branch_id=v_batch.branch_id and c.status='active') then raise exception 'CLASSROOM_NOT_AVAILABLE' using errcode='23514'; end if;
  if not exists (select 1 from public.academic_professor_batch_assignments a where a.institute_id=p_institute_id and a.batch_id=v_batch.id and a.professor_id=v_professor and a.status='active' and a.start_date <= v_from and (a.end_date is null or a.end_date >= v_from) and (a.subject_id is null or a.subject_id=v_subject)) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='23514'; end if;
  select timezone into v_tz from public.institutes where id=p_institute_id;
  if exists (
    select 1 from public.academic_timetables t where t.institute_id=p_institute_id and t.id is distinct from p_timetable_id and t.status='active'
      and t.day_of_week=v_day and t.start_time < v_end and t.end_time > v_start
      and daterange(t.effective_from,t.effective_until,'[]') && daterange(v_from,v_until,'[]')
      and (t.batch_id=v_batch.id or t.professor_id=v_professor or (v_classroom is not null and t.classroom_id=v_classroom))
  ) then raise exception 'SCHEDULE_CONFLICT' using errcode='23P01'; end if;
  if exists (
    select 1 from public.academic_lectures l
    where l.institute_id=p_institute_id and l.timetable_id is distinct from p_timetable_id and l.status <> 'cancelled'
      and (l.starts_at at time zone v_tz)::date between v_from and coalesce(v_until,'infinity'::date)
      and extract(isodow from l.starts_at at time zone v_tz)::smallint=v_day
      and l.starts_at < (((l.starts_at at time zone v_tz)::date + v_end) at time zone v_tz)
      and l.ends_at > (((l.starts_at at time zone v_tz)::date + v_start) at time zone v_tz)
      and (l.batch_id=v_batch.id or l.professor_id=v_professor or (v_classroom is not null and l.classroom_id=v_classroom))
  ) then raise exception 'SCHEDULE_CONFLICT' using errcode='23P01'; end if;
  v_member := private.current_institute_member_id(p_institute_id);
  if p_action='create' then
    insert into public.academic_timetables(institute_id,batch_id,professor_id,subject_id,classroom_id,day_of_week,start_time,end_time,effective_from,effective_until,created_by)
    values(p_institute_id,v_batch.id,v_professor,v_subject,v_classroom,v_day,v_start,v_end,v_from,v_until,v_member) returning * into v_row;
  else
    update public.academic_timetables set professor_id=v_professor,subject_id=v_subject,classroom_id=v_classroom,day_of_week=v_day,start_time=v_start,end_time=v_end,effective_from=v_from,effective_until=v_until,updated_at=now()
    where institute_id=p_institute_id and id=p_timetable_id returning * into v_row;
    -- Reconcile only untouched future generated occurrences. Rescheduled rows are preserved.
    update public.academic_lectures l set status='cancelled', cancellation_reason='Timetable changed', updated_at=now()
    where l.institute_id=p_institute_id and l.timetable_id=p_timetable_id and l.status='scheduled'
      and l.starts_at > now() and l.starts_at=l.original_starts_at
      and (extract(isodow from l.original_starts_at at time zone v_tz)::smallint <> v_day
        or (l.original_starts_at at time zone v_tz)::date < v_from
        or (v_until is not null and (l.original_starts_at at time zone v_tz)::date > v_until));
    for v_occ in
      select l.id, ((l.original_starts_at at time zone v_tz)::date + v_start) at time zone v_tz as new_starts,
        ((l.original_starts_at at time zone v_tz)::date + v_end) at time zone v_tz as new_ends
      from public.academic_lectures l
      where l.institute_id=p_institute_id and l.timetable_id=p_timetable_id and l.status='scheduled'
        and l.starts_at > now() and l.starts_at=l.original_starts_at
        and extract(isodow from l.original_starts_at at time zone v_tz)::smallint=v_day
        and (l.original_starts_at at time zone v_tz)::date between v_from and coalesce(v_until,'infinity'::date)
    loop
      perform private.assert_academic_schedule_conflict(p_institute_id,v_batch.id,v_professor,v_classroom,v_occ.new_starts,v_occ.new_ends,v_occ.id);
    end loop;
    update public.academic_lectures l set
      professor_id=v_professor, subject_id=v_subject, classroom_id=v_classroom,
      starts_at=((l.original_starts_at at time zone v_tz)::date + v_start) at time zone v_tz,
      ends_at=((l.original_starts_at at time zone v_tz)::date + v_end) at time zone v_tz,
      original_starts_at=((l.original_starts_at at time zone v_tz)::date + v_start) at time zone v_tz,
      updated_at=now()
    where l.institute_id=p_institute_id and l.timetable_id=p_timetable_id and l.status='scheduled'
      and l.starts_at > now() and l.starts_at=l.original_starts_at
      and extract(isodow from l.original_starts_at at time zone v_tz)::smallint=v_day
      and (l.original_starts_at at time zone v_tz)::date between v_from and coalesce(v_until,'infinity'::date);
  end if;
  return v_row;
end $$;

create or replace function public.generate_academic_lectures(p_institute_id uuid,p_timetable_id uuid)
returns setof public.academic_lectures language plpgsql security definer set search_path = '' as $$
declare v_t public.academic_timetables; v_batch public.academic_batches; v_tz text; v_from date; v_to date;
begin
  select * into v_t from public.academic_timetables where institute_id=p_institute_id and id=p_timetable_id;
  if not found then raise exception 'TIMETABLE_NOT_FOUND' using errcode='P0002'; end if;
  v_batch := private.assert_academic_scheduling_access(p_institute_id,v_t.batch_id,'academic.timetables.manage',true);
  if v_t.status <> 'active' then raise exception 'TIMETABLE_NOT_ACTIVE' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
  select timezone into v_tz from public.institutes where id=p_institute_id;
  v_from := greatest(v_t.effective_from,(now() at time zone v_tz)::date);
  v_to := least(coalesce(v_t.effective_until,'infinity'::date),(now() at time zone v_tz)::date+29);
  return query
    with dates as (
      select d::date as local_date from generate_series(v_from::timestamp,v_to::timestamp,interval '1 day') d
    ), eligible as (
      select ((d.local_date + v_t.start_time) at time zone v_tz) as starts,
             ((d.local_date + v_t.end_time) at time zone v_tz) as ends
      from dates d
      where extract(isodow from d.local_date)::smallint=v_t.day_of_week
        and not exists (select 1 from public.academic_holidays h where h.institute_id=p_institute_id
          and h.start_date <= d.local_date and h.end_date >= d.local_date
          and (h.branch_id is null or h.branch_id=v_batch.branch_id))
        and ((d.local_date + v_t.start_time) at time zone v_tz) > now()
    ), inserted as (
      insert into public.academic_lectures(institute_id,timetable_id,batch_id,professor_id,subject_id,classroom_id,starts_at,ends_at,original_starts_at)
      select p_institute_id,v_t.id,v_t.batch_id,v_t.professor_id,v_t.subject_id,v_t.classroom_id,e.starts,e.ends,e.starts
      from eligible e
      where not exists (
        select 1 from public.academic_lectures conflict
        where conflict.institute_id=p_institute_id and conflict.status <> 'cancelled'
          and conflict.starts_at < e.ends and conflict.ends_at > e.starts
          and (conflict.batch_id=v_t.batch_id or conflict.professor_id=v_t.professor_id
            or (v_t.classroom_id is not null and conflict.classroom_id=v_t.classroom_id))
      )
      on conflict (institute_id,timetable_id,original_starts_at) do nothing
      returning *
    ) select * from inserted;
end $$;

create or replace function public.manage_academic_lecture(
  p_institute_id uuid,p_action text,p_lecture_id uuid default null,p_payload jsonb default '{}'::jsonb
) returns public.academic_lectures language plpgsql security definer set search_path = '' as $$
declare v_row public.academic_lectures; v_batch public.academic_batches; v_prof uuid; v_subject uuid; v_classroom uuid; v_start timestamptz; v_end timestamptz;
begin
  if p_action not in ('create','reschedule','substitute','cancel','start','complete') then raise exception 'INVALID_ACTION'; end if;
  if p_action='create' then
    v_batch := private.assert_academic_scheduling_access(p_institute_id,(p_payload->>'batch_id')::uuid,'academic.lectures.manage',true);
    v_prof := (p_payload->>'professor_id')::uuid; v_subject:=nullif(p_payload->>'subject_id','')::uuid; v_classroom:=nullif(p_payload->>'classroom_id','')::uuid;
    v_start := (p_payload->>'starts_at')::timestamptz; v_end := (p_payload->>'ends_at')::timestamptz;
    perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
  else
    select * into v_row from public.academic_lectures where institute_id=p_institute_id and id=p_lecture_id for update;
    if not found then raise exception 'LECTURE_NOT_FOUND' using errcode='P0002'; end if;
    v_batch := private.assert_academic_scheduling_access(p_institute_id,v_row.batch_id,'academic.lectures.manage',true);
    perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
    if p_action='cancel' then
      if v_row.status not in ('scheduled','in_progress') then raise exception 'LECTURE_NOT_CANCELLABLE' using errcode='23514'; end if;
      if nullif(btrim(p_payload->>'reason'),'') is null then raise exception 'CANCELLATION_REASON_REQUIRED' using errcode='23514'; end if;
      update public.academic_lectures set status='cancelled',cancellation_reason=btrim(p_payload->>'reason'),updated_at=now() where institute_id=p_institute_id and id=p_lecture_id returning * into v_row; return v_row;
    elsif p_action='start' then
      if v_row.status <> 'scheduled' then raise exception 'LECTURE_NOT_SCHEDULED' using errcode='23514'; end if;
      update public.academic_lectures set status='in_progress',updated_at=now() where institute_id=p_institute_id and id=p_lecture_id returning * into v_row; return v_row;
    elsif p_action='complete' then
      if v_row.status <> 'in_progress' then raise exception 'LECTURE_NOT_IN_PROGRESS' using errcode='23514'; end if;
      update public.academic_lectures set status='completed',updated_at=now() where institute_id=p_institute_id and id=p_lecture_id returning * into v_row; return v_row;
    end if;
    if v_row.status <> 'scheduled' or v_row.starts_at <= now() then raise exception 'LECTURE_NOT_RESCHEDULABLE' using errcode='23514'; end if;
    v_prof := case when p_action='substitute' then (p_payload->>'professor_id')::uuid else coalesce(nullif(p_payload->>'professor_id','')::uuid,v_row.professor_id) end;
    v_subject := v_row.subject_id; v_classroom:=case when p_payload ? 'classroom_id' then nullif(p_payload->>'classroom_id','')::uuid else v_row.classroom_id end;
    v_start := case when p_action='reschedule' then (p_payload->>'starts_at')::timestamptz else v_row.starts_at end;
    v_end := case when p_action='reschedule' then (p_payload->>'ends_at')::timestamptz else v_row.ends_at end;
    if p_action='substitute' and nullif(btrim(p_payload->>'reason'),'') is null then raise exception 'SUBSTITUTION_REASON_REQUIRED' using errcode='23514'; end if;
  end if;
  if v_end <= v_start then raise exception 'INVALID_LECTURE_TIME'; end if;
  if not exists (select 1 from public.institute_professors p join public.institute_members m on m.institute_id=p.institute_id and m.id=p.member_id where p.institute_id=p_institute_id and p.id=v_prof and p.status='active' and m.status='active') then raise exception 'PROFESSOR_NOT_ACTIVE' using errcode='23514'; end if;
  if v_subject is not null and not exists (select 1 from public.academic_course_subjects cs where cs.institute_id=p_institute_id and cs.course_id=v_batch.course_id and cs.subject_id=v_subject) then raise exception 'SUBJECT_NOT_IN_BATCH_COURSE' using errcode='23514'; end if;
  if v_classroom is not null and not exists(select 1 from public.institute_classrooms c where c.institute_id=p_institute_id and c.id=v_classroom and c.branch_id=v_batch.branch_id and c.status='active') then raise exception 'CLASSROOM_NOT_AVAILABLE' using errcode='23514'; end if;
  if not exists(select 1 from public.academic_professor_batch_assignments a where a.institute_id=p_institute_id and a.batch_id=v_batch.id and a.professor_id=v_prof and a.status='active' and a.start_date <= (v_start at time zone (select timezone from public.institutes where id=p_institute_id))::date and (a.end_date is null or a.end_date >= (v_start at time zone (select timezone from public.institutes where id=p_institute_id))::date) and (a.subject_id is null or a.subject_id=v_subject)) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='23514'; end if;
  perform private.assert_academic_schedule_conflict(p_institute_id,v_batch.id,v_prof,v_classroom,v_start,v_end,p_lecture_id);
  if p_action='create' then
    insert into public.academic_lectures(institute_id,batch_id,professor_id,subject_id,classroom_id,title,starts_at,ends_at,topic,notes)
    values(p_institute_id,v_batch.id,v_prof,v_subject,v_classroom,nullif(btrim(p_payload->>'title'),''),v_start,v_end,nullif(btrim(p_payload->>'topic'),''),nullif(btrim(p_payload->>'notes'),'')) returning * into v_row;
  elsif p_action='substitute' then
    update public.academic_lectures set professor_id=v_prof,classroom_id=v_classroom,
      notes=concat_ws(E'\n',nullif(notes,''),'Professor substitution reason: ' || btrim(p_payload->>'reason')),
      updated_at=now() where institute_id=p_institute_id and id=p_lecture_id returning * into v_row;
  else
    update public.academic_lectures set professor_id=v_prof,classroom_id=v_classroom,starts_at=v_start,ends_at=v_end,updated_at=now() where institute_id=p_institute_id and id=p_lecture_id returning * into v_row;
  end if;
  return v_row;
end $$;

revoke all on function private.assert_academic_scheduling_access(uuid,uuid,text,boolean) from public,anon,authenticated;
revoke all on function private.assert_academic_schedule_conflict(uuid,uuid,uuid,uuid,timestamptz,timestamptz,uuid) from public,anon,authenticated;
revoke all on function public.manage_academic_timetable(uuid,text,uuid,jsonb) from public,anon;
revoke all on function public.generate_academic_lectures(uuid,uuid) from public,anon;
revoke all on function public.manage_academic_lecture(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.manage_academic_timetable(uuid,text,uuid,jsonb) to authenticated;
grant execute on function public.generate_academic_lectures(uuid,uuid) to authenticated;
grant execute on function public.manage_academic_lecture(uuid,text,uuid,jsonb) to authenticated;
