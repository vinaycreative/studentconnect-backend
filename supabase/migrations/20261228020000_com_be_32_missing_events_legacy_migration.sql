-- COM-BE-32 — Missing Business Events & Legacy Notification Integration
--
-- Migrates the 4 remaining legacy direct-insert notification triggers into the
-- centralized transactional outbox & effective policy engine:
--   - trg_sp_be19_fee_agreement_notification  -> fees.agreement_available
--   - trg_sp_be19_installment_notification    -> fees.installment_due_date_changed
--   - trg_sp_be19_ranking_notification        -> ranking.published
--   - trg_sp_be19_reward_notification         -> reward.status_changed
--
-- Extends academic.holiday_changed to cover:
--   - HOLIDAY_DECLARED (INSERT)
--   - HOLIDAY_UPDATED (UPDATE of name/dates/branch_id)
--   - HOLIDAY_SCOPE_REMOVED (UPDATE changing branch_id away from previous scope)
--   - HOLIDAY_DELETED (DELETE, preserving branch scope in immutable event key)
--
-- Intentionally leaves auth.member_invitation_issued producer unset because
-- create_institute_member_invitation forbids auth_id IS NOT NULL (unlinked
-- invitees cannot authenticate to read in-app notifications before accepting);
-- invitation emails remain independent of communication settings & credits.
--
-- Preserves all COM-BE-27/28/29/30/31 behavior, event keys, and action_data.

-- ----------------------------------------------------------------------------
-- 1. Extend default in-app policy registry with the 4 migrated business events
-- ----------------------------------------------------------------------------

