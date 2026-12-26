-- COM-BE-20 — fee communication events and installment reminder integration.
create or replace function private.emit_fee_communication_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_event_type text;
  v_aggregate_type text;
begin
  if tg_table_name='student_fee_payments' then
    if new.status<>'recorded' or (tg_op='UPDATE' and old.status='recorded') then return new; end if;
    v_event_type:='fees.payment_confirmed'; v_aggregate_type:='student_fee_payment';
  elsif tg_table_name='student_fee_receipts' then
    if new.voided_at is not null then return new; end if;
    v_event_type:='fees.receipt_available'; v_aggregate_type:='student_fee_receipt';
  elsif tg_table_name='student_fee_adjustments' then
    v_event_type:='fees.adjustment_applied'; v_aggregate_type:='student_fee_adjustment';
  elsif tg_table_name='student_fee_refunds' then
    v_event_type:='fees.refund_processed'; v_aggregate_type:='student_fee_refund';
  else return new;
  end if;
  perform private.enqueue_shared_outbox_event(
    new.institute_id,v_event_type,v_aggregate_type,new.id,1,
    jsonb_build_object('source','api'),v_event_type||':'||new.id::text,transaction_timestamp()
  );
  return new;
end;
$$;
revoke all on function private.emit_fee_communication_event() from public,anon,authenticated;

drop trigger if exists trg_sp_be19_payment_notification on public.student_fee_payments;
drop trigger if exists trg_sp_be19_receipt_notification on public.student_fee_receipts;
drop trigger if exists trg_sp_be19_adjustment_notification on public.student_fee_adjustments;
drop trigger if exists trg_sp_be19_refund_notification on public.student_fee_refunds;
drop trigger if exists trg_com_be20_payment_outbox on public.student_fee_payments;
drop trigger if exists trg_com_be20_receipt_outbox on public.student_fee_receipts;
drop trigger if exists trg_com_be20_adjustment_outbox on public.student_fee_adjustments;
drop trigger if exists trg_com_be20_refund_outbox on public.student_fee_refunds;
create trigger trg_com_be20_payment_outbox after insert or update of status on public.student_fee_payments for each row execute function private.emit_fee_communication_event();
create trigger trg_com_be20_receipt_outbox after insert on public.student_fee_receipts for each row execute function private.emit_fee_communication_event();
create trigger trg_com_be20_adjustment_outbox after insert on public.student_fee_adjustments for each row execute function private.emit_fee_communication_event();
create trigger trg_com_be20_refund_outbox after insert on public.student_fee_refunds for each row execute function private.emit_fee_communication_event();

-- Candidates use the signed allocation ledger and institute-local date.
create or replace function public.service_list_fee_installment_reminder_candidates(
  p_category text,p_batch_size integer default 100
) returns table(institute_id uuid,installment_id uuid,due_date date,deadline_revision text,timezone text)
language plpgsql security definer set search_path='' as $$
declare v_limit integer:=least(greatest(coalesce(p_batch_size,100),1),200);
begin
  if p_category not in ('fee_upcoming','fee_overdue') then raise exception 'INVALID_REMINDER_CATEGORY' using errcode='22023'; end if;
  return query
  select i.institute_id,i.id,i.due_date,
    floor(extract(epoch from i.updated_at)*1000000)::bigint::text,inst.timezone
  from public.student_fee_installments i
  join public.institutes inst on inst.id=i.institute_id and inst.status='active'
  join public.communication_settings cs on cs.institute_id=i.institute_id
  where i.superseded_at is null
    and ((p_category='fee_upcoming' and coalesce((cs.reminders->'fee_upcoming'->>'enabled')::boolean,false)
          and exists(select 1 from jsonb_array_elements_text(coalesce(cs.reminders->'fee_upcoming'->'days_before','[]'::jsonb)) d
            where i.due_date-(clock_timestamp() at time zone inst.timezone)::date=d::integer))
      or (p_category='fee_overdue' and coalesce((cs.reminders->'fee_overdue'->>'enabled')::boolean,false)
          and exists(select 1 from jsonb_array_elements_text(coalesce(cs.reminders->'fee_overdue'->'days_after','[]'::jsonb)) d
            where (clock_timestamp() at time zone inst.timezone)::date-i.due_date=d::integer)))
    and i.amount > coalesce((select sum(case when a.entry_type='allocation' then a.amount else -a.amount end)
      from public.student_fee_payment_allocations a where a.institute_id=i.institute_id and a.installment_id=i.id),0)
  order by i.due_date,i.institute_id,i.id limit v_limit;
