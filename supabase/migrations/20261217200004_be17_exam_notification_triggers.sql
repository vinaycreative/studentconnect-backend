create or replace function private.emit_exam_notification_events()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and old.status is distinct from new.status and new.status='scheduled' then
    perform public.create_exam_publication_notifications(new.institute_id,new.id);
  end if;
  if tg_op='UPDATE' and old.results_published_at is null and new.results_published_at is not null then
    insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
    select new.institute_id,s.id,'results_published',new.name,'Results for this examination are available.',
      'exam_results_published:'||new.id::text||':'||s.id::text,
      jsonb_build_object('resource_type','academic_exam_result','resource_id',new.id,'action','view')
    from (select distinct r.enrollment_id from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id where r.institute_id=new.institute_id and p.exam_id=new.id) eligible
    join public.student_enrollments e on e.institute_id=new.institute_id and e.id=eligible.enrollment_id
    join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.auth_id is not null and s.status='active'
    on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function private.emit_exam_notification_events() from public,anon,authenticated;

create trigger trg_academic_exam_publication_notifications
  after update of status on public.academic_exams
  for each row when (old.status is distinct from new.status and new.status='scheduled')
  execute function private.emit_exam_notification_events();

create trigger trg_academic_exam_result_notifications
  after update of results_published_at on public.academic_exams
  for each row when (old.results_published_at is null and new.results_published_at is not null)
  execute function private.emit_exam_notification_events();
