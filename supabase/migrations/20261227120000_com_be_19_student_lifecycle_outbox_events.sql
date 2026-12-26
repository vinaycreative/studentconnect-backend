-- COM-BE-19 — publish the lifecycle transitions already present in the domain.
-- The triggers run inside the originating PostgreSQL transaction. They do not
-- call providers or alter existing notification behavior.

create or replace function private.emit_student_lifecycle_outbox_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_type text;
  v_aggregate_type text;
  v_aggregate_id uuid;
  v_idempotency_key text;
  v_source text := 'api';
begin
  if tg_table_name = 'student_enquiries' then
    if tg_op <> 'INSERT' then return new; end if;
    v_event_type := 'enquiry.created';
    v_aggregate_type := 'student_enquiry';
    v_aggregate_id := new.id;
    v_idempotency_key := 'enquiry.created:' || new.id::text;
    if new.source = 'website' then v_source := 'website'; end if;
  elsif tg_table_name = 'student_enrollments' then
    if tg_op <> 'INSERT' then return new; end if;
    -- The only independent enrollment writer currently present is the atomic
    -- admission RPC. Keep admission confirmation canonical for this operation.
    v_event_type := 'student.admission_confirmed';
    v_aggregate_type := 'student_enrollment';
    v_aggregate_id := new.id;
    v_idempotency_key := 'student.admission_confirmed:' || new.id::text;
  elsif tg_table_name = 'student_batch_assignments' then
    if tg_op <> 'INSERT' then return new; end if;
    v_event_type := 'student.batch_assignment_changed';
    v_aggregate_type := 'student_batch_assignment';
    v_aggregate_id := new.id;
    v_idempotency_key := 'student.batch_assignment_changed:' || new.id::text;
  else
    return new;
  end if;

  perform private.enqueue_shared_outbox_event(
    new.institute_id,
    v_event_type,
    v_aggregate_type,
    v_aggregate_id,
    1,
    jsonb_build_object('source', v_source),
    v_idempotency_key,
    transaction_timestamp()
  );
  return new;
end;
$$;

revoke all on function private.emit_student_lifecycle_outbox_event() from public, anon, authenticated;

drop trigger if exists trg_com_be19_enquiry_outbox on public.student_enquiries;
create trigger trg_com_be19_enquiry_outbox
  after insert on public.student_enquiries
  for each row execute function private.emit_student_lifecycle_outbox_event();

drop trigger if exists trg_com_be19_admission_outbox on public.student_enrollments;
create trigger trg_com_be19_admission_outbox
  after insert on public.student_enrollments
  for each row execute function private.emit_student_lifecycle_outbox_event();

drop trigger if exists trg_com_be19_batch_assignment_outbox on public.student_batch_assignments;
create trigger trg_com_be19_batch_assignment_outbox
  after insert on public.student_batch_assignments
  for each row execute function private.emit_student_lifecycle_outbox_event();

-- First lifecycle consumer: policy-gated in-app notifications. External
-- channel orchestration remains on the existing request pipeline and is not
-- implicitly enabled by this event consumer.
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

  select settings.events -> v_event.event_type into v_policy
  from public.communication_settings settings
  where settings.institute_id = v_event.institute_id;

  if coalesce((v_policy ->> 'enabled')::boolean, false) then
    if coalesce(v_policy -> 'channels', '[]'::jsonb) - 'in_app' <> '[]'::jsonb then
      raise exception 'LIFECYCLE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED' using errcode = '0A000';
    end if;

    v_event_key := v_event.event_type || ':' || v_event.aggregate_id::text;
    if coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app' and v_event.event_type = 'enquiry.created'
       and coalesce(v_policy -> 'recipients', '[]'::jsonb) ? 'member' then
      select e.assigned_member_id into v_member_id
      from public.student_enquiries e
      join public.institute_members m on m.institute_id=e.institute_id and m.id=e.assigned_member_id and m.status='active'
      where e.institute_id=v_event.institute_id and e.id=v_event.aggregate_id;
      if v_member_id is not null then
        insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_member_id,'enquiry_created','New enquiry','A new enquiry is assigned to you.',v_event_key,
          jsonb_build_object('resource_type','student_enquiry','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
      end if;
    elsif coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app' and v_event.event_type = 'student.admission_confirmed'
       and coalesce(v_policy -> 'recipients', '[]'::jsonb) ? 'student' then
      select e.student_id into v_student_id
      from public.student_enrollments e
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where e.institute_id=v_event.institute_id and e.id=v_event.aggregate_id;
      if v_student_id is not null then
        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values (v_event.institute_id,v_student_id,'admission_confirmed','Admission confirmed','Your admission has been confirmed.',v_event_key,
          jsonb_build_object('resource_type','student_enrollment','resource_id',v_event.aggregate_id,'action','view'))
        on conflict (institute_id,student_id,event_key) where student_id is not null do nothing;
      end if;
    elsif coalesce(v_policy -> 'channels', '[]'::jsonb) ? 'in_app' and v_event.event_type = 'student.batch_assignment_changed'
       and coalesce(v_policy -> 'recipients', '[]'::jsonb) ? 'student' then
      select e.student_id into v_student_id
      from public.student_batch_assignments a
      join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
      join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id;
      if v_student_id is not null then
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