create or replace function private.default_in_app_event_policy(p_event_type text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_event_type in (
      'enquiry.created',
      'enquiry.assigned',
      'website.publication_changed',
      'communication.purchase_confirmed'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('member'), 'channels', jsonb_build_array('in_app'))
    when p_event_type in (
      'academic.lecture_rescheduled',
      'academic.lecture_cancelled',
      'academic.holiday_changed'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('student', 'member'), 'channels', jsonb_build_array('in_app'))
    when p_event_type in (
      'student.admission_confirmed',
      'student.batch_assignment_changed',
      'fees.agreement_available',
      'fees.installment_due_date_changed',
      'fees.payment_confirmed',
      'fees.receipt_available',
      'fees.adjustment_applied',
      'fees.refund_processed',
      'attendance.absence_finalized',
      'attendance.corrected',
      'academic.material_published',
      'academic.assignment_published',
      'academic.assignment_deadline_changed',
      'academic.assignment_evaluated',
      'exam.scheduled',
      'exam.schedule_changed',
      'exam.cancelled',
      'exam.results_published',
      'exam.results_corrected',
      'ranking.published',
      'reward.status_changed'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('student'), 'channels', jsonb_build_array('in_app'))
    else null
  end;
$$;

revoke all on function private.default_in_app_event_policy(text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Fee outbox producer: migrate fee agreement & installment due-date triggers
-- ----------------------------------------------------------------------------

create or replace function private.emit_fee_communication_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_type text;
  v_aggregate_type text;
  v_payload jsonb := jsonb_build_object('source', 'api');
  v_idempotency_key text;
  v_revision bigint;
begin
  if tg_table_name = 'student_fee_agreements' then
    if tg_op <> 'INSERT' then return new; end if;
    v_event_type := 'fees.agreement_available';
    v_aggregate_type := 'student_fee_agreement';
    v_idempotency_key := 'fees.agreement_available:' || new.id::text;
  elsif tg_table_name = 'student_fee_installments' then
    if tg_op <> 'UPDATE'
       or old.due_date is not distinct from new.due_date
       or new.superseded_at is not null then
      return new;
    end if;
    v_event_type := 'fees.installment_due_date_changed';
    v_aggregate_type := 'student_fee_installment';
    v_revision := greatest(mod(floor(extract(epoch from clock_timestamp()) * 1000)::bigint, 2147483647), 1);
    v_payload := jsonb_build_object('source', 'api', 'revision', v_revision);
    v_idempotency_key := 'fees.installment_due_date_changed:' || new.id::text || ':' || new.due_date::text;
  elsif tg_table_name = 'student_fee_payments' then
    if new.status <> 'recorded' or (tg_op = 'UPDATE' and old.status = 'recorded') then return new; end if;
    v_event_type := 'fees.payment_confirmed';
    v_aggregate_type := 'student_fee_payment';
    v_idempotency_key := v_event_type || ':' || new.id::text;
  elsif tg_table_name = 'student_fee_receipts' then
    if new.voided_at is not null then return new; end if;
    v_event_type := 'fees.receipt_available';
    v_aggregate_type := 'student_fee_receipt';
    v_idempotency_key := v_event_type || ':' || new.id::text;
  elsif tg_table_name = 'student_fee_adjustments' then
    v_event_type := 'fees.adjustment_applied';
    v_aggregate_type := 'student_fee_adjustment';
    v_idempotency_key := v_event_type || ':' || new.id::text;
  elsif tg_table_name = 'student_fee_refunds' then
    v_event_type := 'fees.refund_processed';
    v_aggregate_type := 'student_fee_refund';
    v_idempotency_key := v_event_type || ':' || new.id::text;
  else
    return new;
  end if;

  perform private.enqueue_shared_outbox_event(
    new.institute_id, v_event_type, v_aggregate_type, new.id, 1,
    v_payload, v_idempotency_key, transaction_timestamp()
  );
  return new;
end;
$$;

revoke all on function private.emit_fee_communication_event() from public, anon, authenticated;

drop trigger if exists trg_sp_be19_fee_agreement_notification on public.student_fee_agreements;
drop trigger if exists trg_sp_be19_installment_notification on public.student_fee_installments;
drop trigger if exists trg_com_be32_fee_agreement_outbox on public.student_fee_agreements;
drop trigger if exists trg_com_be32_installment_due_date_outbox on public.student_fee_installments;

create trigger trg_com_be32_fee_agreement_outbox
  after insert on public.student_fee_agreements
  for each row execute function private.emit_fee_communication_event();

create trigger trg_com_be32_installment_due_date_outbox
  after update of due_date on public.student_fee_installments
  for each row execute function private.emit_fee_communication_event();

-- ----------------------------------------------------------------------------
-- 3. Extend fee communication handler with agreement & installment due-date
--    (preserves all COM-BE-20 and COM-BE-30 behavior verbatim)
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
     or v_event.event_type not in (
       'fees.agreement_available','fees.installment_due_date_changed',
       'fees.payment_confirmed','fees.receipt_available',
       'fees.adjustment_applied','fees.refund_processed',
       'fees.installment_reminder_due'
     )
     or v_event.event_version <> 1 or v_event.locked_by <> p_worker_id
     or (v_event.event_type = 'fees.agreement_available' and v_event.aggregate_type <> 'student_fee_agreement')
     or (v_event.event_type = 'fees.installment_due_date_changed' and v_event.aggregate_type <> 'student_fee_installment')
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

    if v_event.event_type = 'fees.agreement_available' then
      select id into v_agreement_id from public.student_fee_agreements
      where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      v_type := 'fee_agreement_available';
      v_title := 'Fee agreement available';
      v_message := 'Your fee agreement is available.';
      v_event_key := 'fee_agreement:' || v_event.aggregate_id::text;
    elsif v_event.event_type = 'fees.installment_due_date_changed' then
      select * into v_installment from public.student_fee_installments
      where institute_id = v_event.institute_id and id = v_event.aggregate_id;
      if found and v_installment.superseded_at is null then
        v_agreement_id := v_installment.fee_agreement_id;
        v_type := 'installment_due_date_changed';
        v_title := 'Installment due date changed';
        v_message := 'Your fee installment due date has been updated to ' || v_installment.due_date::text || '.';
        v_event_key := 'installment_due:' || v_installment.id::text || ':' || v_installment.due_date::text;
      else
        -- Superseded/missing installment: ack cleanly without sending stale notice.
        update public.shared_outbox_events set status = 'processed', locked_by = null, locked_until = null, processed_at = clock_timestamp(), last_error = null
        where id = p_event_id and status = 'processing' and locked_by = p_worker_id and fencing_token = p_fencing_token and locked_until > clock_timestamp();
        return found;
      end if;
    elsif v_event.event_type = 'fees.payment_confirmed' then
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
-- 4. Academic outbox producer: add holiday DELETE + scope-removal, ranking,
--    and reward events (preserving all COM-BE-21 branches verbatim)
-- ----------------------------------------------------------------------------

create or replace function private.emit_academic_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text;
  v_revision bigint;
  v_key text;
  v_payload jsonb;
  v_rec public.academic_student_attendance%rowtype;
  v_micros bigint;
begin
  if tg_table_name = 'academic_materials' then
    if new.status <> 'published' or (tg_op = 'UPDATE' and old.status = 'published') then return new; end if;
    v_type := 'academic.material_published';
    v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_material', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision), v_type || ':' || new.id::text || ':' || v_revision, new.updated_at);
    return new;
  elsif tg_table_name = 'academic_assignments' then
    if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
      v_type := 'academic.assignment_published';
      v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    elsif tg_op = 'UPDATE' and old.due_at is distinct from new.due_at and new.status in ('published', 'closed') then
      v_type := 'academic.assignment_deadline_changed';
      v_revision := case when new.due_at is null then 0 else mod(floor(extract(epoch from new.due_at) * 1000)::bigint, 2147483647) end;
    else return new; end if;
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_assignment', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      v_type || ':' || new.id::text || ':' || mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647), new.updated_at);
    return new;
  elsif tg_table_name = 'academic_student_assignment_submissions' then
    if tg_op <> 'UPDATE' or old.evaluated_at is not null or new.evaluated_at is null or new.status not in ('evaluated', 'returned') then return new; end if;
    v_revision := mod(floor(extract(epoch from new.evaluated_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, 'academic.assignment_evaluated', 'academic_assignment_submission', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      'academic.assignment_evaluated:' || new.id::text || ':' || v_revision::text, new.evaluated_at);
    return new;
  elsif tg_table_name = 'academic_attendance_sessions' then
    if tg_op <> 'UPDATE' or old.status = 'finalized' or new.status <> 'finalized' then return new; end if;
    for v_rec in select a.* from public.academic_student_attendance a
      where a.institute_id = new.institute_id and a.attendance_session_id = new.id and a.status = 'absent'
    loop
      if new.lecture_id is null or exists(select 1 from public.academic_lectures l where l.institute_id = new.institute_id and l.id = new.lecture_id and l.status <> 'cancelled') then
        perform private.enqueue_shared_outbox_event(new.institute_id, 'attendance.absence_finalized', 'academic_student_attendance', v_rec.id, 1,
          jsonb_build_object('source', 'system', 'revision', mod(floor(extract(epoch from new.finalized_at) * 1000)::bigint, 2147483647)),
          'attendance.absence_finalized:' || v_rec.id::text || ':' || mod(floor(extract(epoch from new.finalized_at) * 1000)::bigint, 2147483647), new.finalized_at);
      end if;
    end loop;
    return new;
  elsif tg_table_name = 'academic_attendance_events' then
    if new.event_type <> 'student_corrected' or new.attendance_record_id is null then return new; end if;
    v_revision := mod(floor(extract(epoch from new.created_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, 'attendance.corrected', 'academic_attendance_event', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      'attendance.corrected:' || new.id::text || ':' || v_revision::text, new.created_at);
    return new;
  elsif tg_table_name = 'academic_lectures' then
    if tg_op <> 'UPDATE' then return new; end if;
    if old.status is distinct from new.status and new.status = 'cancelled' then v_type := 'academic.lecture_cancelled';
    elsif old.starts_at is distinct from new.starts_at or old.ends_at is distinct from new.ends_at then v_type := 'academic.lecture_rescheduled';
    else return new; end if;
    v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    v_key := v_type || ':' || new.id::text || ':' || mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    v_payload := jsonb_build_object('source', 'system', 'revision', v_revision);
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_lecture', new.id, 1, v_payload, v_key, new.updated_at);
    return new;
  elsif tg_table_name = 'academic_holidays' then
    v_micros := floor(extract(epoch from clock_timestamp()) * 1000000)::bigint;
    if tg_op = 'DELETE' then
      v_revision := greatest(mod(v_micros, 2147483647), 1);
      perform private.enqueue_shared_outbox_event(
        old.institute_id, 'academic.holiday_changed', 'academic_holiday', old.id, 1,
        jsonb_build_object('source', 'system', 'revision', v_revision, 'reason_code', 'HOLIDAY_DELETED'),
        'academic.holiday_deleted:' || old.id::text || ':' || coalesce(old.branch_id::text, 'all') || ':' || v_micros::text,
        transaction_timestamp()
      );
      return old;
    end if;
    if tg_op = 'UPDATE'
       and old.branch_id is not distinct from new.branch_id
       and old.name is not distinct from new.name
       and old.start_date is not distinct from new.start_date
       and old.end_date is not distinct from new.end_date then
      return new;
    end if;
    v_revision := mod(floor(extract(epoch from new.updated_at) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(
      new.institute_id, 'academic.holiday_changed', 'academic_holiday', new.id, 1,
      jsonb_build_object(
        'source', 'system',
        'revision', v_revision,
        'reason_code', case when tg_op = 'INSERT' then 'HOLIDAY_DECLARED' else 'HOLIDAY_UPDATED' end
      ),
      'academic.holiday_changed:' || new.id::text || ':' || v_revision::text,
      new.updated_at
    );
    -- When branch scope narrows or moves, also notify previously affected recipients.
    if tg_op = 'UPDATE'
       and old.branch_id is distinct from new.branch_id
       and new.branch_id is not null then
      perform private.enqueue_shared_outbox_event(
        old.institute_id, 'academic.holiday_changed', 'academic_holiday', old.id, 1,
        jsonb_build_object('source', 'system', 'revision', greatest(mod(v_micros, 2147483647), 1), 'reason_code', 'HOLIDAY_SCOPE_REMOVED'),
        'academic.holiday_scope_removed:' || old.id::text || ':' || coalesce(old.branch_id::text, 'all') || ':' || new.branch_id::text || ':' || v_micros::text,
        transaction_timestamp()
      );
    end if;
    return new;
  elsif tg_table_name = 'academic_exam_ranking_entries' then
    if tg_op <> 'INSERT' then return new; end if;
    perform private.enqueue_shared_outbox_event(
      new.institute_id, 'ranking.published', 'academic_exam_ranking', new.ranking_id, 1,
      jsonb_build_object('source', 'system'),
      'ranking.published:' || new.ranking_id::text,
      transaction_timestamp()
    );
    return new;
  elsif tg_table_name = 'academic_exam_reward_awards' then
    if tg_op <> 'UPDATE'
       or new.status not in ('confirmed', 'distributed')
       or old.status is not distinct from new.status then
      return new;
    end if;
    v_revision := case new.status when 'confirmed' then 1 else 2 end;
    perform private.enqueue_shared_outbox_event(
      new.institute_id, 'reward.status_changed', 'academic_exam_reward_award', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision),
      'reward.status_changed:' || new.id::text || ':' || new.status,
      transaction_timestamp()
    );
    return new;
  elsif tg_table_name = 'academic_exam_result_events' then
    if new.event_type <> 'corrected' or new.result_id is null or not exists(select 1 from public.academic_exams e where e.institute_id = new.institute_id and e.id = new.exam_id and e.results_published_at is not null) then return new; end if;
    perform private.enqueue_shared_outbox_event(new.institute_id, 'exam.results_corrected', 'academic_exam_result_event', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', mod(floor(extract(epoch from new.created_at) * 1000)::bigint, 2147483647)),
      'exam.results_corrected:' || new.id::text, new.created_at);
    return new;
  elsif tg_table_name = 'academic_exams' then
    if tg_op <> 'UPDATE' then return new; end if;
    if old.status is distinct from new.status and new.status = 'scheduled' then v_type := 'exam.scheduled'; v_revision := case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at) * 1000)::bigint, 2147483647) end;
    elsif old.status = 'scheduled' and old.scheduled_at is distinct from new.scheduled_at and new.status = 'scheduled' then v_type := 'exam.schedule_changed'; v_revision := case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at) * 1000)::bigint, 2147483647) end;
    elsif old.status is distinct from new.status and new.status = 'cancelled' then v_type := 'exam.cancelled'; v_revision := case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at) * 1000)::bigint, 2147483647) end;
    elsif old.results_published_at is null and new.results_published_at is not null then v_type := 'exam.results_published'; v_revision := mod(floor(extract(epoch from new.results_published_at) * 1000)::bigint, 2147483647);
    else return new; end if;
    v_key := v_type || ':' || new.id::text || ':' || mod(floor(extract(epoch from coalesce(new.results_published_at, new.scheduled_at, new.updated_at)) * 1000)::bigint, 2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id, v_type, 'academic_exam', new.id, 1,
      jsonb_build_object('source', 'system', 'revision', v_revision), v_key, new.updated_at);
    return new;
  end if;
  return new;
