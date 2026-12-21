-- SP-BE-19: transactional, idempotent student notifications for existing
-- business transitions. No reminder scheduler or announcement model is added.

create or replace function private.emit_material_student_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    insert into public.institute_notifications(institute_id, student_id, notification_type, title, message, event_key, action_data)
    select distinct new.institute_id, s.id, 'academic_material_published', new.title,
      'New academic material is available.', 'material_published:' || new.id::text || ':' || s.id::text,
      jsonb_build_object('resource_type','academic_material','resource_id',new.id,'action','view')
    from public.academic_material_targets t
    join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold')
      and ((t.course_id is not null and e.course_id=t.course_id) or (t.batch_id is not null and exists(
        select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id
          and ba.start_date <= (now() at time zone (select i.timezone from public.institutes i where i.id=new.institute_id))::date
          and (ba.end_date is null or ba.end_date >= (now() at time zone (select i.timezone from public.institutes i where i.id=new.institute_id))::date))))
    join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
    where t.institute_id=new.institute_id and t.material_id=new.id;
    return new;
  end if;
  return new;
end $$;
revoke all on function private.emit_material_student_notification() from public, anon, authenticated;
create trigger trg_sp_be19_material_notification after insert or update of status on public.academic_materials
for each row execute function private.emit_material_student_notification();

create or replace function private.emit_assignment_student_notifications()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_type text; v_event text; v_message text;
begin
  if tg_table_name = 'academic_student_assignment_submissions' then
    if tg_op = 'UPDATE' and old.evaluated_at is null and new.evaluated_at is not null and new.status in ('evaluated','returned') then
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
      select new.institute_id,e.student_id,'assignment_evaluated',a.title,'Assignment feedback is available.',
        'assignment_evaluated:'||new.id::text||':'||new.evaluated_at::text,
        jsonb_build_object('resource_type','academic_assignment','resource_id',a.id,'action','view')
      from public.academic_assignments a join public.student_enrollments e on e.institute_id=new.institute_id and e.id=new.enrollment_id
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where a.institute_id=new.institute_id and a.id=new.assignment_id and a.status in ('published','closed');
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' or (old.status is distinct from new.status and new.status='published') then
    v_type := 'assignment_published'; v_event := 'assignment_published:'||new.id::text; v_message := 'A new assignment is available.';
  elsif old.due_at is distinct from new.due_at and new.status in ('published','closed') then
    v_type := 'assignment_deadline_changed'; v_event := 'assignment_deadline:'||new.id::text||':'||coalesce(new.due_at::text,'none'); v_message := 'An assignment deadline has changed.';
  else return new;
  end if;
  insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
  select distinct new.institute_id,e.student_id,v_type,new.title,v_message,v_event||':'||e.student_id::text,
    jsonb_build_object('resource_type','academic_assignment','resource_id',new.id,'action','view')
  from public.academic_assignment_targets t
  join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold')
    and ((t.enrollment_id is not null and t.enrollment_id=e.id) or (t.batch_id is not null and exists(
      select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id
        and ba.start_date <= (now() at time zone (select i.timezone from public.institutes i where i.id=new.institute_id))::date
        and (ba.end_date is null or ba.end_date >= (now() at time zone (select i.timezone from public.institutes i where i.id=new.institute_id))::date))))
  join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
  where t.institute_id=new.institute_id and t.assignment_id=new.id;
  return new;
end $$;
revoke all on function private.emit_assignment_student_notifications() from public, anon, authenticated;
create trigger trg_sp_be19_assignment_notification after insert or update of status,due_at on public.academic_assignments
for each row execute function private.emit_assignment_student_notifications();
create trigger trg_sp_be19_assignment_evaluation_notification after update of evaluated_at on public.academic_student_assignment_submissions
for each row execute function private.emit_assignment_student_notifications();

