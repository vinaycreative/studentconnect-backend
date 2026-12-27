-- COM-BE-30 follow-up fix: prevent head-of-line starvation in reminder candidate queries.
-- Previously, fee/exam candidate RPCs returned already-dispatched/suppressed/queued
-- occurrences ordered by oldest due_date / scheduled_at, so once >= batchSize rows
-- matched, newer reminders were starved permanently.

create or replace function public.service_list_fee_installment_reminder_candidates(
  p_category text,
  p_batch_size integer default 100
) returns table(institute_id uuid, installment_id uuid, due_date date, deadline_revision text, timezone text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_batch_size, 100), 1), 200);
begin
  if p_category not in ('fee_upcoming', 'fee_overdue') then
    raise exception 'INVALID_REMINDER_CATEGORY' using errcode = '22023';
  end if;

  return query
  select
    i.institute_id,
    i.id,
    i.due_date,
    rev.deadline_revision,
    inst.timezone
  from public.student_fee_installments i
  inner join public.institutes inst
    on inst.id = i.institute_id
   and inst.status = 'active'
  inner join public.student_fee_agreements a
    on a.institute_id = i.institute_id
   and a.id = i.fee_agreement_id
  inner join public.student_enrollments e
    on e.institute_id = a.institute_id
   and e.id = a.enrollment_id
   and e.status in ('active', 'on_hold')
  inner join public.students st
    on st.institute_id = e.institute_id
   and st.id = e.student_id
   and st.status = 'active'
  left join public.communication_settings cs
    on cs.institute_id = i.institute_id
  cross join lateral (
    select
      private.effective_reminder_policy(i.institute_id, p_category) as rule,
      floor(extract(epoch from i.updated_at) * 1000000)::bigint::text as deadline_revision
  ) rev
  where i.superseded_at is null
    and coalesce((cs.channels ->> 'in_app')::boolean, true) is true
    and coalesce((cs.categories ->> 'fees')::boolean, true) is true
    and coalesce((rev.rule ->> 'enabled')::boolean, false) is true
    and (
      (p_category = 'fee_upcoming'
        and exists (
          select 1
          from jsonb_array_elements_text(coalesce(rev.rule -> 'days_before', '[]'::jsonb)) d
          where i.due_date - (clock_timestamp() at time zone inst.timezone)::date = d::integer
            and not exists (
              select 1 from public.communication_reminder_occurrences o
              where o.institute_id = i.institute_id
                and o.reminder_category = 'fee_upcoming'
                and o.resource_type = 'fee_installment'
                and o.resource_id = i.id
                and o.deadline_revision = rev.deadline_revision
                and o.interval_key = case when d::integer = 0 then 'on_due_date' else 'before_' || d::integer::text || 'd' end
                and o.status <> 'deferred'
            )
        ))
      or (p_category = 'fee_overdue'
        and exists (
          select 1
          from jsonb_array_elements_text(coalesce(rev.rule -> 'days_after', '[]'::jsonb)) d
          where (clock_timestamp() at time zone inst.timezone)::date - i.due_date = d::integer
            and not exists (
              select 1 from public.communication_reminder_occurrences o
              where o.institute_id = i.institute_id
                and o.reminder_category = 'fee_overdue'
                and o.resource_type = 'fee_installment'
                and o.resource_id = i.id
                and o.deadline_revision = rev.deadline_revision
                and o.interval_key = 'after_' || d::integer::text || 'd'
                and o.status <> 'deferred'
            )
        ))
    )
    and i.amount > coalesce((
      select sum(case when al.entry_type = 'allocation' then al.amount else -al.amount end)
      from public.student_fee_payment_allocations al
      where al.institute_id = i.institute_id and al.installment_id = i.id
    ), 0)
    and coalesce(private.fee_agreement_open_balance(i.institute_id, i.fee_agreement_id), 0) > 0
  order by i.due_date, i.institute_id, i.id
  limit v_limit;
end;
$$;

revoke all on function public.service_list_fee_installment_reminder_candidates(text, integer) from public, anon, authenticated;
grant execute on function public.service_list_fee_installment_reminder_candidates(text, integer) to service_role;

create or replace function public.service_list_exam_reminder_candidates(p_batch_size integer default 100)
returns table(institute_id uuid, exam_id uuid, starts_at timestamptz, deadline_revision text)
language sql
security definer
set search_path = ''
as $$
  select
    e.institute_id,
    e.id,
    meta.starts_at,
    meta.deadline_revision
  from public.academic_exams e
  inner join public.institutes i on i.id = e.institute_id and i.status = 'active'
  left join public.communication_settings cs on cs.institute_id = e.institute_id
  cross join lateral (
    select
      coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id = e.institute_id and s.exam_id = e.id), e.scheduled_at) as starts_at,
      private.effective_reminder_policy(e.institute_id, 'exam_schedule') as rule
  ) raw_meta
  cross join lateral (
    select
      raw_meta.starts_at,
      raw_meta.rule,
      mod(floor(extract(epoch from raw_meta.starts_at) * 1000)::bigint, 2147483647)::text as deadline_revision,
      (raw_meta.rule ->> 'hours_before')::integer as hours_before
  ) meta
  where e.status = 'scheduled'
    and e.scheduled_at is not null
    and coalesce((cs.channels ->> 'in_app')::boolean, true) is true
    and coalesce((cs.categories ->> 'exam')::boolean, true) is true
    and coalesce((meta.rule ->> 'enabled')::boolean, false) is true
    and meta.hours_before is not null
    and meta.starts_at > clock_timestamp()
    and not exists (
      select 1 from public.communication_reminder_occurrences o
      where o.institute_id = e.institute_id
        and o.reminder_category = 'exam_schedule'
        and o.resource_type = 'academic_exam'
        and o.resource_id = e.id
        and o.deadline_revision = meta.deadline_revision
        and o.interval_key = 'before_' || meta.hours_before::text || 'h'
        and o.status <> 'deferred'
    )
    and exists (
      select 1
      from public.academic_student_exam_results r
      join public.academic_exam_subjects sub on sub.institute_id = r.institute_id and sub.id = r.exam_subject_id
      join public.student_enrollments en on en.institute_id = r.institute_id and en.id = r.enrollment_id and en.status in ('active', 'on_hold')
      join public.students st on st.institute_id = en.institute_id and st.id = en.student_id and st.status = 'active'
      where r.institute_id = e.institute_id and sub.exam_id = e.id
    )
  order by meta.starts_at, e.institute_id, e.id
  limit least(greatest(coalesce(p_batch_size, 100), 1), 200);
$$;

revoke all on function public.service_list_exam_reminder_candidates(integer) from public, anon, authenticated;
grant execute on function public.service_list_exam_reminder_candidates(integer) to service_role;
