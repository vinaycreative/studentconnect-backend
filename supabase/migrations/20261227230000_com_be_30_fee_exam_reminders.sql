-- COM-BE-30 — Automatic Fee & Examination Reminders
--
-- - Adds terminal 'dispatched' status to communication_reminder_occurrences.
-- - Adds private.default_reminder_policy() and private.effective_reminder_policy()
--   matching DEFAULT_REMINDER_POLICIES in policy.ts:
--     fee_upcoming:  days_before [3, 0]
--     fee_overdue:   days_after  [3, 6, 9, 12, 15]
--     exam_schedule: hours_before 24
-- - Replaces INNER JOIN communication_settings with LEFT JOIN so existing and
--   newly registered institutes without saved settings receive default reminders.
-- - Enforces enrollment/student status and effective adjusted agreement balance
--   on fee reminders.
-- - Revalidates queued exam.approaching occurrences and updates terminal status
--   ('dispatched' / 'suppressed') atomically in both fee and exam handlers.
-- - Does not backfill settings, replay historical reminders, or enable external channels.

-- ----------------------------------------------------------------------------
-- 1. Add terminal 'dispatched' status to communication_reminder_occurrences
-- ----------------------------------------------------------------------------

alter table public.communication_reminder_occurrences
  drop constraint if exists chk_reminder_occurrences_status;

alter table public.communication_reminder_occurrences
  add constraint chk_reminder_occurrences_status check (
    status in ('pending', 'queued', 'dispatched', 'suppressed', 'deferred', 'expired', 'failed')
  );

-- ----------------------------------------------------------------------------
-- 2. Default & effective reminder policy helpers (private)
-- ----------------------------------------------------------------------------

create or replace function private.default_reminder_policy(p_category text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_category = 'fee_upcoming' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('student'),
        'channels', jsonb_build_array('in_app'),
        'days_before', jsonb_build_array(3, 0)
      )
    when p_category = 'fee_overdue' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('student'),
        'channels', jsonb_build_array('in_app'),
        'days_after', jsonb_build_array(3, 6, 9, 12, 15)
      )
    when p_category = 'exam_schedule' then
      jsonb_build_object(
        'enabled', true,
        'recipients', jsonb_build_array('student'),
        'channels', jsonb_build_array('in_app'),
        'hours_before', 24
      )
    else null
  end;
$$;

revoke all on function private.default_reminder_policy(text) from public, anon, authenticated;

create or replace function private.effective_reminder_policy(
  p_institute_id uuid,
  p_category text
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.reminders -> p_category
     from public.communication_settings s
     where s.institute_id = p_institute_id
       and s.reminders ? p_category),
    private.default_reminder_policy(p_category)
  );
$$;