end;
$$;
revoke all on function public.service_list_fee_installment_reminder_candidates(text,integer) from public,anon,authenticated;
grant execute on function public.service_list_fee_installment_reminder_candidates(text,integer) to service_role;

create or replace function private.fee_installment_reminder_ineligibility(
  p_institute_id uuid,p_installment_id uuid,p_category text,p_deadline_revision text,p_interval_key text
) returns text language plpgsql security definer set search_path='' as $$
declare v_i public.student_fee_installments%rowtype; v_tz text; v_today date; v_open numeric(14,2); v_rule jsonb; v_days integer;
begin
  if p_category not in ('fee_upcoming','fee_overdue') then return 'INVALID_REMINDER_CATEGORY'; end if;
  select * into v_i from public.student_fee_installments where institute_id=p_institute_id and id=p_installment_id;
  if not found then return 'INSTALLMENT_NOT_FOUND'; end if;
  if v_i.superseded_at is not null then return 'INSTALLMENT_SUPERSEDED'; end if;
  if floor(extract(epoch from v_i.updated_at)*1000000)::bigint::text<>p_deadline_revision then return 'INSTALLMENT_RESCHEDULED'; end if;
  select timezone into v_tz from public.institutes where id=p_institute_id;
  if v_tz is null then return 'INSTITUTE_UNAVAILABLE'; end if;
  v_today:=(clock_timestamp() at time zone v_tz)::date;
  select v_i.amount-coalesce(sum(case when a.entry_type='allocation' then a.amount else -a.amount end),0) into v_open
  from public.student_fee_payment_allocations a where a.institute_id=p_institute_id and a.installment_id=p_installment_id;
  if greatest(coalesce(v_open,v_i.amount),0)<=0 then return 'INSTALLMENT_SETTLED'; end if;
  if p_category='fee_upcoming' then
    if v_i.due_date<v_today then return 'INSTALLMENT_OVERDUE'; end if;
    select reminders->'fee_upcoming' into v_rule from public.communication_settings where institute_id=p_institute_id;
    if coalesce((v_rule->>'enabled')::boolean,false) is not true then return 'REMINDER_DISABLED'; end if;
    if p_interval_key='on_due_date' then
      v_days:=0; if v_i.due_date<>v_today then return 'REMINDER_NOT_DUE'; end if;
    elsif p_interval_key ~ '^before_[0-9]+d$' then
      v_days:=substring(p_interval_key from '^before_([0-9]+)d$')::integer;
      if v_days<1 or v_i.due_date-v_today<>v_days then return 'REMINDER_NOT_DUE'; end if;
    else return 'INVALID_REMINDER_INTERVAL'; end if;
    if not exists(select 1 from jsonb_array_elements_text(coalesce(v_rule->'days_before','[]'::jsonb)) d where d::integer=v_days) then return 'REMINDER_OFFSET_DISABLED'; end if;
  else
    if v_i.due_date>=v_today then return 'INSTALLMENT_NOT_OVERDUE'; end if;
    select reminders->'fee_overdue' into v_rule from public.communication_settings where institute_id=p_institute_id;
    if coalesce((v_rule->>'enabled')::boolean,false) is not true then return 'REMINDER_DISABLED'; end if;
    if p_interval_key !~ '^after_[1-9][0-9]*d$' then return 'INVALID_REMINDER_INTERVAL'; end if;
    v_days:=substring(p_interval_key from '^after_([0-9]+)d$')::integer;
    if v_today-v_i.due_date<>v_days then return 'REMINDER_NOT_DUE'; end if;
    if not exists(select 1 from jsonb_array_elements_text(coalesce(v_rule->'days_after','[]'::jsonb)) d where d::integer=v_days) then return 'REMINDER_OFFSET_DISABLED'; end if;
  end if;
  return null;
