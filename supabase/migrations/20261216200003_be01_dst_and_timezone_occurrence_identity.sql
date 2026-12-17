-- BE-01 approved DST behavior and stable institute-local occurrence identity.
-- Generated lectures are unique by timetable and local calendar date so an
-- institute timezone change cannot duplicate a date already generated.

alter table public.academic_lectures
  add column original_local_date date;

update public.academic_lectures l
set original_local_date = (coalesce(l.original_starts_at, l.starts_at) at time zone i.timezone)::date
from public.institutes i
where i.id = l.institute_id and l.timetable_id is not null;

do $$
begin
  if exists (
    select 1
    from public.academic_lectures
    where timetable_id is not null
    group by institute_id, timetable_id, original_local_date
    having count(*) > 1
  ) then
    raise exception 'BE-01 migration cannot infer a unique local date for existing generated occurrences';
  end if;
end $$;

alter table public.academic_lectures
  add constraint chk_academic_lectures_local_occurrence check (
    (timetable_id is null and original_local_date is null)
    or (timetable_id is not null and original_local_date is not null)
  );

alter table public.academic_lectures
  drop constraint uq_academic_lectures_occurrence,
  add constraint uq_academic_lectures_occurrence_local_date
    unique (institute_id, timetable_id, original_local_date);

create or replace function private.resolve_academic_local_timestamp(
  p_local_timestamp timestamp without time zone,
  p_timezone text
) returns timestamp with time zone
language sql
stable
set search_path = ''
as $$
  with probes(instant_utc) as (
    values
      ((p_local_timestamp at time zone 'UTC') - interval '2 days'),
      (p_local_timestamp at time zone 'UTC'),
      ((p_local_timestamp at time zone 'UTC') + interval '2 days')
  ), offsets(utc_offset) as (
    select distinct (instant_utc at time zone p_timezone) - (instant_utc at time zone 'UTC')
    from probes
  ), candidates(instant) as (
    select (p_local_timestamp - utc_offset) at time zone 'UTC'
    from offsets
  )
  select min(instant)
  from candidates
  where instant at time zone p_timezone = p_local_timestamp
$$;

revoke all on function private.resolve_academic_local_timestamp(timestamp without time zone, text)
  from public, anon, authenticated;