create or replace function private.emit_lecture_student_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_type text; v_event text; v_message text; v_day date;
begin
  if tg_op <> 'UPDATE' then return new; end if;
  if old.status is distinct from new.status and new.status='cancelled' then
    v_type:='lecture_cancelled'; v_event:='lecture_cancelled:'||new.id::text||':'||new.updated_at::text; v_message:='A scheduled lecture has been cancelled.';
  elsif old.starts_at is distinct from new.starts_at or old.ends_at is distinct from new.ends_at then
    v_type:='lecture_rescheduled'; v_event:='lecture_rescheduled:'||new.id::text||':'||new.updated_at::text; v_message:='A lecture schedule has changed.';
  else return new;
  end if;
  select (new.starts_at at time zone i.timezone)::date into v_day from public.institutes i where i.id=new.institute_id;
  insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
  select distinct new.institute_id,e.student_id,v_type,coalesce(new.title,'Lecture schedule'),v_message,v_event||':'||e.student_id::text,
    jsonb_build_object('resource_type','academic_lecture','resource_id',new.id,'action','view')
  from public.student_batch_assignments ba join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
  join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
  where ba.institute_id=new.institute_id and ba.batch_id=new.batch_id and ba.start_date<=v_day and (ba.end_date is null or ba.end_date>=v_day);
  return new;
end $$;
revoke all on function private.emit_lecture_student_notification() from public, anon, authenticated;
create trigger trg_sp_be19_lecture_notification after update of status,starts_at,ends_at on public.academic_lectures
for each row execute function private.emit_lecture_student_notification();

create or replace function private.emit_exam_schedule_change_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_type text; v_message text;
begin
  if old.status='scheduled' and old.scheduled_at is distinct from new.scheduled_at and new.status='scheduled' then
    v_type:='exam_schedule_changed'; v_message:='An examination schedule has changed.';
  elsif old.status is distinct from new.status and new.status='cancelled' then
    v_type:='exam_cancelled'; v_message:='An examination has been cancelled.';
  else return new;
  end if;
  insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
  select distinct new.institute_id,s.id,v_type,new.name,v_message,
    v_type||':'||new.id::text||':'||coalesce(new.scheduled_at::text,'none')||':'||s.id::text,
    jsonb_build_object('resource_type','academic_exam','resource_id',new.id,'action','view')
  from public.academic_student_exam_results r join public.academic_exam_subjects sub on sub.institute_id=r.institute_id and sub.id=r.exam_subject_id
  join public.student_enrollments e on e.institute_id=r.institute_id and e.id=r.enrollment_id
  join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
  where r.institute_id=new.institute_id and sub.exam_id=new.id
  on conflict do nothing;
  return new;
end $$;
revoke all on function private.emit_exam_schedule_change_notification() from public, anon, authenticated;
create trigger trg_sp_be19_exam_schedule_change_notification after update of scheduled_at,status on public.academic_exams
for each row execute function private.emit_exam_schedule_change_notification();

create or replace function private.emit_ranking_student_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
  select new.institute_id,e.student_id,'ranking_published',x.name,'An examination ranking is available.',
    'ranking_published:'||r.id::text||':'||e.student_id::text,
    jsonb_build_object('resource_type','academic_exam','resource_id',x.id,'action','view')
  from public.academic_exam_rankings r join public.student_enrollments e on e.institute_id=new.institute_id and e.id=new.enrollment_id
  join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
  join public.academic_exams x on x.institute_id=r.institute_id and x.id=r.exam_id and x.purpose<>'practice' and x.results_published_at is not null and x.status='completed'
  where r.institute_id=new.institute_id and r.id=new.ranking_id and r.status='finalized' and new.student_id=e.student_id
  on conflict do nothing;
  return new;
end $$;
revoke all on function private.emit_ranking_student_notification() from public, anon, authenticated;
create trigger trg_sp_be19_ranking_notification after insert on public.academic_exam_ranking_entries
for each row execute function private.emit_ranking_student_notification();

create or replace function private.emit_reward_student_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('confirmed','distributed') and old.status is distinct from new.status then
    insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
    select new.institute_id,re.student_id,'reward_updated',rw.name,'Your examination reward status has been updated.',
      'reward_status:'||new.id::text||':'||new.status,
      jsonb_build_object('resource_type','academic_exam_reward','resource_id',rw.id,'action','view')
    from public.academic_exam_ranking_entries re join public.academic_exam_rewards rw on rw.institute_id=new.institute_id and rw.id=new.reward_id and rw.status='published'
    join public.academic_exams x on x.institute_id=rw.institute_id and x.id=rw.exam_id and x.purpose<>'practice' and x.results_published_at is not null
    where re.institute_id=new.institute_id and re.ranking_id=new.ranking_id and re.id=new.ranking_entry_id;
  end if;
  return new;
