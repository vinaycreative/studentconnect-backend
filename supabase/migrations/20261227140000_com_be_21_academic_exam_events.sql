-- COM-BE-21: publish academic and examination events in their source transactions.

create or replace function private.emit_academic_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_type text; v_revision bigint; v_key text; v_payload jsonb; v_rec public.academic_student_attendance%rowtype;
begin
  if tg_table_name='academic_materials' then
    if new.status<>'published' or (tg_op='UPDATE' and old.status='published') then return new; end if;
    v_type:='academic.material_published'; v_revision:=mod(floor(extract(epoch from new.updated_at)*1000)::bigint,2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id,v_type,'academic_material',new.id,1,jsonb_build_object('source','system','revision',v_revision),v_type||':'||new.id::text||':'||v_revision,new.updated_at);
    return new;
  elsif tg_table_name='academic_assignments' then
    if new.status='published' and (tg_op='INSERT' or old.status is distinct from new.status) then v_type:='academic.assignment_published'; v_revision:=mod(floor(extract(epoch from new.updated_at)*1000)::bigint,2147483647);
    elsif tg_op='UPDATE' and old.due_at is distinct from new.due_at and new.status in ('published','closed') then v_type:='academic.assignment_deadline_changed'; v_revision:=case when new.due_at is null then 0 else mod(floor(extract(epoch from new.due_at)*1000)::bigint,2147483647) end;
    else return new; end if;
    perform private.enqueue_shared_outbox_event(new.institute_id,v_type,'academic_assignment',new.id,1,jsonb_build_object('source','system','revision',v_revision),v_type||':'||new.id::text||':'||mod(floor(extract(epoch from new.updated_at)*1000)::bigint,2147483647),new.updated_at);
    return new;
  elsif tg_table_name='academic_student_assignment_submissions' then
    if tg_op<>'UPDATE' or old.evaluated_at is not null or new.evaluated_at is null or new.status not in ('evaluated','returned') then return new; end if;
    v_revision:=mod(floor(extract(epoch from new.evaluated_at)*1000)::bigint,2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id,'academic.assignment_evaluated','academic_assignment_submission',new.id,1,jsonb_build_object('source','system','revision',v_revision),'academic.assignment_evaluated:'||new.id::text||':'||v_revision::text,new.evaluated_at);
    return new;
  elsif tg_table_name='academic_attendance_sessions' then
    if tg_op<>'UPDATE' or old.status='finalized' or new.status<>'finalized' then return new; end if;
    for v_rec in select a.* from public.academic_student_attendance a
      where a.institute_id=new.institute_id and a.attendance_session_id=new.id and a.status='absent'
    loop
      if new.lecture_id is null or exists(select 1 from public.academic_lectures l where l.institute_id=new.institute_id and l.id=new.lecture_id and l.status<>'cancelled') then
        perform private.enqueue_shared_outbox_event(new.institute_id,'attendance.absence_finalized','academic_student_attendance',v_rec.id,1,
          jsonb_build_object('source','system','revision',mod(floor(extract(epoch from new.finalized_at)*1000)::bigint,2147483647)),
          'attendance.absence_finalized:'||v_rec.id::text||':'||mod(floor(extract(epoch from new.finalized_at)*1000)::bigint,2147483647),new.finalized_at);
      end if;
    end loop;
    return new;
  elsif tg_table_name='academic_attendance_events' then
    if new.event_type<>'student_corrected' or new.attendance_record_id is null then return new; end if;
    v_revision:=mod(floor(extract(epoch from new.created_at)*1000)::bigint,2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id,'attendance.corrected','academic_attendance_event',new.id,1,
      jsonb_build_object('source','system','revision',v_revision),'attendance.corrected:'||new.id::text||':'||v_revision::text,new.created_at);
    return new;
  elsif tg_table_name='academic_lectures' then
    if tg_op<>'UPDATE' then return new; end if;
    if old.status is distinct from new.status and new.status='cancelled' then v_type:='academic.lecture_cancelled';
    elsif old.starts_at is distinct from new.starts_at or old.ends_at is distinct from new.ends_at then v_type:='academic.lecture_rescheduled';
    else return new; end if;
    v_revision:=mod(floor(extract(epoch from new.updated_at)*1000)::bigint,2147483647);
    v_key:=v_type||':'||new.id::text||':'||mod(floor(extract(epoch from new.updated_at)*1000)::bigint,2147483647);
    v_payload:=jsonb_build_object('source','system','revision',v_revision);
    perform private.enqueue_shared_outbox_event(new.institute_id,v_type,'academic_lecture',new.id,1,v_payload,v_key,new.updated_at);
    return new;
  elsif tg_table_name='academic_holidays' then
    if tg_op='UPDATE' and old.branch_id is not distinct from new.branch_id and old.name is not distinct from new.name
      and old.start_date is not distinct from new.start_date and old.end_date is not distinct from new.end_date then return new; end if;
    v_revision:=mod(floor(extract(epoch from new.updated_at)*1000)::bigint,2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id,'academic.holiday_changed','academic_holiday',new.id,1,
      jsonb_build_object('source','system','revision',v_revision),
      'academic.holiday_changed:'||new.id::text||':'||mod(floor(extract(epoch from new.updated_at)*1000)::bigint,2147483647),new.updated_at);
    return new;
  elsif tg_table_name='academic_exam_result_events' then
    if new.event_type<>'corrected' or new.result_id is null or not exists(select 1 from public.academic_exams e where e.institute_id=new.institute_id and e.id=new.exam_id and e.results_published_at is not null) then return new; end if;
    perform private.enqueue_shared_outbox_event(new.institute_id,'exam.results_corrected','academic_exam_result_event',new.id,1,
      jsonb_build_object('source','system','revision',mod(floor(extract(epoch from new.created_at)*1000)::bigint,2147483647)),
      'exam.results_corrected:'||new.id::text,new.created_at);
    return new;
  elsif tg_table_name='academic_exams' then
    if tg_op<>'UPDATE' then return new; end if;
    if old.status is distinct from new.status and new.status='scheduled' then v_type:='exam.scheduled'; v_revision:=case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at)*1000)::bigint,2147483647) end;
    elsif old.status='scheduled' and old.scheduled_at is distinct from new.scheduled_at and new.status='scheduled' then v_type:='exam.schedule_changed'; v_revision:=case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at)*1000)::bigint,2147483647) end;
    elsif old.status is distinct from new.status and new.status='cancelled' then v_type:='exam.cancelled'; v_revision:=case when new.scheduled_at is null then 0 else mod(floor(extract(epoch from new.scheduled_at)*1000)::bigint,2147483647) end;
    elsif old.results_published_at is null and new.results_published_at is not null then v_type:='exam.results_published'; v_revision:=mod(floor(extract(epoch from new.results_published_at)*1000)::bigint,2147483647);
    else return new; end if;
    v_key:=v_type||':'||new.id::text||':'||mod(floor(extract(epoch from coalesce(new.results_published_at,new.scheduled_at,new.updated_at))*1000)::bigint,2147483647);
    perform private.enqueue_shared_outbox_event(new.institute_id,v_type,'academic_exam',new.id,1,
      jsonb_build_object('source','system','revision',v_revision),v_key,new.updated_at);
    return new;
  end if;
  return new;
