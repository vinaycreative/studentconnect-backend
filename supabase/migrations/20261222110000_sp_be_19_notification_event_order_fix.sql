-- Correct event ordering: an initial examination schedule is its publication,
-- while a ranking is published only after its participant entries exist.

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

drop trigger if exists trg_sp_be19_ranking_notification on public.academic_exam_ranking_entries;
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
create trigger trg_sp_be19_ranking_notification after insert on public.academic_exam_ranking_entries
for each row execute function private.emit_ranking_student_notification();