create or replace function public.manage_academic_timetable(
  p_institute_id uuid, p_action text, p_timetable_id uuid default null, p_payload jsonb default '{}'::jsonb
) returns public.academic_timetables
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.academic_timetables; v_batch public.academic_batches; v_member uuid;
  v_professor uuid; v_subject uuid; v_classroom uuid; v_day smallint; v_start time; v_end time;
  v_from date; v_until date; v_tz text; v_occ record;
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
      perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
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
      and l.original_local_date between v_from and coalesce(v_until,'infinity'::date)
      and extract(isodow from l.original_local_date)::smallint=v_day
      and l.starts_at < private.resolve_academic_local_timestamp(l.original_local_date + v_end, v_tz)
      and l.ends_at > private.resolve_academic_local_timestamp(l.original_local_date + v_start, v_tz)
      and (l.batch_id=v_batch.id or l.professor_id=v_professor or (v_classroom is not null and l.classroom_id=v_classroom))
  ) then raise exception 'SCHEDULE_CONFLICT' using errcode='23P01'; end if;
  v_member := private.current_institute_member_id(p_institute_id);
  if p_action='create' then
    insert into public.academic_timetables(institute_id,batch_id,professor_id,subject_id,classroom_id,day_of_week,start_time,end_time,effective_from,effective_until,created_by)
    values(p_institute_id,v_batch.id,v_professor,v_subject,v_classroom,v_day,v_start,v_end,v_from,v_until,v_member) returning * into v_row;
  else
    update public.academic_timetables set professor_id=v_professor,subject_id=v_subject,classroom_id=v_classroom,day_of_week=v_day,start_time=v_start,end_time=v_end,effective_from=v_from,effective_until=v_until,updated_at=now()
    where institute_id=p_institute_id and id=p_timetable_id returning * into v_row;
    -- Cancel only future untouched generated occurrences outside the revised recurrence.
    update public.academic_lectures l set status='cancelled', cancellation_reason='Timetable changed', updated_at=now()
    where l.institute_id=p_institute_id and l.timetable_id=p_timetable_id and l.status='scheduled'
      and l.starts_at > now() and l.starts_at=l.original_starts_at
      and (extract(isodow from l.original_local_date)::smallint <> v_day
        or l.original_local_date < v_from
        or (v_until is not null and l.original_local_date > v_until));
    -- A newly nonexistent wall time has no instant; retain the row as cancelled history.
    update public.academic_lectures l set status='cancelled', cancellation_reason='Skipped: nonexistent local time during DST transition', updated_at=now()
    where l.institute_id=p_institute_id and l.timetable_id=p_timetable_id and l.status='scheduled'
      and l.starts_at > now() and l.starts_at=l.original_starts_at
      and l.original_local_date between v_from and coalesce(v_until,'infinity'::date)
      and extract(isodow from l.original_local_date)::smallint=v_day
      and (private.resolve_academic_local_timestamp(l.original_local_date + v_start, v_tz) is null
        or private.resolve_academic_local_timestamp(l.original_local_date + v_end, v_tz) is null);
    for v_occ in
      select l.id,
        private.resolve_academic_local_timestamp(l.original_local_date + v_start, v_tz) as new_starts,
        private.resolve_academic_local_timestamp(l.original_local_date + v_end, v_tz) as new_ends
      from public.academic_lectures l
      where l.institute_id=p_institute_id and l.timetable_id=p_timetable_id and l.status='scheduled'
        and l.starts_at > now() and l.starts_at=l.original_starts_at
        and extract(isodow from l.original_local_date)::smallint=v_day
        and l.original_local_date between v_from and coalesce(v_until,'infinity'::date)
        and private.resolve_academic_local_timestamp(l.original_local_date + v_start, v_tz) is not null
        and private.resolve_academic_local_timestamp(l.original_local_date + v_end, v_tz) is not null
    loop
      perform private.assert_academic_schedule_conflict(p_institute_id,v_batch.id,v_professor,v_classroom,v_occ.new_starts,v_occ.new_ends,v_occ.id);
    end loop;
    update public.academic_lectures l set
      professor_id=v_professor, subject_id=v_subject, classroom_id=v_classroom,
      starts_at=private.resolve_academic_local_timestamp(l.original_local_date + v_start, v_tz),
      ends_at=private.resolve_academic_local_timestamp(l.original_local_date + v_end, v_tz),
      original_starts_at=private.resolve_academic_local_timestamp(l.original_local_date + v_start, v_tz),
      updated_at=now()
    where l.institute_id=p_institute_id and l.timetable_id=p_timetable_id and l.status='scheduled'
      and l.starts_at > now() and l.starts_at=l.original_starts_at
      and extract(isodow from l.original_local_date)::smallint=v_day
      and l.original_local_date between v_from and coalesce(v_until,'infinity'::date)
      and private.resolve_academic_local_timestamp(l.original_local_date + v_start, v_tz) is not null
      and private.resolve_academic_local_timestamp(l.original_local_date + v_end, v_tz) is not null;
  end if;
  return v_row;
end $$;

drop function public.generate_academic_lectures(uuid, uuid);

