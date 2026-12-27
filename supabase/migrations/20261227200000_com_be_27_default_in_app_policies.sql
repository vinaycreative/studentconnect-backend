-- COM-BE-27 — Default Notification Policies & Effective Settings
--
-- Aligns SQL notification handlers (COM-BE-19 through COM-BE-22) with the
-- single supported in-app default event registry in policy.ts:
--   - Missing communication_settings rows and missing event/category/channel/
--     preference keys fall back to approved in-app defaults.
--   - Explicit false overrides at institute channel, category, event, or
--     personal preference level remain respected.
--   - External paid channels are never enabled by default.
--   - Unimplemented/reminder/unknown events remain disabled unless explicitly
--     configured.
--   - No communication_settings rows are backfilled and no historical outbox
--     events are replayed.

-- ----------------------------------------------------------------------------
-- 1. Shared effective-policy and recipient-preference helpers (private)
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
      'website.publication_changed',
      'communication.purchase_confirmed'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('member'), 'channels', jsonb_build_array('in_app'))
    when p_event_type in (
      'student.admission_confirmed',
      'student.batch_assignment_changed',
      'fees.payment_confirmed',
      'fees.receipt_available',
      'fees.adjustment_applied',
      'fees.refund_processed',
      'attendance.absence_finalized',
      'attendance.corrected',
      'academic.lecture_rescheduled',
      'academic.lecture_cancelled',
      'academic.holiday_changed',
      'academic.material_published',
      'academic.assignment_published',
      'academic.assignment_deadline_changed',
      'academic.assignment_evaluated',
      'exam.scheduled',
      'exam.schedule_changed',
      'exam.cancelled',
      'exam.results_published',
      'exam.results_corrected'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('student'), 'channels', jsonb_build_array('in_app'))
    else null
  end;
$$;

revoke all on function private.default_in_app_event_policy(text) from public, anon, authenticated;

create or replace function private.effective_event_policy(
  p_institute_id uuid,
  p_event_type text
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.events -> p_event_type
     from public.communication_settings s
     where s.institute_id = p_institute_id
       and s.events ? p_event_type),
    private.default_in_app_event_policy(p_event_type)
  );
$$;

revoke all on function private.effective_event_policy(uuid, text) from public, anon, authenticated;