end;
$$;
revoke all on function private.emit_academic_event() from public,anon,authenticated;

drop trigger if exists trg_sp_be19_lecture_notification on public.academic_lectures;
drop trigger if exists trg_sp_be19_exam_schedule_change_notification on public.academic_exams;
drop trigger if exists trg_academic_exam_publication_notifications on public.academic_exams;
drop trigger if exists trg_academic_exam_result_notifications on public.academic_exams;
drop trigger if exists trg_com_be21_attendance_finalized_outbox on public.academic_attendance_sessions;
drop trigger if exists trg_com_be21_attendance_corrected_outbox on public.academic_attendance_events;
drop trigger if exists trg_com_be21_lecture_outbox on public.academic_lectures;
drop trigger if exists trg_com_be21_holiday_outbox on public.academic_holidays;
drop trigger if exists trg_com_be21_exam_outbox on public.academic_exams;
drop trigger if exists trg_com_be21_exam_result_corrected_outbox on public.academic_exam_result_events;
drop trigger if exists trg_sp_be19_material_notification on public.academic_materials;
drop trigger if exists trg_sp_be19_assignment_notification on public.academic_assignments;
drop trigger if exists trg_sp_be19_assignment_evaluation_notification on public.academic_student_assignment_submissions;
drop trigger if exists trg_com_be21_material_outbox on public.academic_materials;
drop trigger if exists trg_com_be21_assignment_outbox on public.academic_assignments;
drop trigger if exists trg_com_be21_assignment_evaluation_outbox on public.academic_student_assignment_submissions;
create trigger trg_com_be21_attendance_finalized_outbox after update of status on public.academic_attendance_sessions
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_attendance_corrected_outbox after insert on public.academic_attendance_events
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_lecture_outbox after update of status,starts_at,ends_at on public.academic_lectures
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_holiday_outbox after insert or update on public.academic_holidays
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_exam_outbox after update of status,scheduled_at,results_published_at on public.academic_exams
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_exam_result_corrected_outbox after insert on public.academic_exam_result_events
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_material_outbox after insert or update of status on public.academic_materials
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_assignment_outbox after insert or update of status,due_at on public.academic_assignments
  for each row execute function private.emit_academic_event();