create function public.generate_academic_lectures(p_institute_id uuid, p_timetable_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_t public.academic_timetables; v_batch public.academic_batches; v_tz text;
  v_from date; v_to date; v_created jsonb; v_skipped jsonb;
begin
  select * into v_t from public.academic_timetables where institute_id=p_institute_id and id=p_timetable_id;
  if not found then raise exception 'TIMETABLE_NOT_FOUND' using errcode='P0002'; end if;
  v_batch := private.assert_academic_scheduling_access(p_institute_id,v_t.batch_id,'academic.timetables.manage',true);
  perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
  -- Re-read after the lock so a concurrent timetable edit is observed in order.
  select * into v_t from public.academic_timetables where institute_id=p_institute_id and id=p_timetable_id;
  if not found then raise exception 'TIMETABLE_NOT_FOUND' using errcode='P0002'; end if;
  if v_t.status <> 'active' then raise exception 'TIMETABLE_NOT_ACTIVE' using errcode='23514'; end if;
  v_batch := private.assert_academic_scheduling_access(p_institute_id,v_t.batch_id,'academic.timetables.manage',true);
  select timezone into v_tz from public.institutes where id=p_institute_id;
  v_from := greatest(v_t.effective_from,(now() at time zone v_tz)::date);
  v_to := least(coalesce(v_t.effective_until,'infinity'::date),(now() at time zone v_tz)::date+29);

  with dates as (
    select d::date as local_date from generate_series(v_from::timestamp,v_to::timestamp,interval '1 day') d
  ), checked as (
    select d.local_date,
      private.resolve_academic_local_timestamp(d.local_date + v_t.start_time,v_tz) as starts_at,
      private.resolve_academic_local_timestamp(d.local_date + v_t.end_time,v_tz) as ends_at
    from dates d where extract(isodow from d.local_date)::smallint=v_t.day_of_week
  )
  select coalesce(jsonb_agg(jsonb_build_object('local_date',local_date,'reason','nonexistent_local_time') order by local_date),'[]'::jsonb)
  into v_skipped from checked
  where starts_at is null or ends_at is null;

  with dates as (
    select d::date as local_date from generate_series(v_from::timestamp,v_to::timestamp,interval '1 day') d
  ), eligible as (
    select d.local_date,
      private.resolve_academic_local_timestamp(d.local_date + v_t.start_time,v_tz) as starts_at,
      private.resolve_academic_local_timestamp(d.local_date + v_t.end_time,v_tz) as ends_at
    from dates d
    where extract(isodow from d.local_date)::smallint=v_t.day_of_week
      and not exists (select 1 from public.academic_holidays h where h.institute_id=p_institute_id
        and h.start_date <= d.local_date and h.end_date >= d.local_date
        and (h.branch_id is null or h.branch_id=v_batch.branch_id))
  ), inserted as (
    insert into public.academic_lectures(institute_id,timetable_id,batch_id,professor_id,subject_id,classroom_id,starts_at,ends_at,original_starts_at,original_local_date)
    select p_institute_id,v_t.id,v_t.batch_id,v_t.professor_id,v_t.subject_id,v_t.classroom_id,e.starts_at,e.ends_at,e.starts_at,e.local_date
    from eligible e
    where e.starts_at is not null and e.ends_at is not null and e.ends_at > e.starts_at and e.starts_at > now()
      and not exists (
        select 1 from public.academic_lectures conflict
        where conflict.institute_id=p_institute_id and conflict.status <> 'cancelled'
          and conflict.starts_at < e.ends_at and conflict.ends_at > e.starts_at
          and (conflict.batch_id=v_t.batch_id or conflict.professor_id=v_t.professor_id
            or (v_t.classroom_id is not null and conflict.classroom_id=v_t.classroom_id))
      )
    on conflict (institute_id,timetable_id,original_local_date) do nothing
    returning *
  )
  select coalesce(jsonb_agg(to_jsonb(inserted) order by inserted.starts_at),'[]'::jsonb)
  into v_created from inserted;

  return jsonb_build_object('lectures',v_created,'skipped_occurrences',v_skipped);
end $$;

revoke all on function public.generate_academic_lectures(uuid,uuid) from public,anon;
grant execute on function public.generate_academic_lectures(uuid,uuid) to authenticated;