revoke all on function private.effective_reminder_policy(uuid, text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. Authoritative fee installment & agreement balance helper (private)
--    Reuses agreed_amount + signed student_fee_adjustments - signed allocations.
-- ----------------------------------------------------------------------------

create or replace function private.fee_agreement_open_balance(
  p_institute_id uuid,
  p_fee_agreement_id uuid
)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(
    round(
      a.agreed_amount
      + coalesce((
          select sum(case when adj.direction = 'increase' then adj.amount else -adj.amount end)
          from public.student_fee_adjustments adj
          where adj.institute_id = a.institute_id and adj.fee_agreement_id = a.id
        ), 0)
      - coalesce((
          select sum(case when al.entry_type = 'allocation' then al.amount else -al.amount end)
          from public.student_fee_payment_allocations al
          where al.institute_id = a.institute_id and al.fee_agreement_id = a.id
        ), 0),
      2
    ),
    0
  )
  from public.student_fee_agreements a
  where a.institute_id = p_institute_id and a.id = p_fee_agreement_id;
$$;

revoke all on function private.fee_agreement_open_balance(uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Fee reminder candidates (LEFT JOIN communication_settings + enrollment &
--    effective agreement balance checks).
-- ----------------------------------------------------------------------------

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
    floor(extract(epoch from i.updated_at) * 1000000)::bigint::text,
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
    select private.effective_reminder_policy(i.institute_id, p_category) as rule
  ) pol
  where i.superseded_at is null
    and coalesce((cs.channels ->> 'in_app')::boolean, true) is true
    and coalesce((cs.categories ->> 'fees')::boolean, true) is true
    and coalesce((pol.rule ->> 'enabled')::boolean, false) is true
    and (
      (p_category = 'fee_upcoming'
        and exists (
          select 1 from jsonb_array_elements_text(coalesce(pol.rule -> 'days_before', '[]'::jsonb)) d
          where i.due_date - (clock_timestamp() at time zone inst.timezone)::date = d::integer
        ))
      or (p_category = 'fee_overdue'
        and exists (
          select 1 from jsonb_array_elements_text(coalesce(pol.rule -> 'days_after', '[]'::jsonb)) d
          where (clock_timestamp() at time zone inst.timezone)::date - i.due_date = d::integer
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

-- ----------------------------------------------------------------------------
-- 5. Fee reminder revalidation (uses effective defaults + enrollment/agreement)
-- ----------------------------------------------------------------------------

create or replace function private.fee_installment_reminder_ineligibility(
  p_institute_id uuid,
  p_installment_id uuid,
  p_category text,
  p_deadline_revision text,
  p_interval_key text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.student_fee_installments%rowtype;
  v_tz text;
  v_inst_status text;
  v_enr_status text;
  v_stu_status text;
  v_today date;
  v_open numeric(14,2);
  v_agr_open numeric(14,2);
  v_rule jsonb;
  v_days integer;
  v_channels jsonb;
  v_categories jsonb;
begin
  if p_category not in ('fee_upcoming', 'fee_overdue') then return 'INVALID_REMINDER_CATEGORY'; end if;
  select * into v_i from public.student_fee_installments where institute_id = p_institute_id and id = p_installment_id;
  if not found then return 'INSTALLMENT_NOT_FOUND'; end if;
  if v_i.superseded_at is not null then return 'INSTALLMENT_SUPERSEDED'; end if;
  if floor(extract(epoch from v_i.updated_at) * 1000000)::bigint::text <> p_deadline_revision then
    return 'INSTALLMENT_RESCHEDULED';
  end if;

  select timezone, status into v_tz, v_inst_status from public.institutes where id = p_institute_id;
  if v_tz is null or v_inst_status <> 'active' then return 'INSTITUTE_UNAVAILABLE'; end if;

  select e.status, st.status into v_enr_status, v_stu_status
  from public.student_fee_agreements a
  join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
  join public.students st on st.institute_id = e.institute_id and st.id = e.student_id
  where a.institute_id = p_institute_id and a.id = v_i.fee_agreement_id;
  if not found or v_enr_status not in ('active', 'on_hold') then return 'ENROLLMENT_INACTIVE'; end if;
  if v_stu_status <> 'active' then return 'STUDENT_INACTIVE'; end if;

  select channels, categories into v_channels, v_categories
  from public.communication_settings where institute_id = p_institute_id;
  if found then
    if coalesce((v_channels ->> 'in_app')::boolean, true) is not true
       or coalesce((v_categories ->> 'fees')::boolean, true) is not true then
      return 'CHANNEL_OR_CATEGORY_DISABLED';
    end if;
  end if;

  v_today := (clock_timestamp() at time zone v_tz)::date;
  select v_i.amount - coalesce(sum(case when a.entry_type = 'allocation' then a.amount else -a.amount end), 0)
    into v_open
  from public.student_fee_payment_allocations a
  where a.institute_id = p_institute_id and a.installment_id = p_installment_id;
  if greatest(coalesce(v_open, v_i.amount), 0) <= 0 then return 'INSTALLMENT_SETTLED'; end if;

  v_agr_open := coalesce(private.fee_agreement_open_balance(p_institute_id, v_i.fee_agreement_id), 0);
  if v_agr_open <= 0 then return 'AGREEMENT_SETTLED'; end if;

  v_rule := private.effective_reminder_policy(p_institute_id, p_category);
  if coalesce((v_rule ->> 'enabled')::boolean, false) is not true then return 'REMINDER_DISABLED'; end if;

  if p_category = 'fee_upcoming' then
    if v_i.due_date < v_today then return 'INSTALLMENT_OVERDUE'; end if;
    if p_interval_key = 'on_due_date' then
      v_days := 0;
      if v_i.due_date <> v_today then return 'REMINDER_NOT_DUE'; end if;
    elsif p_interval_key ~ '^before_[0-9]+d$' then
      v_days := substring(p_interval_key from '^before_([0-9]+)d$')::integer;
      if v_days < 1 or v_i.due_date - v_today <> v_days then return 'REMINDER_NOT_DUE'; end if;
    else
      return 'INVALID_REMINDER_INTERVAL';
    end if;
    if not exists (
      select 1 from jsonb_array_elements_text(coalesce(v_rule -> 'days_before', '[]'::jsonb)) d
      where d::integer = v_days
    ) then return 'REMINDER_OFFSET_DISABLED'; end if;
  else
    if v_i.due_date >= v_today then return 'INSTALLMENT_NOT_OVERDUE'; end if;
    if p_interval_key !~ '^after_[1-9][0-9]*d$' then return 'INVALID_REMINDER_INTERVAL'; end if;
    v_days := substring(p_interval_key from '^after_([0-9]+)d$')::integer;
    if v_today - v_i.due_date <> v_days then return 'REMINDER_NOT_DUE'; end if;
    if not exists (
      select 1 from jsonb_array_elements_text(coalesce(v_rule -> 'days_after', '[]'::jsonb)) d
      where d::integer = v_days
    ) then return 'REMINDER_OFFSET_DISABLED'; end if;
  end if;

  return null;
end;
$$;

revoke all on function private.fee_installment_reminder_ineligibility(uuid, uuid, text, text, text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Fee communication handler: effective reminder policy, capped open balance,
--    clear upcoming/due-today/overdue copy, and terminal 'dispatched' status.
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_fee_communication_event(
  p_event_id uuid, p_worker_id text, p_fencing_token bigint
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_reason text;
  v_agreement_id uuid;
  v_student_id uuid;
  v_prefs jsonb;
  v_policy jsonb;
  v_has_in_app boolean := false;
  v_has_external boolean := false;
  v_type text;
  v_title text;
  v_message text;
  v_event_key text;
  v_installment public.student_fee_installments%rowtype;
  v_student public.students%rowtype;
  v_open numeric(14,2);
  v_agr_open numeric(14,2);
  v_channels jsonb;
  v_categories jsonb;
begin
  select * into v_event from public.shared_outbox_events where id = p_event_id for update;
  if not found or v_event.status <> 'processing'
     or v_event.event_type not in ('fees.payment_confirmed','fees.receipt_available','fees.adjustment_applied','fees.refund_processed','fees.installment_reminder_due')
     or v_event.event_version <> 1 or v_event.locked_by <> p_worker_id
     or (v_event.event_type = 'fees.payment_confirmed' and v_event.aggregate_type <> 'student_fee_payment')
     or (v_event.event_type = 'fees.receipt_available' and v_event.aggregate_type <> 'student_fee_receipt')
     or (v_event.event_type = 'fees.adjustment_applied' and v_event.aggregate_type <> 'student_fee_adjustment')
     or (v_event.event_type = 'fees.refund_processed' and v_event.aggregate_type <> 'student_fee_refund')
     or (v_event.event_type = 'fees.installment_reminder_due' and v_event.aggregate_type <> 'student_fee_installment')
     or v_event.fencing_token <> p_fencing_token or v_event.locked_until <= clock_timestamp() then
    return false;
  end if;

  if v_event.event_type = 'fees.installment_reminder_due' then
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id = v_event.institute_id
      and o.occurrence_key = substring(v_event.idempotency_key from '^fee_reminder:(.*)$')
      and o.resource_id = v_event.aggregate_id
      and o.status = 'queued'
    for update;

    if found then
      v_reason := private.fee_installment_reminder_ineligibility(
        v_occurrence.institute_id, v_occurrence.resource_id,
        v_occurrence.reminder_category, v_occurrence.deadline_revision, v_occurrence.interval_key
      );
      if v_reason is not null then
        update public.communication_reminder_occurrences
        set status = 'suppressed', reason_code = v_reason
        where id = v_occurrence.id;
      else
        select channels, categories into v_channels, v_categories
        from public.communication_settings where institute_id = v_event.institute_id;
        v_policy := private.effective_reminder_policy(v_event.institute_id, v_occurrence.reminder_category);
        v_has_in_app := coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app';
        v_has_external := coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb;

        if coalesce((v_channels ->> 'in_app')::boolean, true) is not true
           or coalesce((v_categories ->> 'fees')::boolean, true) is not true then
          update public.communication_reminder_occurrences
          set status = 'suppressed', reason_code = 'CHANNEL_OR_CATEGORY_DISABLED'
          where id = v_occurrence.id;
        elsif v_has_external and not v_has_in_app then
          raise exception 'FEE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
        elsif not (coalesce(v_policy -> 'recipients', '[]'::jsonb) ? 'student') then
          update public.communication_reminder_occurrences
          set status = 'suppressed', reason_code = 'TARGET_DISABLED'
          where id = v_occurrence.id;
        else
          select * into v_installment from public.student_fee_installments
          where institute_id = v_event.institute_id and id = v_event.aggregate_id;
          select greatest(v_installment.amount - coalesce(sum(case when a.entry_type = 'allocation' then a.amount else -a.amount end), 0), 0)
            into v_open
          from public.student_fee_payment_allocations a
          where a.institute_id = v_event.institute_id and a.installment_id = v_event.aggregate_id;
          v_agr_open := coalesce(private.fee_agreement_open_balance(v_event.institute_id, v_installment.fee_agreement_id), 0);
          v_open := least(coalesce(v_open, v_installment.amount), v_agr_open);

          if v_open <= 0 then
            update public.communication_reminder_occurrences
            set status = 'suppressed', reason_code = 'INSTALLMENT_SETTLED'
            where id = v_occurrence.id;
          else
            select e.student_id, a.id into v_student_id, v_agreement_id
            from public.student_fee_agreements a
            join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
              and e.status in ('active', 'on_hold')
            join public.students s on s.institute_id = e.institute_id and s.id = e.student_id
              and s.status = 'active' and s.auth_id is not null
            where a.institute_id = v_event.institute_id and a.id = v_installment.fee_agreement_id;

            if v_student_id is not null then
              select * into v_student from public.students where institute_id = v_event.institute_id and id = v_student_id;
              if private.recipient_allows_in_app(v_student.notification_preferences, 'fees') then
                v_event_key := 'fee_installment_reminder:' || v_occurrence.occurrence_key || ':' || v_student_id::text;
                v_title := case
                  when v_occurrence.reminder_category = 'fee_overdue' then 'Overdue fee installment'
                  when v_occurrence.interval_key = 'on_due_date' then 'Fee installment due today'
                  else 'Fee installment reminder'
                end;
                v_message := case
                  when v_occurrence.reminder_category = 'fee_overdue'
                    then 'Your fee installment of INR ' || v_open::text || ' was due on ' || v_installment.due_date::text || ' and is overdue.'
                  when v_occurrence.interval_key = 'on_due_date'
                    then 'Your fee installment of INR ' || v_open::text || ' is due today (' || v_installment.due_date::text || ').'
                  else 'Your fee installment of INR ' || v_open::text || ' is due on ' || v_installment.due_date::text || '.'
                end;
                insert into public.institute_notifications(institute_id, student_id, notification_type, title, message, event_key, action_data)
                values(v_event.institute_id, v_student_id, 'fee_installment_reminder', v_title, v_message, v_event_key,
                  jsonb_build_object('resource_type', 'fee_agreement', 'resource_id', v_agreement_id, 'action', 'view'))
                on conflict (institute_id, student_id, event_key) where student_id is not null do nothing;

                update public.communication_reminder_occurrences
                set status = 'dispatched',
                    reason_code = case when v_has_external then 'DISPATCHED_IN_APP_ONLY' else 'DISPATCHED_IN_APP' end
                where id = v_occurrence.id;
              else
                update public.communication_reminder_occurrences
                set status = 'suppressed', reason_code = 'PREFERENCE_DISABLED'
                where id = v_occurrence.id;
              end if;
            else
              update public.communication_reminder_occurrences
              set status = 'suppressed', reason_code = 'RECIPIENT_UNAVAILABLE'
              where id = v_occurrence.id;
            end if;
          end if;
        end if;
      end if;
    end if;
  else
    v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);
    v_has_in_app := coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app';
    v_has_external := coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb;
    if coalesce((v_policy ->> 'enabled')::boolean, false) and v_has_external and not v_has_in_app then
      raise exception 'FEE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    if v_event.event_type = 'fees.payment_confirmed' then
      select p.fee_agreement_id into v_agreement_id from public.student_fee_payments p where p.institute_id = v_event.institute_id and p.id = v_event.aggregate_id;
      v_type := 'payment_confirmed'; v_title := 'Payment confirmed'; v_message := 'Your payment has been recorded.'; v_event_key := 'payment_confirmed:' || v_event.aggregate_id::text;
    elsif v_event.event_type = 'fees.receipt_available' then
      select p.fee_agreement_id into v_agreement_id from public.student_fee_receipts r
      join public.student_fee_payments p on p.institute_id = r.institute_id and p.id = r.payment_id
      where r.institute_id = v_event.institute_id and r.id = v_event.aggregate_id;
      v_type := 'receipt_available'; v_title := 'Receipt available'; v_message := 'A payment receipt is available.'; v_event_key := 'receipt_available:' || v_event.aggregate_id::text;
    elsif v_event.event_type = 'fees.adjustment_applied' then
      select fee_agreement_id into v_agreement_id from public.student_fee_adjustments where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      v_type := 'fee_adjustment_applied'; v_title := 'Fee adjustment applied'; v_message := 'A fee agreement adjustment has been recorded.'; v_event_key := 'fee_adjustment:' || v_event.aggregate_id::text;
    else
      select fee_agreement_id into v_agreement_id from public.student_fee_refunds where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      v_type := 'fee_refund_processed'; v_title := 'Refund processed'; v_message := 'A refund has been recorded.'; v_event_key := 'fee_refund:' || v_event.aggregate_id::text;
    end if;
    if v_agreement_id is null then raise exception 'FEE_COMMUNICATION_AGGREGATE_NOT_FOUND' using errcode = 'P0002'; end if;

    if v_has_in_app then
      select e.student_id, s.notification_preferences into v_student_id, v_prefs
        from public.student_fee_agreements a
        join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
        join public.students s on s.institute_id = e.institute_id and s.id = e.student_id and s.status = 'active' and s.auth_id is not null
        where a.institute_id = v_event.institute_id and a.id = v_agreement_id;
      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'fees', 'student', v_prefs) then
        insert into public.institute_notifications(institute_id, student_id, notification_type, title, message, event_key, action_data)
        values(v_event.institute_id, v_student_id, v_type, v_title, v_message, v_event_key,
          jsonb_build_object('resource_type', 'fee_agreement', 'resource_id', v_agreement_id, 'action', 'view'))
        on conflict do nothing;
      end if;
    end if;
  end if;

  update public.shared_outbox_events set status = 'processed', locked_by = null, locked_until = null, processed_at = clock_timestamp(), last_error = null
  where id = p_event_id and status = 'processing' and locked_by = p_worker_id and fencing_token = p_fencing_token and locked_until > clock_timestamp();
  return found;
end;
$$;

revoke all on function public.service_handle_fee_communication_event(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.service_handle_fee_communication_event(uuid, text, bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 7. Exam reminder candidates & revalidation (LEFT JOIN communication_settings
--    + effective default 24h schedule + eligible participant check).
-- ----------------------------------------------------------------------------

create or replace function public.service_list_exam_reminder_candidates(p_batch_size integer default 100)
returns table(institute_id uuid, exam_id uuid, starts_at timestamptz, deadline_revision text)
language sql
security definer
set search_path = ''
as $$
  select
    e.institute_id,
    e.id,
    coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id = e.institute_id and s.exam_id = e.id), e.scheduled_at),
    mod(floor(extract(epoch from coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id = e.institute_id and s.exam_id = e.id), e.scheduled_at)) * 1000)::bigint, 2147483647)::text
  from public.academic_exams e
  inner join public.institutes i on i.id = e.institute_id and i.status = 'active'
  left join public.communication_settings cs on cs.institute_id = e.institute_id
  cross join lateral (
    select private.effective_reminder_policy(e.institute_id, 'exam_schedule') as rule
  ) pol
  where e.status = 'scheduled'
    and e.scheduled_at is not null
    and coalesce((cs.channels ->> 'in_app')::boolean, true) is true
    and coalesce((cs.categories ->> 'exam')::boolean, true) is true
    and coalesce((pol.rule ->> 'enabled')::boolean, false) is true
    and coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id = e.institute_id and s.exam_id = e.id), e.scheduled_at) > clock_timestamp()
    and exists (
      select 1
      from public.academic_student_exam_results r
      join public.academic_exam_subjects sub on sub.institute_id = r.institute_id and sub.id = r.exam_subject_id
      join public.student_enrollments en on en.institute_id = r.institute_id and en.id = r.enrollment_id and en.status in ('active', 'on_hold')
      join public.students st on st.institute_id = en.institute_id and st.id = en.student_id and st.status = 'active'
      where r.institute_id = e.institute_id and sub.exam_id = e.id
    )
  order by e.scheduled_at, e.institute_id, e.id
  limit least(greatest(coalesce(p_batch_size, 100), 1), 200);
$$;

revoke all on function public.service_list_exam_reminder_candidates(integer) from public, anon, authenticated;
grant execute on function public.service_list_exam_reminder_candidates(integer) to service_role;

create or replace function public.service_revalidate_exam_reminder(
  p_institute_id uuid, p_exam_id uuid, p_deadline_revision text, p_interval_key text, p_scheduled_for timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exam public.academic_exams%rowtype;
  v_start timestamptz;
  v_policy jsonb;
  v_channels jsonb;
  v_categories jsonb;
  v_hours integer;
begin
  select * into v_exam from public.academic_exams where institute_id = p_institute_id and id = p_exam_id;
  if not found then return jsonb_build_object('relevant', false, 'reason_code', 'EXAM_NOT_FOUND'); end if;
  if v_exam.status <> 'scheduled' or v_exam.scheduled_at is null then
    return jsonb_build_object('relevant', false, 'reason_code', 'EXAM_NOT_SCHEDULED');
  end if;

  select channels, categories into v_channels, v_categories
  from public.communication_settings where institute_id = p_institute_id;
  if found then
    if coalesce((v_channels ->> 'in_app')::boolean, true) is not true
       or coalesce((v_categories ->> 'exam')::boolean, true) is not true then
      return jsonb_build_object('relevant', false, 'reason_code', 'CHANNEL_OR_CATEGORY_DISABLED');
    end if;
  end if;

  select coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id = p_institute_id and s.exam_id = p_exam_id), v_exam.scheduled_at) into v_start;
  if mod(floor(extract(epoch from v_start) * 1000)::bigint, 2147483647)::text <> p_deadline_revision then
    return jsonb_build_object('relevant', false, 'reason_code', 'EXAM_SCHEDULE_CHANGED');
  end if;

  v_policy := private.effective_reminder_policy(p_institute_id, 'exam_schedule');
  if coalesce((v_policy ->> 'enabled')::boolean, false) is not true then
    return jsonb_build_object('relevant', false, 'reason_code', 'REMINDER_DISABLED');
  end if;

  v_hours := (v_policy ->> 'hours_before')::integer;
  if p_interval_key <> 'before_' || v_hours::text || 'h' or p_scheduled_for <> v_start - (v_hours || ' hours')::interval then
    return jsonb_build_object('relevant', false, 'reason_code', 'REMINDER_NOT_DUE');
  end if;
  if v_start <= clock_timestamp() then
    return jsonb_build_object('relevant', false, 'reason_code', 'EXAM_STARTED');
  end if;
  return jsonb_build_object('relevant', true, 'reason_code', null);