end;
$$;
revoke all on function private.fee_installment_reminder_ineligibility(uuid,uuid,text,text,text) from public,anon,authenticated;

create or replace function public.service_revalidate_fee_installment_reminder(
  p_institute_id uuid,p_installment_id uuid,p_category text,p_deadline_revision text,p_interval_key text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_reason text;
begin
  v_reason:=private.fee_installment_reminder_ineligibility(p_institute_id,p_installment_id,p_category,p_deadline_revision,p_interval_key);
  return jsonb_build_object('relevant',v_reason is null,'reason_code',v_reason);
end;
$$;
revoke all on function public.service_revalidate_fee_installment_reminder(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.service_revalidate_fee_installment_reminder(uuid,uuid,text,text,text) to service_role;

create or replace function public.service_record_fee_installment_reminder_occurrence(
  p_institute_id uuid,p_installment_id uuid,p_category text,p_deadline_revision text,
  p_interval_key text,p_occurrence_key text,p_scheduled_for timestamptz
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_reason text; v_occurrence_id uuid; v_event_id uuid;
begin
  v_reason:=private.fee_installment_reminder_ineligibility(p_institute_id,p_installment_id,p_category,p_deadline_revision,p_interval_key);
  if v_reason is not null then return false; end if;
  insert into public.communication_reminder_occurrences(institute_id,reminder_category,resource_type,resource_id,deadline_revision,interval_key,occurrence_key,scheduled_for,status,reason_code)
  values(p_institute_id,p_category,'fee_installment',p_installment_id,p_deadline_revision,p_interval_key,p_occurrence_key,p_scheduled_for,'queued','READY_FOR_DISPATCH')
  on conflict(institute_id,occurrence_key) do update set status='queued',reason_code='READY_FOR_DISPATCH',deferred_until=null
    where public.communication_reminder_occurrences.status='deferred'
  returning id into v_occurrence_id;
  if v_occurrence_id is null then return false; end if;
  select e.event_id into v_event_id from private.enqueue_shared_outbox_event(
    p_institute_id,'fees.installment_reminder_due','student_fee_installment',p_installment_id,1,
    jsonb_build_object('source','system'),'fee_reminder:'||p_occurrence_key,p_scheduled_for
  ) e;
  return v_event_id is not null;
end;
$$;
revoke all on function public.service_record_fee_installment_reminder_occurrence(uuid,uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.service_record_fee_installment_reminder_occurrence(uuid,uuid,text,text,text,text,timestamptz) to service_role;

create or replace function public.service_handle_fee_communication_event(
  p_event_id uuid,p_worker_id text,p_fencing_token bigint
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_occurrence public.communication_reminder_occurrences%rowtype;
  v_reason text;
  v_agreement_id uuid;
  v_student_id uuid;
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
        if coalesce((v_settings.channels->>'in_app')::boolean,false) is not true
           or coalesce((v_settings.categories->>'fees')::boolean,false) is not true then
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
            if coalesce(v_student.notification_preferences #>> '{communication_v1,channels,in_app}','true')<>'false'
               and coalesce(v_student.notification_preferences #>> '{communication_v1,categories,fees}','true')<>'false' then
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
    select e.student_id into v_student_id from public.student_fee_agreements a
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_agreement_id;
    if v_student_id is not null then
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