-- Mirrors readPreferences() + policyRestriction() in TypeScript:
-- communication_v1 overrides legacy in_app_enabled / in_app flags; missing = enabled.
create or replace function private.recipient_allows_in_app(
  p_preferences jsonb,
  p_category text
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_prefs jsonb := coalesce(p_preferences, '{}'::jsonb);
  v_channel jsonb;
  v_cat jsonb;
begin
  if jsonb_typeof(v_prefs #> array['communication_v1', 'channels', 'in_app']) = 'boolean' then
    v_channel := v_prefs #> array['communication_v1', 'channels', 'in_app'];
  elsif jsonb_typeof(v_prefs -> 'in_app_enabled') = 'boolean' then
    v_channel := v_prefs -> 'in_app_enabled';
  elsif jsonb_typeof(v_prefs -> 'in_app') = 'boolean' then
    v_channel := v_prefs -> 'in_app';
  else
    v_channel := 'true'::jsonb;
  end if;

  if (v_channel)::boolean is not true then
    return false;
  end if;

  if jsonb_typeof(v_prefs #> array['communication_v1', 'categories', p_category]) = 'boolean' then
    v_cat := v_prefs #> array['communication_v1', 'categories', p_category];
    if (v_cat)::boolean is not true then
      return false;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function private.recipient_allows_in_app(jsonb, text) from public, anon, authenticated;

create or replace function private.is_in_app_recipient_eligible(
  p_institute_id uuid,
  p_event_type text,
  p_category text,
  p_recipient_type text,
  p_preferences jsonb
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_policy jsonb;
  v_channels jsonb;
  v_categories jsonb;
begin
  v_policy := private.effective_event_policy(p_institute_id, p_event_type);
  if v_policy is null or coalesce((v_policy ->> 'enabled')::boolean, false) is not true then
    return false;
  end if;
  if not (coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app') then
    return false;
  end if;
  if not (coalesce(v_policy -> 'recipients', '[]'::jsonb) ? p_recipient_type) then
    return false;
  end if;

  select s.channels, s.categories into v_channels, v_categories
  from public.communication_settings s
  where s.institute_id = p_institute_id;

  if found then
    if jsonb_typeof(v_channels -> 'in_app') = 'boolean' and (v_channels -> 'in_app')::boolean is not true then
      return false;
    end if;
    if jsonb_typeof(v_categories -> p_category) = 'boolean' and (v_categories -> p_category)::boolean is not true then
      return false;
    end if;
  end if;

  return private.recipient_allows_in_app(p_preferences, p_category);
end;
$$;

revoke all on function private.is_in_app_recipient_eligible(uuid, text, text, text, jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. COM-BE-19 — student lifecycle & enquiry notification handler
--    Preserves existing assigned_member_id recipient rule (unassigned website
--    enquiry fallback belongs to COM-BE-28).
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_student_lifecycle_notification(
  p_event_id uuid,
  p_worker_id text,
  p_fencing_token bigint
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_policy jsonb;
  v_member_id uuid;
  v_student_id uuid;
  v_prefs jsonb;
  v_event_key text;
begin
  select * into v_event
  from public.shared_outbox_events
  where id = p_event_id
  for update;

  if not found or v_event.status <> 'processing'
     or v_event.event_type not in ('enquiry.created','student.admission_confirmed','student.batch_assignment_changed')
     or v_event.event_version <> 1
     or v_event.locked_by <> p_worker_id
     or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= clock_timestamp() then
    return false;
  end if;

  v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);

  if coalesce((v_policy ->> 'enabled')::boolean, false) then
    if coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb then
      raise exception 'LIFECYCLE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    v_event_key := v_event.event_type || ':' || v_event.aggregate_id::text;
    if v_event.event_type = 'enquiry.created' then
      select e.assigned_member_id, m.notification_preferences into v_member_id, v_prefs
      from public.student_enquiries e
      join public.institute_members m on m.institute_id=e.institute_id and m.id=e.assigned_member_id and m.status='active'
      where e.institute_id=v_event.institute_id and e.id=v_event.aggregate_id;
      if v_member_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'enquiry', 'member', v_prefs) then
        insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_member_id,'enquiry_created','New enquiry','A new enquiry is assigned to you.',v_event_key,
          jsonb_build_object('resource_type','student_enquiry','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
      end if;
    elsif v_event.event_type = 'student.admission_confirmed' then
      select e.student_id, s.notification_preferences into v_student_id, v_prefs
      from public.student_enrollments e
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where e.institute_id=v_event.institute_id and e.id=v_event.aggregate_id;
      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'student', 'student', v_prefs) then
        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'admission_confirmed','Admission confirmed','Your admission has been confirmed.',v_event_key,
          jsonb_build_object('resource_type','student_enrollment','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
      end if;
    elsif v_event.event_type = 'student.batch_assignment_changed' then
      select e.student_id, s.notification_preferences into v_student_id, v_prefs
      from public.student_batch_assignments a
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id;
      if v_student_id is not null
         and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'student', 'student', v_prefs) then
        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'batch_assignment_changed','Batch updated','Your batch assignment has changed.',v_event_key,
          jsonb_build_object('resource_type','student_batch_assignment','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
      end if;
    end if;
  end if;

  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,
    processed_at=clock_timestamp(),last_error=null
  where id=p_event_id and status='processing' and locked_by=p_worker_id
    and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end;
$$;

revoke all on function public.service_handle_student_lifecycle_notification(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.service_handle_student_lifecycle_notification(uuid,text,bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 3. COM-BE-20 — fee communication event handler
--    Transactional fee events use effective in-app policies and respect
--    explicit overrides/preferences; reminders remain opt-in.
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_fee_communication_event(
  p_event_id uuid,p_worker_id text,p_fencing_token bigint
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_reason text;
  v_agreement_id uuid;
  v_student_id uuid;
  v_prefs jsonb;
  v_policy jsonb;
  v_type text;
  v_title text;
  v_message text;
  v_event_key text;
  v_installment public.student_fee_installments%rowtype;
  v_student public.students%rowtype;
  v_open numeric(14,2);
  v_settings public.communication_settings%rowtype;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing'
     or v_event.event_type not in ('fees.payment_confirmed','fees.receipt_available','fees.adjustment_applied','fees.refund_processed','fees.installment_reminder_due')
     or v_event.event_version<>1 or v_event.locked_by<>p_worker_id
     or (v_event.event_type='fees.payment_confirmed' and v_event.aggregate_type<>'student_fee_payment')
     or (v_event.event_type='fees.receipt_available' and v_event.aggregate_type<>'student_fee_receipt')
     or (v_event.event_type='fees.adjustment_applied' and v_event.aggregate_type<>'student_fee_adjustment')
     or (v_event.event_type='fees.refund_processed' and v_event.aggregate_type<>'student_fee_refund')
     or (v_event.event_type='fees.installment_reminder_due' and v_event.aggregate_type<>'student_fee_installment')
     or v_event.fencing_token<>p_fencing_token or v_event.locked_until<=clock_timestamp() then return false; end if;

  if v_event.event_type='fees.installment_reminder_due' then
    select * into v_occurrence from public.communication_reminder_occurrences o
    where o.institute_id=v_event.institute_id
      and o.occurrence_key=substring(v_event.idempotency_key from '^fee_reminder:(.*)$')
      and o.resource_id=v_event.aggregate_id and o.status='queued' for update;
    if found then
      v_reason:=private.fee_installment_reminder_ineligibility(v_occurrence.institute_id,v_occurrence.resource_id,
        v_occurrence.reminder_category,v_occurrence.deadline_revision,v_occurrence.interval_key);
      if v_reason is not null then
        update public.communication_reminder_occurrences set status='suppressed',reason_code=v_reason where id=v_occurrence.id;
      else
        select * into v_settings from public.communication_settings where institute_id=v_event.institute_id;
        if coalesce((v_settings.channels->>'in_app')::boolean,true) is not true
           or coalesce((v_settings.categories->>'fees')::boolean,true) is not true then
          update public.communication_reminder_occurrences set status='suppressed',reason_code='CHANNEL_OR_CATEGORY_DISABLED' where id=v_occurrence.id;
        elsif not (coalesce(v_settings.reminders->v_occurrence.reminder_category->'recipients','[]'::jsonb) ? 'student') then
          update public.communication_reminder_occurrences set status='suppressed',reason_code='TARGET_DISABLED' where id=v_occurrence.id;
        elsif exists(select 1 from jsonb_array_elements_text(coalesce(v_settings.reminders->v_occurrence.reminder_category->'channels','[]'::jsonb)) c where c<>'in_app') then
          raise exception 'FEE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode='0A000';
        else
          select * into v_installment from public.student_fee_installments where institute_id=v_event.institute_id and id=v_event.aggregate_id;
          select greatest(v_installment.amount-coalesce(sum(case when a.entry_type='allocation' then a.amount else -a.amount end),0),0)
            into v_open from public.student_fee_payment_allocations a
            where a.institute_id=v_event.institute_id and a.installment_id=v_event.aggregate_id;
          select e.student_id,a.id into v_student_id,v_agreement_id
          from public.student_fee_agreements a
          join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
          join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
          where a.institute_id=v_event.institute_id and a.id=v_installment.fee_agreement_id;
          if v_student_id is not null then
            select * into v_student from public.students where institute_id=v_event.institute_id and id=v_student_id;
            if private.recipient_allows_in_app(v_student.notification_preferences, 'fees') then
              v_event_key:='fee_installment_reminder:'||v_occurrence.occurrence_key||':'||v_student_id::text;
              insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
              values(v_event.institute_id,v_student_id,'fee_installment_reminder',
                case when v_occurrence.reminder_category='fee_overdue' then 'Overdue fee installment' else 'Fee installment reminder' end,
                'Outstanding amount '||coalesce(v_open, v_installment.amount)::text||' is associated with an installment due '||v_installment.due_date::text||'.',
                v_event_key,jsonb_build_object('resource_type','fee_agreement','resource_id',v_agreement_id,'action','view'))
              on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
            end if;
          end if;
          update public.communication_reminder_occurrences set reason_code='DISPATCHED_IN_APP' where id=v_occurrence.id;
        end if;
      end if;
    end if;
  else
    v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);
    if coalesce((v_policy ->> 'enabled')::boolean, false)
       and coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb then
      raise exception 'FEE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode='0A000';
    end if;

    if v_event.event_type='fees.payment_confirmed' then
      select p.fee_agreement_id into v_agreement_id from public.student_fee_payments p where p.institute_id=v_event.institute_id and p.id=v_event.aggregate_id;
      v_type:='payment_confirmed'; v_title:='Payment confirmed'; v_message:='Your payment has been recorded.'; v_event_key:='payment_confirmed:'||v_event.aggregate_id::text;
    elsif v_event.event_type='fees.receipt_available' then
      select p.fee_agreement_id into v_agreement_id from public.student_fee_receipts r
      join public.student_fee_payments p on p.institute_id=r.institute_id and p.id=r.payment_id
      where r.institute_id=v_event.institute_id and r.id=v_event.aggregate_id;
      v_type:='receipt_available'; v_title:='Receipt available'; v_message:='A payment receipt is available.'; v_event_key:='receipt_available:'||v_event.aggregate_id::text;
    elsif v_event.event_type='fees.adjustment_applied' then
      select fee_agreement_id into v_agreement_id from public.student_fee_adjustments where institute_id=v_event.institute_id and id=v_event.aggregate_id;
      v_type:='fee_adjustment_applied'; v_title:='Fee adjustment applied'; v_message:='A fee agreement adjustment has been recorded.'; v_event_key:='fee_adjustment:'||v_event.aggregate_id::text;
    else
      select fee_agreement_id into v_agreement_id from public.student_fee_refunds where institute_id=v_event.institute_id and id=v_event.aggregate_id;
      v_type:='fee_refund_processed'; v_title:='Refund processed'; v_message:='A refund has been recorded.'; v_event_key:='fee_refund:'||v_event.aggregate_id::text;
    end if;
    if v_agreement_id is null then raise exception 'FEE_COMMUNICATION_AGGREGATE_NOT_FOUND' using errcode='P0002'; end if;

    select e.student_id, s.notification_preferences into v_student_id, v_prefs
      from public.student_fee_agreements a
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_agreement_id;
    if v_student_id is not null
       and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, 'fees', 'student', v_prefs) then
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
      values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_event_key,
        jsonb_build_object('resource_type','fee_agreement','resource_id',v_agreement_id,'action','view')) on conflict do nothing;
    end if;
  end if;

  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null
  where id=p_event_id and status='processing' and locked_by=p_worker_id and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end;
$$;
revoke all on function public.service_handle_fee_communication_event(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.service_handle_fee_communication_event(uuid,text,bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 4. COM-BE-21 — academic, attendance & examination event handler
--    All 14 supported non-reminder events now resolve effective defaults and
--    consistently honor institute + recipient preferences (including legacy
--    in_app_enabled/in_app flags). exam.approaching remains reminder opt-in.
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_academic_communication_event(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype; v_policy jsonb; v_student_id uuid; v_record_id uuid; v_session_id uuid;
  v_lecture public.academic_lectures%rowtype; v_exam public.academic_exams%rowtype; v_holiday public.academic_holidays%rowtype;
  v_prefs jsonb;
  v_type text; v_title text; v_message text; v_key text; v_action_type text; v_action_id uuid; v_revision text; v_category text;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.event_version<>1 or v_event.locked_by<>p_worker_id
    or v_event.fencing_token<>p_fencing_token or v_event.locked_until<=clock_timestamp()
    or v_event.event_type not in ('attendance.absence_finalized','attendance.corrected','academic.lecture_rescheduled','academic.lecture_cancelled','academic.holiday_changed','academic.material_published','academic.assignment_published','academic.assignment_deadline_changed','academic.assignment_evaluated','exam.scheduled','exam.schedule_changed','exam.cancelled','exam.results_published','exam.results_corrected','exam.approaching') then return false; end if;

  if v_event.event_type = 'exam.approaching' then
    select reminders->'exam_schedule' into v_policy from public.communication_settings where institute_id=v_event.institute_id;
  else
    v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);
  end if;

  if not coalesce((v_policy->>'enabled')::boolean,false) then
    update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
    return true;
  end if;
  if coalesce(v_policy->'channels','[]'::jsonb)-'in_app'<>'[]'::jsonb then raise exception 'ACADEMIC_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode='0A000'; end if;
  v_category:=case when v_event.event_type like 'attendance.%' then 'attendance' when v_event.event_type like 'exam.%' then 'exam' else 'academic' end;
  if not coalesce((select (channels->>'in_app')::boolean from public.communication_settings where institute_id=v_event.institute_id),true)
    or not coalesce((select (categories->>v_category)::boolean from public.communication_settings where institute_id=v_event.institute_id),true)
    or not (coalesce(v_policy->'channels','[]'::jsonb) ? 'in_app') or not (coalesce(v_policy->'recipients','[]'::jsonb) ? 'student') then
    update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id;
    return true;
  end if;

  if v_event.event_type in ('attendance.absence_finalized','attendance.corrected') then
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
  elsif v_event.event_type='academic.material_published' then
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
  elsif v_event.event_type in ('academic.assignment_published','academic.assignment_deadline_changed') then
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
  elsif v_event.event_type='academic.assignment_evaluated' then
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
  elsif v_event.event_type='academic.holiday_changed' then
    select * into v_holiday from public.academic_holidays where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and mod(floor(extract(epoch from v_holiday.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint then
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
  else
    select * into v_exam from public.academic_exams where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and ((v_event.event_type='exam.scheduled' and v_exam.status='scheduled') or (v_event.event_type='exam.schedule_changed' and v_exam.status='scheduled' and mod(floor(extract(epoch from v_exam.scheduled_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) or (v_event.event_type='exam.cancelled' and v_exam.status='cancelled') or (v_event.event_type in ('exam.results_published','exam.results_corrected') and v_exam.results_published_at is not null) or v_event.event_type='exam.approaching') then
      v_type:=case v_event.event_type when 'exam.scheduled' then 'exam_scheduled' when 'exam.schedule_changed' then 'exam_schedule_changed' when 'exam.cancelled' then 'exam_cancelled' when 'exam.results_published' then 'results_published' when 'exam.results_corrected' then 'results_corrected' else 'exam_reminder' end;
      v_title:=v_exam.name; v_message:=case v_type when 'results_published' then 'Official examination results are available.' when 'results_corrected' then 'A published examination result was corrected.' when 'exam_cancelled' then 'An examination has been cancelled.' when 'exam_schedule_changed' then 'An examination schedule has changed.' when 'exam_reminder' then 'An examination is approaching.' else 'An examination has been scheduled.' end;
      for v_student_id, v_prefs in select distinct e.student_id, s.notification_preferences from public.academic_student_exam_results r join public.academic_exam_subjects sub on sub.institute_id=r.institute_id and sub.id=r.exam_subject_id
        join public.student_enrollments e on e.institute_id=r.institute_id and e.id=r.enrollment_id join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
        where r.institute_id=v_event.institute_id and sub.exam_id=v_exam.id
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
        end if;
      end loop;
    end if;
  end if;
  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,processed_at=clock_timestamp(),last_error=null where id=p_event_id and status='processing' and locked_by=p_worker_id and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end;
$$;
revoke all on function public.service_handle_academic_communication_event(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.service_handle_academic_communication_event(uuid,text,bigint) to service_role;

-- ----------------------------------------------------------------------------
-- 5. COM-BE-22 — website publication & communication credit purchase handler
--    Uses effective in-app policies and honors explicit institute/owner
--    preferences while keeping owner-only scoping and ledger checks intact.
-- ----------------------------------------------------------------------------

create or replace function public.service_handle_com_be22_owner_notification(
  p_event_id uuid, p_worker_id text, p_fencing_token bigint
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_policy jsonb;
  v_category text;
  v_institute_id uuid;
  v_owner_member_id uuid;
  v_prefs jsonb;
  v_title text;
  v_message text;
  v_event_key text;
  v_resource_type text;
  v_resource_id uuid;
  v_amount bigint;
  v_purchase_reference text;
begin
  select * into v_event from public.shared_outbox_events where id = p_event_id for update;
  if not found or v_event.status <> 'processing' or v_event.event_version <> 1
     or v_event.locked_by <> p_worker_id or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= clock_timestamp()
     or v_event.event_type not in ('website.publication_changed','communication.purchase_confirmed') then
    return false;
  end if;

  v_category := case when v_event.event_type = 'website.publication_changed' then 'website' else 'communication' end;
  v_policy := private.effective_event_policy(v_event.institute_id, v_event.event_type);

  if coalesce((v_policy ->> 'enabled')::boolean, false) then
    if coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb then
      raise exception 'OPERATIONAL_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    if v_event.event_type = 'website.publication_changed' then
      select w.institute_id, i.owner_member_id, m.notification_preferences
        into v_institute_id, v_owner_member_id, v_prefs
        from public.institute_websites w join public.institutes i on i.id = w.institute_id
        join public.institute_members m on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
       where w.id = v_event.aggregate_id and w.institute_id = v_event.institute_id
         and w.status = 'published' and w.published_revision = (v_event.payload->>'revision')::integer;
      if v_owner_member_id is not null then
        v_title := 'Website published';
        v_message := 'Your institute website publication is live.';
        v_event_key := 'website_published:'||v_event.aggregate_id::text||':'||(v_event.payload->>'revision');
        v_resource_type := 'institute_website';
        v_resource_id := v_event.aggregate_id;
      end if;
    else
      select p.institute_id, i.owner_member_id, m.notification_preferences, p.requested_credit_paise, p.purchase_reference
        into v_institute_id, v_owner_member_id, v_prefs, v_amount, v_purchase_reference
        from public.communication_credit_purchases p
        join public.institutes i on i.id = p.institute_id
        join public.institute_members m on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
        join public.communication_credit_ledger l on l.institute_id = p.institute_id and l.id = p.ledger_entry_id
       where p.id = v_event.aggregate_id and p.institute_id = v_event.institute_id
         and p.purchase_status = 'paid' and p.payment_status = 'captured' and p.funding_status = 'funded'
         and l.credit_purchase_id = p.id and l.transaction_type in ('verified_funding','test_funding','verified_test_purchase');
      if v_owner_member_id is not null then
        v_title := 'Communication credits purchased';
        v_message := 'Purchase '||v_purchase_reference||' added INR '||(v_amount::numeric / 100)::text||' of communication credits.';
        v_event_key := 'communication_purchase_confirmed:'||v_event.aggregate_id::text;
        v_resource_type := 'communication_credit_purchase';
        v_resource_id := v_event.aggregate_id;
      end if;
    end if;

    if v_owner_member_id is not null
       and private.is_in_app_recipient_eligible(v_event.institute_id, v_event.event_type, v_category, 'member', v_prefs) then
      insert into public.institute_notifications(
        institute_id, member_id, notification_type, title, message, event_key, action_data
      ) values (
        v_institute_id, v_owner_member_id, v_event.event_type, v_title, v_message, v_event_key,
        jsonb_build_object('resource_type',v_resource_type,'resource_id',v_resource_id,'action','view')
      ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
    end if;
  end if;

  update public.shared_outbox_events set status='processed', locked_by=null, locked_until=null,
    processed_at=clock_timestamp(), last_error=null
   where id=p_event_id and status='processing' and locked_by=p_worker_id
     and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end $$;

revoke all on function public.service_handle_com_be22_owner_notification(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.service_handle_com_be22_owner_notification(uuid,text,bigint) to service_role;