create trigger trg_com_be21_assignment_evaluation_outbox after update of evaluated_at on public.academic_student_assignment_submissions
  for each row execute function private.emit_academic_event();

create or replace function public.service_handle_academic_communication_event(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_event public.shared_outbox_events%rowtype; v_policy jsonb; v_student_id uuid; v_record_id uuid; v_session_id uuid;
  v_lecture public.academic_lectures%rowtype; v_exam public.academic_exams%rowtype; v_holiday public.academic_holidays%rowtype;
  v_type text; v_title text; v_message text; v_key text; v_action_type text; v_action_id uuid; v_revision text; v_category text;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.event_version<>1 or v_event.locked_by<>p_worker_id
    or v_event.fencing_token<>p_fencing_token or v_event.locked_until<=clock_timestamp()
    or v_event.event_type not in ('attendance.absence_finalized','attendance.corrected','academic.lecture_rescheduled','academic.lecture_cancelled','academic.holiday_changed','academic.material_published','academic.assignment_published','academic.assignment_deadline_changed','academic.assignment_evaluated','exam.scheduled','exam.schedule_changed','exam.cancelled','exam.results_published','exam.results_corrected','exam.approaching') then return false; end if;

  select coalesce(events->v_event.event_type,case when v_event.event_type='exam.approaching' then reminders->'exam_schedule' end) into v_policy
    from public.communication_settings where institute_id=v_event.institute_id;
  if v_policy is null and v_event.event_type in ('academic.material_published','academic.assignment_published','academic.assignment_deadline_changed','academic.assignment_evaluated','academic.lecture_rescheduled','academic.lecture_cancelled','exam.scheduled','exam.schedule_changed','exam.cancelled','exam.results_published') then
    v_policy:=jsonb_build_object('enabled',true,'channels',jsonb_build_array('in_app'),'recipients',jsonb_build_array('student'));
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
    select a.attendance_session_id,e.student_id into v_session_id,v_student_id
      from public.academic_student_attendance a join public.academic_attendance_sessions s on s.institute_id=a.institute_id and s.id=a.attendance_session_id and s.status='finalized'
      join public.student_batch_assignments ba on ba.institute_id=a.institute_id and ba.id=a.batch_assignment_id
      join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
      join public.students st on st.institute_id=e.institute_id and st.id=e.student_id and st.status='active' and st.auth_id is not null
      where a.institute_id=v_event.institute_id and a.id=v_record_id
        and (s.lecture_id is null or exists(select 1 from public.academic_lectures l where l.institute_id=s.institute_id and l.id=s.lecture_id and l.status<>'cancelled'))
        and (v_event.event_type='attendance.corrected' or a.status='absent');
    if v_student_id is not null then
      if v_event.event_type='attendance.absence_finalized' then v_type:='attendance_absent'; v_title:='Absence recorded'; v_message:='An absence was recorded for a finalized attendance session.'; v_key:='attendance_absent:'||v_record_id::text||':'||(v_event.payload->>'revision');
      else v_type:='attendance_corrected'; v_title:='Attendance corrected'; v_message:='Your attendance record was corrected.'; v_key:='attendance_corrected:'||v_event.aggregate_id::text; end if;
      v_action_type:='academic_attendance'; v_action_id:=v_session_id;
      if coalesce((select s.notification_preferences #>> '{communication_v1,channels,in_app}' from public.students s where s.institute_id=v_event.institute_id and s.id=v_student_id),'true')<>'false'
        and coalesce((select s.notification_preferences #>> '{communication_v1,categories,attendance}' from public.students s where s.institute_id=v_event.institute_id and s.id=v_student_id),'true')<>'false' then
        insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
        values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type',v_action_type,'resource_id',v_action_id,'action','view')) on conflict do nothing;
      end if;
    end if;
  elsif v_event.event_type='academic.material_published' then
    if exists(select 1 from public.academic_materials m where m.institute_id=v_event.institute_id and m.id=v_event.aggregate_id and m.status='published' and mod(floor(extract(epoch from m.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) then
      for v_student_id in select distinct e.student_id from public.academic_material_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.course_id is not null and e.course_id=t.course_id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.material_id=v_event.aggregate_id
      loop
        v_key:='material_published:'||v_event.aggregate_id::text||':'||v_student_id::text;
        if coalesce((select notification_preferences #>> '{communication_v1,channels,in_app}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' and coalesce((select notification_preferences #>> '{communication_v1,categories,academic}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' then insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data) select v_event.institute_id,v_student_id,'academic_material_published',m.title,'New academic material is available.',v_key,jsonb_build_object('resource_type','academic_material','resource_id',m.id,'action','view') from public.academic_materials m where m.institute_id=v_event.institute_id and m.id=v_event.aggregate_id on conflict do nothing; end if;
      end loop;
    end if;
  elsif v_event.event_type in ('academic.assignment_published','academic.assignment_deadline_changed') then
    if exists(select 1 from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id and a.status in ('published','closed') and (v_event.event_type<>'academic.assignment_deadline_changed' or (case when a.due_at is null then 0 else mod(floor(extract(epoch from a.due_at)*1000)::bigint,2147483647) end)=(v_event.payload->>'revision')::bigint)) then
      for v_student_id in select distinct e.student_id from public.academic_assignment_targets t join public.student_enrollments e on e.institute_id=t.institute_id and e.status in ('active','on_hold') and ((t.enrollment_id is not null and t.enrollment_id=e.id) or (t.batch_id is not null and exists(select 1 from public.student_batch_assignments ba where ba.institute_id=e.institute_id and ba.enrollment_id=e.id and ba.batch_id=t.batch_id and ba.start_date<=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(clock_timestamp() at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)))) join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where t.institute_id=v_event.institute_id and t.assignment_id=v_event.aggregate_id
      loop
        if v_event.event_type='academic.assignment_published' then v_type:='assignment_published'; v_key:='assignment_published:'||v_event.aggregate_id::text||':'||v_student_id::text; v_message:='A new assignment is available.'; else v_type:='assignment_deadline_changed'; v_key:='assignment_deadline:'||v_event.aggregate_id::text||':'||coalesce((select a.due_at::text from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id),'none')||':'||v_student_id::text; v_message:='An assignment deadline has changed.'; end if;
        if coalesce((select notification_preferences #>> '{communication_v1,channels,in_app}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' and coalesce((select notification_preferences #>> '{communication_v1,categories,academic}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' then insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data) select v_event.institute_id,v_student_id,v_type,a.title,v_message,v_key,jsonb_build_object('resource_type','academic_assignment','resource_id',a.id,'action','view') from public.academic_assignments a where a.institute_id=v_event.institute_id and a.id=v_event.aggregate_id on conflict do nothing; end if;
      end loop;
    end if;
  elsif v_event.event_type='academic.assignment_evaluated' then
    select e.student_id into v_student_id from public.academic_student_assignment_submissions sub join public.student_enrollments e on e.institute_id=sub.institute_id and e.id=sub.enrollment_id join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id and mod(floor(extract(epoch from sub.evaluated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint and sub.status in ('evaluated','returned');
    if v_student_id is not null and coalesce((select notification_preferences #>> '{communication_v1,channels,in_app}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' and coalesce((select notification_preferences #>> '{communication_v1,categories,academic}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' then
      insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data) select v_event.institute_id,v_student_id,'assignment_evaluated',a.title,'Assignment feedback is available.','assignment_evaluated:'||v_event.aggregate_id::text||':'||(select sub.evaluated_at::text from public.academic_student_assignment_submissions sub where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id),jsonb_build_object('resource_type','academic_assignment','resource_id',a.id,'action','view') from public.academic_student_assignment_submissions sub join public.academic_assignments a on a.institute_id=sub.institute_id and a.id=sub.assignment_id where sub.institute_id=v_event.institute_id and sub.id=v_event.aggregate_id on conflict do nothing;
    end if;
  elsif v_event.event_type like 'academic.lecture_%' then
    select * into v_lecture from public.academic_lectures where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and (v_event.event_type='academic.lecture_cancelled' and v_lecture.status='cancelled'
      or v_event.event_type='academic.lecture_rescheduled' and v_lecture.status<>'cancelled' and mod(floor(extract(epoch from v_lecture.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) then
      v_type:=case when v_event.event_type='academic.lecture_cancelled' then 'lecture_cancelled' else 'lecture_rescheduled' end;
      v_title:=coalesce(v_lecture.title,'Lecture schedule'); v_message:=case when v_type='lecture_cancelled' then 'A scheduled lecture has been cancelled.' else 'A lecture schedule has changed.' end;
      v_revision:=v_lecture.updated_at::text;
      for v_student_id in select distinct e.student_id from public.student_batch_assignments ba join public.student_enrollments e on e.institute_id=ba.institute_id and e.id=ba.enrollment_id and e.status in ('active','on_hold')
        join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
        where ba.institute_id=v_event.institute_id and ba.batch_id=v_lecture.batch_id and ba.start_date<=(v_lecture.starts_at at time zone (select timezone from public.institutes where id=v_event.institute_id))::date and (ba.end_date is null or ba.end_date>=(v_lecture.starts_at at time zone (select timezone from public.institutes where id=v_event.institute_id))::date)
      loop
        v_key:=v_type||':'||v_lecture.id::text||':'||v_revision||':'||v_student_id::text;
        if coalesce((select notification_preferences #>> '{communication_v1,channels,in_app}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' and coalesce((select notification_preferences #>> '{communication_v1,categories,academic}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data) values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_lecture','resource_id',v_lecture.id,'action','view')) on conflict do nothing;
        end if;
      end loop;
    end if;
  elsif v_event.event_type='academic.holiday_changed' then
    select * into v_holiday from public.academic_holidays where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and mod(floor(extract(epoch from v_holiday.updated_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint then
      for v_student_id in select distinct e.student_id from public.student_enrollments e join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active' and s.auth_id is not null
        where e.institute_id=v_event.institute_id and e.status in ('active','on_hold') and (v_holiday.branch_id is null or e.branch_id=v_holiday.branch_id)
      loop
        v_key:='holiday_changed:'||v_holiday.id::text||':'||v_holiday.updated_at::text||':'||v_student_id::text;
        if coalesce((select notification_preferences #>> '{communication_v1,channels,in_app}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' and coalesce((select notification_preferences #>> '{communication_v1,categories,academic}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data) values(v_event.institute_id,v_student_id,'holiday_changed','Holiday update: '||v_holiday.name,'The holiday schedule has been updated for '||v_holiday.name||'.',v_key,jsonb_build_object('resource_type','academic_holiday','resource_id',v_holiday.id,'action','view')) on conflict do nothing;
        end if;
      end loop;
    end if;
  else
    select * into v_exam from public.academic_exams where institute_id=v_event.institute_id and id=v_event.aggregate_id;
    if found and ((v_event.event_type='exam.scheduled' and v_exam.status='scheduled') or (v_event.event_type='exam.schedule_changed' and v_exam.status='scheduled' and mod(floor(extract(epoch from v_exam.scheduled_at)*1000)::bigint,2147483647)=(v_event.payload->>'revision')::bigint) or (v_event.event_type='exam.cancelled' and v_exam.status='cancelled') or (v_event.event_type in ('exam.results_published','exam.results_corrected') and v_exam.results_published_at is not null) or v_event.event_type='exam.approaching') then
      v_type:=case v_event.event_type when 'exam.scheduled' then 'exam_scheduled' when 'exam.schedule_changed' then 'exam_schedule_changed' when 'exam.cancelled' then 'exam_cancelled' when 'exam.results_published' then 'results_published' when 'exam.results_corrected' then 'results_corrected' else 'exam_reminder' end;
      v_title:=v_exam.name; v_message:=case v_type when 'results_published' then 'Official examination results are available.' when 'results_corrected' then 'A published examination result was corrected.' when 'exam_cancelled' then 'An examination has been cancelled.' when 'exam_schedule_changed' then 'An examination schedule has changed.' when 'exam_reminder' then 'An examination is approaching.' else 'An examination has been scheduled.' end;
      for v_student_id in select distinct e.student_id from public.academic_student_exam_results r join public.academic_exam_subjects sub on sub.institute_id=r.institute_id and sub.id=r.exam_subject_id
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
        if coalesce((select notification_preferences #>> '{communication_v1,channels,in_app}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' and coalesce((select notification_preferences #>> '{communication_v1,categories,exam}' from public.students where institute_id=v_event.institute_id and id=v_student_id),'true')<>'false' then
          insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data) values(v_event.institute_id,v_student_id,v_type,v_title,v_message,v_key,jsonb_build_object('resource_type','academic_exam','resource_id',v_exam.id,'action','view')) on conflict do nothing;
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

create or replace function public.service_list_exam_reminder_candidates(p_batch_size integer default 100)
returns table(institute_id uuid,exam_id uuid,starts_at timestamptz,deadline_revision text)
language sql security definer set search_path='' as $$
  select e.institute_id,e.id,coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id=e.institute_id and s.exam_id=e.id),e.scheduled_at),
    mod(floor(extract(epoch from coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id=e.institute_id and s.exam_id=e.id),e.scheduled_at))*1000)::bigint,2147483647)
  from public.academic_exams e join public.institutes i on i.id=e.institute_id and i.status='active'
  join public.communication_settings cs on cs.institute_id=e.institute_id
  where e.status='scheduled' and e.scheduled_at is not null and cs.reminders->'exam_schedule' is not null
    and coalesce((cs.reminders->'exam_schedule'->>'enabled')::boolean,false)
    and coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id=e.institute_id and s.exam_id=e.id),e.scheduled_at)>clock_timestamp()
  order by e.scheduled_at,e.institute_id,e.id limit least(greatest(coalesce(p_batch_size,100),1),200)
$$;
revoke all on function public.service_list_exam_reminder_candidates(integer) from public,anon,authenticated;
grant execute on function public.service_list_exam_reminder_candidates(integer) to service_role;

create or replace function public.service_revalidate_exam_reminder(p_institute_id uuid,p_exam_id uuid,p_deadline_revision text,p_interval_key text,p_scheduled_for timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_start timestamptz; v_policy jsonb; v_hours integer;
begin
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id;
  if not found then return jsonb_build_object('relevant',false,'reason_code','EXAM_NOT_FOUND'); end if;
  if v_exam.status<>'scheduled' or v_exam.scheduled_at is null then return jsonb_build_object('relevant',false,'reason_code','EXAM_NOT_SCHEDULED'); end if;
  select coalesce((select min(s.starts_at) from public.academic_exam_subjects s where s.institute_id=p_institute_id and s.exam_id=p_exam_id),v_exam.scheduled_at) into v_start;
  if mod(floor(extract(epoch from v_start)*1000)::bigint,2147483647)::text<>p_deadline_revision then return jsonb_build_object('relevant',false,'reason_code','EXAM_SCHEDULE_CHANGED'); end if;
  select reminders->'exam_schedule' into v_policy from public.communication_settings where institute_id=p_institute_id;
  if coalesce((v_policy->>'enabled')::boolean,false) is not true then return jsonb_build_object('relevant',false,'reason_code','REMINDER_DISABLED'); end if;
  v_hours:=(v_policy->>'hours_before')::integer;
  if p_interval_key<>'before_'||v_hours::text||'h' or p_scheduled_for<>v_start-(v_hours||' hours')::interval then return jsonb_build_object('relevant',false,'reason_code','REMINDER_NOT_DUE'); end if;
  if v_start<=clock_timestamp() then return jsonb_build_object('relevant',false,'reason_code','EXAM_STARTED'); end if;
  return jsonb_build_object('relevant',true,'reason_code',null);
end;
$$;
revoke all on function public.service_revalidate_exam_reminder(uuid,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.service_revalidate_exam_reminder(uuid,uuid,text,text,timestamptz) to service_role;

create or replace function public.service_record_exam_reminder_occurrence(p_institute_id uuid,p_exam_id uuid,p_deadline_revision text,p_interval_key text,p_occurrence_key text,p_scheduled_for timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_check jsonb; v_id uuid;
begin
  v_check:=public.service_revalidate_exam_reminder(p_institute_id,p_exam_id,p_deadline_revision,p_interval_key,p_scheduled_for);
  if not coalesce((v_check->>'relevant')::boolean,false) then return false; end if;
  insert into public.communication_reminder_occurrences(institute_id,reminder_category,resource_type,resource_id,deadline_revision,interval_key,occurrence_key,scheduled_for,status,reason_code)
  values(p_institute_id,'exam_schedule','academic_exam',p_exam_id,p_deadline_revision,p_interval_key,p_occurrence_key,p_scheduled_for,'queued','READY_FOR_DISPATCH')
  on conflict(institute_id,occurrence_key) do nothing returning id into v_id;
  if v_id is null then return false; end if;
  perform private.enqueue_shared_outbox_event(p_institute_id,'exam.approaching','academic_exam',p_exam_id,1,
    jsonb_build_object('source','system','revision',p_deadline_revision),'exam_reminder:'||p_occurrence_key,p_scheduled_for);
  return true;
end;
$$;
revoke all on function public.service_record_exam_reminder_occurrence(uuid,uuid,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.service_record_exam_reminder_occurrence(uuid,uuid,text,text,text,timestamptz) to service_role;