end;
$$;

revoke all on function private.emit_academic_event() from public, anon, authenticated;

drop trigger if exists trg_com_be21_holiday_outbox on public.academic_holidays;
create trigger trg_com_be21_holiday_outbox
  after insert or update or delete on public.academic_holidays
  for each row execute function private.emit_academic_event();

drop trigger if exists trg_sp_be19_ranking_notification on public.academic_exam_ranking_entries;
drop trigger if exists trg_com_be32_ranking_outbox on public.academic_exam_ranking_entries;
create trigger trg_com_be32_ranking_outbox
  after insert on public.academic_exam_ranking_entries
  for each row execute function private.emit_academic_event();

drop trigger if exists trg_sp_be19_reward_notification on public.academic_exam_reward_awards;
drop trigger if exists trg_com_be32_reward_outbox on public.academic_exam_reward_awards;
create trigger trg_com_be32_reward_outbox
  after update of status on public.academic_exam_reward_awards
  for each row execute function private.emit_academic_event();

-- ----------------------------------------------------------------------------
-- 5. Extend academic/exam handler with holiday delete/scope-removal,
--    ranking.published, and reward.status_changed
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_academic_communication_event(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype; v_policy jsonb; v_student_id uuid; v_member_id uuid; v_record_id uuid; v_session_id uuid;
  v_lecture public.academic_lectures%rowtype; v_exam public.academic_exams%rowtype; v_holiday public.academic_holidays%rowtype;
  v_assignment public.academic_assignments%rowtype; v_subject_name text;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_occ_found boolean := false;
  v_reval jsonb;
  v_tz text;
  v_exam_start timestamptz;
  v_dispatched_count integer := 0;
  v_eligible_roster_count integer := 0;
  v_pending_submission_count integer := 0;
  v_prefs jsonb;
  v_has_in_app boolean := false; v_has_external boolean := false;
  v_send_student boolean := false; v_send_member boolean := false;
  v_type text; v_title text; v_message text; v_key text; v_action_type text; v_action_id uuid; v_revision text; v_category text;
  v_reason_code text;
  v_branch_token text;
  v_old_branch_id uuid;
  v_new_branch_id uuid;
  v_award public.academic_exam_reward_awards%rowtype;
  v_reward public.academic_exam_rewards%rowtype;
  v_ranking public.academic_exam_rankings%rowtype;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.event_version<>1 or v_event.locked_by<>p_worker_id
    or v_event.fencing_token<>p_fencing_token or v_event.locked_until<=clock_timestamp()
    or v_event.event_type not in (
      'attendance.absence_finalized','attendance.corrected',
      'academic.lecture_rescheduled','academic.lecture_cancelled','academic.holiday_changed',
      'academic.material_published','academic.assignment_published','academic.assignment_approaching',
      'academic.assignment_deadline_changed','academic.assignment_evaluated',
      'exam.scheduled','exam.approaching','exam.schedule_changed','exam.cancelled',
      'exam.results_published','exam.results_corrected',
      'ranking.published','reward.status_changed'
    ) then return false; end if;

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
  elsif v_event.event_type = 'academic.assignment_approaching' then
    v_policy := private.effective_reminder_policy(v_event.institute_id, 'assignment_deadline');
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id = v_event.institute_id
      and o.occurrence_key = substring(v_event.idempotency_key from '^assignment_reminder:(.*)$')
      and o.resource_id = v_event.aggregate_id
      and o.status = 'queued'
    for update;
    v_occ_found := found;
    if v_occ_found then
      v_reval := public.service_revalidate_assignment_reminder(
        v_occurrence.institute_id, v_occurrence.resource_id,
        v_occurrence.deadline_revision, v_occurrence.interval_key, v_occurrence.scheduled_for
      );
      if coalesce((v_reval ->> 'relevant')::boolean, false) is not true then
        update public.communication_reminder_occurrences
        set status = 'suppressed', reason_code = coalesce(v_reval ->> 'reason_code', 'ASSIGNMENT_INELIGIBLE')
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

  v_category := case
    when v_event.event_type like 'attendance.%' then 'attendance'
    when v_event.event_type like 'exam.%' or v_event.event_type in ('ranking.published', 'reward.status_changed') then 'exam'
    else 'academic'
  end;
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

  if v_event.event_type = 'ranking.published' and v_send_student then
    select r.* into v_ranking
    from public.academic_exam_rankings r
    join public.academic_exams x
      on x.institute_id = r.institute_id and x.id = r.exam_id
     and x.purpose <> 'practice' and x.results_published_at is not null and x.status = 'completed'
    where r.institute_id = v_event.institute_id
      and r.id = v_event.aggregate_id
      and r.status = 'finalized';

    if found then
      select * into v_exam from public.academic_exams
      where institute_id = v_ranking.institute_id and id = v_ranking.exam_id;
      for v_student_id, v_prefs in
        select distinct e.student_id, s.notification_preferences
        from public.academic_exam_ranking_entries re
        join public.student_enrollments e
          on e.institute_id = re.institute_id and e.id = re.enrollment_id
        join public.students s
          on s.institute_id = e.institute_id and s.id = e.student_id
         and s.status = 'active' and s.auth_id is not null
        where re.institute_id = v_ranking.institute_id
          and re.ranking_id = v_ranking.id
          and re.student_id = e.student_id
      loop
        if private.recipient_allows_in_app(v_prefs, 'exam') then
          insert into public.institute_notifications(
            institute_id, student_id, notification_type, title, message, event_key, action_data
          ) values (
            v_event.institute_id, v_student_id, 'ranking_published', v_exam.name,
            'An examination ranking is available.',
            'ranking_published:' || v_ranking.id::text || ':' || v_student_id::text,
            jsonb_build_object('resource_type', 'academic_exam', 'resource_id', v_exam.id, 'action', 'view')
          ) on conflict do nothing;
        end if;
      end loop;
    end if;

  elsif v_event.event_type = 'reward.status_changed' and v_send_student then
    select * into v_award
    from public.academic_exam_reward_awards
    where institute_id = v_event.institute_id and id = v_event.aggregate_id;

    if found and v_award.status in ('confirmed', 'distributed') then
      select rw.* into v_reward
      from public.academic_exam_rewards rw
      join public.academic_exams x
        on x.institute_id = rw.institute_id and x.id = rw.exam_id
       and x.purpose <> 'practice' and x.results_published_at is not null
      where rw.institute_id = v_award.institute_id
        and rw.id = v_award.reward_id
        and rw.status = 'published';

      if found then
        select re.student_id, s.notification_preferences into v_student_id, v_prefs
        from public.academic_exam_ranking_entries re
        join public.students s
          on s.institute_id = re.institute_id and s.id = re.student_id
         and s.status = 'active' and s.auth_id is not null
        where re.institute_id = v_award.institute_id
          and re.ranking_id = v_award.ranking_id
          and re.id = v_award.ranking_entry_id;

        if v_student_id is not null and private.recipient_allows_in_app(v_prefs, 'exam') then
          insert into public.institute_notifications(
            institute_id, student_id, notification_type, title, message, event_key, action_data
          ) values (
            v_event.institute_id, v_student_id, 'reward_updated', v_reward.name,
            'Your examination reward status has been updated.',
            'reward_status:' || v_award.id::text || ':' || v_award.status,
            jsonb_build_object('resource_type', 'academic_exam_reward', 'resource_id', v_reward.id, 'action', 'view')
          ) on conflict do nothing;
        end if;
      end if;
    end if;

  elsif v_event.event_type = 'academic.assignment_approaching' and v_send_student then
    select * into v_assignment from public.academic_assignments where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    select timezone into v_tz from public.institutes where id=v_event.institute_id;
    if found and v_assignment.status = 'published' and v_assignment.due_at is not null then
      if v_assignment.subject_id is not null then
        select s.name into v_subject_name from public.academic_subjects s where s.institute_id=v_assignment.institute_id and s.id=v_assignment.subject_id;
      end if;
      v_title := case when v_occ_found and v_occurrence.interval_key = 'before_24h' then 'Assignment due tomorrow' else 'Assignment deadline reminder' end;
      v_message := v_assignment.title
        || case when v_subject_name is not null and btrim(v_subject_name) <> '' then ' (' || btrim(v_subject_name) || ')' else '' end
        || ' is due on ' || to_char(v_assignment.due_at at time zone v_tz, 'YYYY-MM-DD HH24:MI') || ' (' || v_tz || '). Submit your assignment before the deadline.';

      for v_student_id, v_prefs in
        select distinct e.student_id, s.notification_preferences
        from public.academic_assignment_targets t
        join public.student_enrollments e
          on e.institute_id = t.institute_id
         and e.status in ('active', 'on_hold')
         and (
           (t.enrollment_id is not null and t.enrollment_id = e.id)
           or (
             t.batch_id is not null
             and exists (
               select 1 from public.student_batch_assignments ba
               where ba.institute_id = e.institute_id
                 and ba.enrollment_id = e.id
                 and ba.batch_id = t.batch_id
                 and ba.start_date <= (clock_timestamp() at time zone v_tz)::date
                 and (ba.end_date is null or ba.end_date >= (clock_timestamp() at time zone v_tz)::date)
             )
           )
         )
        join public.students s on s.institute_id = e.institute_id and s.id = e.student_id and s.status = 'active'
        where t.institute_id = v_event.institute_id and t.assignment_id = v_assignment.id
          and not exists (
            select 1 from public.academic_student_assignment_submissions sub
            where sub.institute_id = v_assignment.institute_id
              and sub.assignment_id = v_assignment.id
              and sub.enrollment_id = e.id
              and sub.status in ('submitted', 'evaluated')
          )
      loop
        v_pending_submission_count := v_pending_submission_count + 1;
        if exists (select 1 from public.students st where st.institute_id = v_event.institute_id and st.id = v_student_id and st.auth_id is not null)
           and private.recipient_allows_in_app(v_prefs, 'academic') then
          v_key := 'assignment_deadline:' || v_event.id::text || ':' || v_student_id::text;
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
          values(v_event.institute_id,v_student_id,'assignment_deadline_reminder',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_assignment','resource_id',v_assignment.id,'action','view'))
          on conflict do nothing;
          v_dispatched_count := v_dispatched_count + 1;
        end if;
      end loop;

      if v_occ_found then
        if v_dispatched_count > 0 then
          update public.communication_reminder_occurrences
          set status='dispatched',
              reason_code=case when v_has_external then 'DISPATCHED_IN_APP_ONLY' else 'DISPATCHED_IN_APP' end
          where id=v_occurrence.id;
        elsif v_pending_submission_count = 0 then
          select count(*) into v_eligible_roster_count
          from public.academic_assignment_targets t
          join public.student_enrollments e on e.institute_id = t.institute_id and e.status in ('active','on_hold')
            and (
              (t.enrollment_id is not null and t.enrollment_id = e.id)
              or (t.batch_id is not null and exists (
                select 1 from public.student_batch_assignments ba
                where ba.institute_id = e.institute_id and ba.enrollment_id = e.id and ba.batch_id = t.batch_id
                  and ba.start_date <= (clock_timestamp() at time zone v_tz)::date
                  and (ba.end_date is null or ba.end_date >= (clock_timestamp() at time zone v_tz)::date)
              ))
            )
          where t.institute_id = v_event.institute_id and t.assignment_id = v_assignment.id;
          update public.communication_reminder_occurrences
          set status='suppressed',
              reason_code=case when v_eligible_roster_count > 0 then 'ALL_SUBMITTED' else 'RECIPIENT_UNAVAILABLE' end
          where id=v_occurrence.id;
        else
          update public.communication_reminder_occurrences
          set status='suppressed', reason_code='RECIPIENT_UNAVAILABLE'
          where id=v_occurrence.id;
        end if;
      end if;
    elsif v_occ_found then
      update public.communication_reminder_occurrences
      set status='suppressed', reason_code='ASSIGNMENT_NOT_PUBLISHED'
      where id=v_occurrence.id;
    end if;

  elsif v_event.event_type in ('attendance.absence_finalized','attendance.corrected') and v_send_student then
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
    v_reason_code := v_event.payload ->> 'reason_code';

    if v_reason_code in ('HOLIDAY_DELETED', 'HOLIDAY_SCOPE_REMOVED') then
      v_branch_token := split_part(v_event.idempotency_key, ':', 3);
      v_old_branch_id := case when v_branch_token = 'all' or v_branch_token = '' then null else v_branch_token::uuid end;
      v_new_branch_id := case
        when v_reason_code = 'HOLIDAY_SCOPE_REMOVED'
          then nullif(split_part(v_event.idempotency_key, ':', 4), '')::uuid
        else null
      end;
      v_title := case when v_reason_code = 'HOLIDAY_DELETED' then 'Holiday cancelled' else 'Holiday schedule updated' end;
      v_message := case
        when v_reason_code = 'HOLIDAY_DELETED' then 'A scheduled holiday has been removed from your calendar.'
        else 'A holiday no longer applies to your branch schedule.'
      end;

      if v_send_student then
        for v_student_id, v_prefs in
          select distinct e.student_id, s.notification_preferences
          from public.student_enrollments e
          join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where e.institute_id=v_event.institute_id
            and e.status in ('active','on_hold')
            and (v_old_branch_id is null or e.branch_id = v_old_branch_id)
            and (v_new_branch_id is null or e.branch_id is distinct from v_new_branch_id)
        loop
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            v_key := case when v_reason_code = 'HOLIDAY_DELETED' then 'holiday_deleted:' else 'holiday_scope_removed:' end
              || v_event.id::text || ':' || v_student_id::text;
            insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_student_id,'holiday_changed',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_event.aggregate_id,'action','view'))
            on conflict do nothing;
          end if;
        end loop;
      end if;

      if v_send_member then
        for v_member_id, v_prefs in
          select distinct m.id, m.notification_preferences
          from private.resolve_holiday_faculty_members(v_event.institute_id, v_old_branch_id) as fid
          join public.institute_members m on m.institute_id=v_event.institute_id and m.id=fid and m.status='active'
          where v_new_branch_id is null
            or not exists (
              select 1 from private.resolve_holiday_faculty_members(v_event.institute_id, v_new_branch_id) as nfid
              where nfid = fid
            )
        loop
          if private.recipient_allows_in_app(v_prefs, 'academic') then
            v_key := case when v_reason_code = 'HOLIDAY_DELETED' then 'holiday_deleted:' else 'holiday_scope_removed:' end
              || v_event.id::text || ':member:' || v_member_id::text;
            insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
            values(v_event.institute_id,v_member_id,'holiday_changed',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_event.aggregate_id,'action','view'))
            on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
          end if;
        end loop;
      end if;
    else
      select * into v_holiday from public.academic_holidays where institute_id=v_event.institute_id and id=v_event.aggregate_id;
      if found and mod(floor(extract(epoch from v_holiday.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint then
        v_title := case when v_reason_code = 'HOLIDAY_DECLARED' then 'Holiday declared: ' || v_holiday.name else 'Holiday update: ' || v_holiday.name end;
        v_message := case
          when v_reason_code = 'HOLIDAY_DECLARED'
            then v_holiday.name || ' has been declared from ' || v_holiday.start_date::text || ' to ' || v_holiday.end_date::text || '.'
          else 'The holiday schedule has been updated for ' || v_holiday.name || ' (' || v_holiday.start_date::text || ' to ' || v_holiday.end_date::text || ').'
        end;

        if v_send_student then
          for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.student_enrollments e join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
            where e.institute_id=v_event.institute_id and e.status in ('active','on_hold') and (v_holiday.branch_id is null or e.branch_id=v_holiday.branch_id)
          loop
            v_key:='holiday_changed:'||v_holiday.id::text||':'||v_holiday.updated_at::text||':'||v_student_id::text;
            if private.recipient_allows_in_app(v_prefs, 'academic') then
              insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
              values(v_event.institute_id,v_student_id,'holiday_changed',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view')) on conflict do nothing;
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
              values(v_event.institute_id,v_member_id,'holiday_changed',v_title,v_message,v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view'))
              on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
            end if;
          end loop;
        end if;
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
-- 6. Idempotent baseline system templates (in_app)
-- ----------------------------------------------------------------------------

insert into public.communication_templates (
  ownership_model, institute_id, template_key, event_type, category, channel, language,
  name, subject, content, variable_schema, mandatory_variables,
  version_number, status, allow_customization, activated_at
) values
(
  'system', null, 'fees.agreement_available', 'fees.agreement_available', 'fees', 'in_app', 'en',
  'Fee Agreement Available', 'Fee Agreement Available',
  '{"title":"Fee agreement available","message":"Your fee agreement is available."}'::jsonb,
  '[]'::jsonb, '[]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'fees.installment_due_date_changed', 'fees.installment_due_date_changed', 'fees', 'in_app', 'en',
  'Installment Due Date Changed', 'Installment Due Date Changed',
  '{"title":"Installment due date changed","message":"Your fee installment due date has been updated to {{due_date}}."}'::jsonb,
  '["due_date"]'::jsonb, '["due_date"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'ranking.published', 'ranking.published', 'exam', 'in_app', 'en',
  'Examination Ranking Published', 'Examination Ranking Available',
  '{"title":"{{exam_name}}","message":"An examination ranking is available."}'::jsonb,
  '["exam_name"]'::jsonb, '["exam_name"]'::jsonb, 1, 'active', true, now()
),
(
  'system', null, 'reward.status_changed', 'reward.status_changed', 'exam', 'in_app', 'en',
  'Examination Reward Updated', 'Reward Status Updated',
  '{"title":"{{reward_name}}","message":"Your examination reward status has been updated."}'::jsonb,
  '["reward_name"]'::jsonb, '["reward_name"]'::jsonb, 1, 'active', true, now()
)
on conflict do nothing;