end $$;
revoke all on function private.emit_reward_student_notification() from public, anon, authenticated;
create trigger trg_sp_be19_reward_notification after update of status on public.academic_exam_reward_awards
for each row execute function private.emit_reward_student_notification();

create or replace function private.emit_financial_student_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_agreement_id uuid; v_student_id uuid; v_type text; v_title text; v_message text; v_key text; v_resource_type text; v_resource_id uuid;
begin
  if tg_table_name='student_fee_agreements' then
    v_agreement_id:=new.id; v_type:='fee_agreement_available'; v_title:='Fee agreement available'; v_message:='Your fee agreement is available.'; v_key:='fee_agreement:'||new.id::text; v_resource_type:='fee_agreement'; v_resource_id:=new.id;
  elsif tg_table_name='student_fee_installments' then
    if tg_op<>'UPDATE' or old.due_date is not distinct from new.due_date or new.superseded_at is not null then return new; end if;
    v_agreement_id:=new.fee_agreement_id; v_type:='installment_due_date_changed'; v_title:='Installment due date changed'; v_message:='An installment due date has changed.'; v_key:='installment_due:'||new.id::text||':'||new.due_date::text; v_resource_type:='fee_agreement'; v_resource_id:=new.fee_agreement_id;
  elsif tg_table_name='student_fee_payments' then
    if new.status<>'recorded' or (tg_op='UPDATE' and old.status='recorded') then return new; end if;
    v_agreement_id:=new.fee_agreement_id; v_type:='payment_confirmed'; v_title:='Payment confirmed'; v_message:='Your payment has been recorded.'; v_key:='payment_confirmed:'||new.id::text; v_resource_type:='fee_agreement'; v_resource_id:=new.fee_agreement_id;
  elsif tg_table_name='student_fee_receipts' then
    if new.voided_at is not null then return new; end if;
    select p.fee_agreement_id into v_agreement_id from public.student_fee_payments p where p.institute_id=new.institute_id and p.id=new.payment_id and p.status='recorded';
    v_type:='receipt_available'; v_title:='Receipt available'; v_message:='A payment receipt is available.'; v_key:='receipt_available:'||new.id::text; v_resource_type:='fee_agreement'; v_resource_id:=v_agreement_id;
  elsif tg_table_name='student_fee_adjustments' then
    v_agreement_id:=new.fee_agreement_id; v_type:='fee_adjustment_applied'; v_title:='Fee adjustment applied'; v_message:='A fee agreement adjustment has been recorded.'; v_key:='fee_adjustment:'||new.id::text; v_resource_type:='fee_agreement'; v_resource_id:=new.fee_agreement_id;
  elsif tg_table_name='student_fee_refunds' then
    v_agreement_id:=new.fee_agreement_id; v_type:='fee_refund_processed'; v_title:='Refund processed'; v_message:='A refund has been recorded.'; v_key:='fee_refund:'||new.id::text; v_resource_type:='fee_agreement'; v_resource_id:=new.fee_agreement_id;
  else return new;
  end if;
  select e.student_id into v_student_id from public.student_fee_agreements a join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where a.institute_id=new.institute_id and a.id=v_agreement_id;
  if v_student_id is not null then
    insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
    values(new.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type',v_resource_type,'resource_id',v_resource_id,'action','view'))
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function private.emit_financial_student_notification() from public, anon, authenticated;
create trigger trg_sp_be19_fee_agreement_notification after insert on public.student_fee_agreements for each row execute function private.emit_financial_student_notification();
create trigger trg_sp_be19_installment_notification after update of due_date on public.student_fee_installments for each row execute function private.emit_financial_student_notification();
create trigger trg_sp_be19_payment_notification after insert or update of status on public.student_fee_payments for each row execute function private.emit_financial_student_notification();
create trigger trg_sp_be19_receipt_notification after insert on public.student_fee_receipts for each row execute function private.emit_financial_student_notification();
create trigger trg_sp_be19_adjustment_notification after insert on public.student_fee_adjustments for each row execute function private.emit_financial_student_notification();
create trigger trg_sp_be19_refund_notification after insert on public.student_fee_refunds for each row execute function private.emit_financial_student_notification();