end;
$$;

revoke all on function public.service_revalidate_exam_reminder(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.service_revalidate_exam_reminder(uuid, uuid, text, text, timestamptz) to service_role;

-- ----------------------------------------------------------------------------
-- 8. Academic/exam handler: revalidate exam.approaching occurrences, include
--    authoritative local exam start timestamp, and mark terminal status.
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_academic_communication_event(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype; v_policy jsonb; v_student_id uuid; v_member_id uuid; v_record_id uuid; v_session_id uuid;
  v_lecture public.academic_lectures%rowtype; v_exam public.academic_exams%rowtype; v_holiday public.academic_holidays%rowtype;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_occ_found boolean := false;
  v_reval jsonb;
  v_tz text;
  v_exam_start timestamptz;
  v_dispatched_count integer := 0;
  v_prefs jsonb;
  v_has_in_app boolean := false; v_has_external boolean := false;
  v_send_student boolean := false; v_send_member boolean := false;
  v_type text; v_title text; v_message text; v_key text; v_action_type text; v_action_id uuid; v_revision text; v_category text;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.event_version<>1 or v_event.locked_by<>p_worker_id
    or v_event.fencing_token<>p_fencing_token or v_event.locked_until<=clock_timestamp()
    or v_event.event_type not in ('attendance.absence_finalized','attendance.corrected','academic.lecture_rescheduled','academic.lecture_cancelled','academic.holiday_changed','academic.material_published','academic.assignment_published','academic.assignment_deadline_changed','academic.assignment_evaluated','exam.scheduled','exam.schedule_changed','exam.cancelled','exam.results_published','exam.results_corrected','exam.approaching') then return false; end if;

  if v_event.event_type = 'exam.approaching' then
    v_policy := private.effective_reminder_policy(v_event.institute_id, 'exam_schedule');
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id = v_event.institute_id
      and o.occurrence_key = substring(v_event.idempotency_key from '^exam_reminder:(.*)$')
      and o.resource_id = v_event.aggregate_id
      and o.status = 'queued'
    for update;
    v_occ_found := found;
    if v_occ_found then
      v_reval := public.service_revalidate_exam_reminder(
        v_occurrence.institute_id, v_occurrence.resource_id,
        v_occurrence.deadline_revision, v_occurrence.interval_key, v_occurrence.scheduled_for
      );
      if coalesce((v_reval ->> 'relevant')::boolean, false) is not true then
        update public.communication_reminder_occurrences
        set status = 'suppressed', reason_code = coalesce(v_reval ->> 'reason_code', 'EXAM_INELIGIBLE')
        where id = v_occurrence.id;
        update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
        return true;
      end if;
    end if;
  else
    v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);
  end if;

  if not coalesce((v_policy->>'enabled')::boolean,false) then
    if v_occ_found then
      update public.communication_reminder_occurrences set status='suppressed', reason_code='REMINDER_DISABLED' where id=v_occurrence.id;
    end if;
    update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
    return true;
  end if;

  v_has_in_app := coalesce(v_policy->'channels','[]'::jsonb) ? 'in_app';
  v_has_external := coalesce(v_policy->'channels','[]'::jsonb)-'in_app'<>'[]'::jsonb;
  if v_has_external and not v_has_in_app then
    raise exception 'ACADEMIC_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode='0A000';
  end if;

  v_category:=case when v_event.event_type like 'attendance.%' then 'attendance' when v_event.event_type like 'exam.%' then 'exam' else 'academic' end;
  v_send_student := coalesce(v_policy->'recipients','[]'::jsonb) ? 'student';
  v_send_member := coalesce(v_policy->'recipients','[]'::jsonb) ? 'member';

  if not v_has_in_app
    or not coalesce((select (channels->>'in_app')::boolean from public.communication_settings where institute_id=v_event.institute_id),true)
    or not coalesce((select (categories->>v_category)::boolean from public.communication_settings where institute_id=v_event.institute_id),true)
    or (not v_send_student and not v_send_member) then
    if v_occ_found then
      update public.communication_reminder_occurrences set status='suppressed', reason_code='CHANNEL_OR_CATEGORY_DISABLED' where id=v_occurrence.id;
    end if;
    update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
    return true;
  end if;

  if v_event.event_type in ('attendance.absence_finalized','attendance.corrected') and v_send_student then
    if v_event.event_type='attendance.absence_finalized' then v_record_id:=v_event.aggregate_id;
    else select attendance_record_id into v_record_id from public.academic_attendance_events where institute_id=v_event.institute_id and id=v_event.aggregate_id; end if;
    select a.attendance_session_id,e.student_id,st.notification_preferences into v_session_id,v_student_id,v_prefs
      from public.academic_student_attendance a join public.academic_attendance_sessions s on s.institute_id=a.institute_id and s.id=a.attendance_session_id and s.status='finalized'
      join public.student_batch_assignments ba on ba.institute_id=a.institute_id and ba.id=a.batch_assignment_id
      join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
      join public.students st on st.institute_id=e.institute_id and st.id=e.student_id and st.status='active' and st.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_record_id
        and (s.lecture_id is null or exists(select 1 from public.academic_lectures l where l.institute_id=s.institute_id and l.id=s.lecture_id and l.status<>'cancelled'))
        and (v_event.event_type='attendance.corrected' or a.status='absent');
    if v_student_id is not null and private.recipient_allows_in_app(v_prefs, 'attendance') then
      if v_event.event_type='attendance.absence_finalized' then v_type:='attendance_absent'; v_title:='Absence recorded'; v_message:='An absence was recorded for a finalized attendance session.'; v_key:='attendance_absent:'||v_record_id::text||':'||(v_event.payload->>'revision');
      else v_type:='attendance_corrected'; v_title:='Attendance corrected'; v_message:='Your attendance record was corrected.'; v_key:='attendance_corrected:'||v_event.aggregate_id::text; end if;
      v_action_type:='academic_attendance'; v_action_id:=v_session_id;
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
      values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type',v_action_type,'resource_id',v_action_id,'action','view')) on conflict do nothing;
    end if;

  elsif v_event.event_type='academic.material_published' and v_send_student then
    if exists(select 1 from public.academic_materials m where m.institute_id=v_event.institute_id and m.id=v_event.aggregate_id and m.status='published' and mod(floor(extract(epoch from m.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) then
      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_material_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.course_id is not null and e.course_id=t.course_id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.material_id=v_event.aggregate_id
      loop
        v_key:='material_published:'||v_event.aggregate_id::text||':'||v_student_id::text;
        if private.recipient_allows_in_app(v_prefs, 'academic') then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          select v_event.institute_id,v_student_id,'academic_material_published',m.title,'New academic material is available.',v_key,jsonb_build_object('resource_type','academic_material','resource_id',m.id,'action','view')
          from public.academic_materials m where m.institute_id=v_event.institute_id and m.id=v_event.aggregate_id on conflict do nothing;
        end if;
      end loop;
    end if;

  elsif v_event.event_type in ('academic.assignment_published','academic.assignment_deadline_changed') and v_send_student then
    if exists(select 1 from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id and a.status in ('published','closed') and (v_event.event_type<>'academic.assignment_deadline_changed' or (case when a.due_at is null then 0 else mod(floor(extract(epoch from a.due_at)*1000)::bigint,2147483647) end)=(v_event.payload->>'revision')::bigint)) then
      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_assignment_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.enrollment_id is not null and t.enrollment_id=e.id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.assignment_id=v_event.aggregate_id
      loop
        if v_event.event_type='academic.assignment_published' then v_type:='assignment_published'; v_key:='assignment_published:'||v_event.aggregate_id::text||':'||v_student_id::text; v_message:='A new assignment is available.'; else v_type:='assignment_deadline_changed'; v_key:='assignment_deadline:'||v_event.aggregate_id::text||':'||coalesce((select a.due_at::text from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id),'none')||':'||v_student_id::text; v_message:='An assignment deadline has changed.'; end if;
        if private.recipient_allows_in_app(v_prefs, 'academic') then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          select v_event.institute_id,v_student_id,v_type,a.title,v_message,v_key,jsonb_build_object('resource_type','academic_assignment','resource_id',a.id,'action','view')
          from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id on conflict do nothing;
        end if;
      end loop;
    end if;

  elsif v_event.event_type='academic.assignment_evaluated' and v_send_student then
    select e.student_id, s.notification_preferences into v_student_id, v_prefs from public.academic_student_assignment_submissions sub join public.student_enrollments e on e.institute_id=sub.institute_id and e.id=sub.enrollment_id join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id and mod(floor(extract(epoch from sub.evaluated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint and sub.status in ('evaluated','returned');
    if v_student_id is not null and private.recipient_allows_in_app(v_prefs, 'academic') then
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
      select v_event.institute_id,v_student_id,'assignment_evaluated',a.title,'Assignment feedback is available.','assignment_evaluated:'||v_event.aggregate_id::text||':'||(select sub.evaluated_at::text from public.academic_student_assignment_submissions sub where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id),jsonb_build_object('resource_type','academic_assignment','resource_id',a.id,'action','view')
      from public.academic_student_assignment_submissions sub join public.academic_assignments a on a.institute_id=sub.institute_id and a.id=sub.assignment_id where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id on conflict do nothing;
    end if;

  elsif v_event.event_type like 'academic.lecture_%' then
    select * into v_lecture from public.academic_lectures where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and (v_event.event_type='academic.lecture_cancelled' and v_lecture.status='cancelled'
      or v_event.event_type='academic.lecture_rescheduled' and v_lecture.status<>'cancelled' and mod(floor(extract(epoch from v_lecture.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) then
      v_type:=case when v_event.event_type='academic.lecture_cancelled' then 'lecture_cancelled' else 'lecture_rescheduled' end;
      v_title:=coalesce(v_lecture.title,'Lecture schedule'); v_message:=case when v_type='lecture_cancelled' then 'A scheduled lecture has been cancelled.' else 'A lecture schedule has changed.' end;
      v_revision:=v_lecture.updated_at::text;

      if v_send_student then
        for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.student_batch_assignments ba join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
          join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where ba.institute_id=v_event.institute_id and ba.batch_id=v_lecture.batch_id and ba.start_date<=(v_lecture.starts_at at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(v_lecture.starts_at at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)
        loop
          v_key:=v_type||':'||v_lecture.id::text||':'||v_revision||':'||v_student_id::text;
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_lecture','resource_id',v_lecture.id,'action','view')) on conflict do nothing;
          end if;
        end loop;
      end if;

      if v_send_member then
        v_member_id := private.resolve_lecture_faculty_member(v_event.institute_id, v_lecture.professor_id, v_lecture.batch_id);
        if v_member_id is not null then
          select notification_preferences into v_prefs from public.institute_members where institute_id=v_event.institute_id and id=v_member_id;
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            v_key:=v_type||':'||v_lecture.id::text||':'||v_revision||':member:'||v_member_id::text;
            insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_member_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_lecture','resource_id',v_lecture.id,'action','view'))
            on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
          end if;
        end if;
      end if;
    end if;

  elsif v_event.event_type='academic.holiday_changed' then
    select * into v_holiday from public.academic_holidays where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and mod(floor(extract(epoch from v_holiday.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint then
      if v_send_student then
        for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.student_enrollments e join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where e.institute_id=v_event.institute_id and e.status in ('active','on_hold') and (v_holiday.branch_id is null or e.branch_id=v_holiday.branch_id)
        loop
          v_key:='holiday_changed:'||v_holiday.id::text||':'||v_holiday.updated_at::text||':'||v_student_id::text;
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_student_id,'holiday_changed','Holiday update: '||v_holiday.name,'The holiday schedule has been updated for '||v_holiday.name||'.',v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view')) on conflict do nothing;
          end if;
        end loop;
      end if;

      if v_send_member then
        for v_member_id, v_prefs in
          select distinct m.id, m.notification_preferences
          from private.resolve_holiday_faculty_members(v_event.institute_id, v_holiday.branch_id) as fid
          join public.institute_members m on m.institute_id=v_event.institute_id and m.id=fid and m.status='active'
        loop
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            v_key:='holiday_changed:'||v_holiday.id::text||':'||v_holiday.updated_at::text||':member:'||v_member_id::text;
            insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_member_id,'holiday_changed','Holiday update: '||v_holiday.name,'The holiday schedule has been updated for '||v_holiday.name||'.',v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view'))
            on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
          end if;
        end loop;
      end if;
    end if;

  elsif v_send_student then
    select * into v_exam from public.academic_exams where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    select timezone into v_tz from public.institutes where id=v_event.institute_id;
    if found and ((v_event.event_type='exam.scheduled' and v_exam.status='scheduled') or (v_event.event_type='exam.schedule_changed' and v_exam.status='scheduled' and mod(floor(extract(epoch from v_exam.scheduled_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) or (v_event.event_type='exam.cancelled' and v_exam.status='cancelled') or (v_event.event_type in ('exam.results_published','exam.results_corrected') and v_exam.results_published_at is not null) or (v_event.event_type='exam.approaching' and v_exam.status='scheduled')) then
      select coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id=v_exam.institute_id and s.exam_id=v_exam.id), v_exam.scheduled_at) into v_exam_start;
      v_type:=case v_event.event_type when 'exam.scheduled' then 'exam_scheduled' when 'exam.schedule_changed' then 'exam_schedule_changed' when 'exam.cancelled' then 'exam_cancelled' when 'exam.results_published' then 'results_published' when 'exam.results_corrected' then 'results_corrected' else 'exam_reminder' end;
      v_title:=v_exam.name;
      v_message:=case v_type
        when 'results_published' then 'Official examination results are available.'
        when 'results_corrected' then 'A published examination result was corrected.'
        when 'exam_cancelled' then 'An examination has been cancelled.'
        when 'exam_schedule_changed' then 'An examination schedule has changed.'
        when 'exam_reminder' then
          case when v_exam_start is not null and v_tz is not null
            then 'Reminder: ' || v_exam.name || ' is scheduled for ' || to_char(v_exam_start at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' (' || v_tz || ').'
            else 'An examination is approaching.'
          end
        else 'An examination has been scheduled.'
      end;

      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_student_exam_results r join public.academic_exam_subjects sub on sub.institute_id=r.institute_id and sub.id=r.exam_subject_id
        join public.student_enrollments e on e.institute_id=r.institute_id and e.id=r.enrollment_id
        join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
        where r.institute_id=v_event.institute_id and sub.exam_id=v_exam.id
          and (
            (v_event.event_type in ('exam.results_published','exam.results_corrected') and e.status <> 'cancelled')
            or (v_event.event_type not in ('exam.results_published','exam.results_corrected') and e.status in ('active','on_hold'))
          )
          and (v_event.event_type<>'exam.results_corrected' or r.id=(select er.result_id from public.academic_exam_result_events er where er.institute_id=v_event.institute_id and er.id=v_event.aggregate_id))
      loop
        if v_event.event_type='exam.scheduled' then v_key:='exam_published:'||v_exam.id::text||':'||v_student_id::text;
        elsif v_event.event_type='exam.results_published' then v_key:='exam_results_published:'||v_exam.id::text||':'||v_student_id::text;
        elsif v_event.event_type='exam.results_corrected' then v_key:='exam_results_corrected:'||v_event.aggregate_id::text||':'||v_student_id::text;
        elsif v_event.event_type='exam.schedule_changed' then v_key:='exam_schedule_changed:'||v_exam.id::text||':'||coalesce(v_exam.scheduled_at::text,'none')||':'||v_student_id::text;
        elsif v_event.event_type='exam.cancelled' then v_key:='exam_cancelled:'||v_exam.id::text||':'||coalesce(v_exam.scheduled_at::text,'none')||':'||v_student_id::text;
        else v_key:='exam_reminder:'||v_event.id::text||':'||v_student_id::text; end if;
        if private.recipient_allows_in_app(v_prefs, 'exam') then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_exam','resource_id',v_exam.id,'action','view')) on conflict do nothing;
          v_dispatched_count := v_dispatched_count + 1;
        end if;
      end loop;

      if v_occ_found then
        if v_dispatched_count > 0 then
          update public.communication_reminder_occurrences
          set status='dispatched',
              reason_code=case when v_has_external then 'DISPATCHED_IN_APP_ONLY' else 'DISPATCHED_IN_APP' end
          where id=v_occurrence.id;
        else
          update public.communication_reminder_occurrences
          set status='suppressed', reason_code='RECIPIENT_UNAVAILABLE'
          where id=v_occurrence.id;
        end if;
      end if;
    elsif v_occ_found then
      update public.communication_reminder_occurrences
      set status='suppressed', reason_code='EXAM_NOT_SCHEDULED'
      where id=v_occurrence.id;
    end if;
  end if;

  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id and status='processing' and locked_by=p_worker_id and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end;
$$;
revoke all on function public.service_handle_academic_communication_event(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.service_handle_academic_communication_event(uuid,text,bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 9. Idempotent baseline system template for exam.approaching (in_app)
-- ----------------------------------------------------------------------------

insert into public.communication_templates (
  ownership_model, institute_id, template_key, event_type, category, channel, language,
  name, subject, content, variable_schema, mandatory_variables,
  version_number, status, allow_customization, activated_at
) values (
  'system', null, 'exam.approaching', 'exam.approaching', 'exam', 'in_app', 'en',
  'Examination Reminder', 'Exam Reminder',
  '{"title":"{{exam_name}}","message":"Reminder: {{exam_name}} is scheduled for {{exam_date}}."}'::jsonb,
  '["exam_name","exam_date"]'::jsonb, '["exam_name","exam_date"]'::jsonb, 1, 'active', true, now()
) on conflict do nothing;
