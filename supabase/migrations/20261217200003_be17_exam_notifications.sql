create table public.institute_notifications (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null references public.institutes(id) on delete restrict,
  student_id uuid,
  member_id uuid,
  notification_type text not null,
  title text not null,
  message text not null,
  event_key text not null,
  action_data jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  constraint fk_institute_notification_student foreign key(institute_id,student_id) references public.students(institute_id,id) on delete restrict,
  constraint fk_institute_notification_member foreign key(institute_id,member_id) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_institute_notifications_tenant_id unique(institute_id,id),
  constraint chk_notification_single_recipient check ((student_id is null) <> (member_id is null)),
  constraint chk_notification_title check (length(btrim(title)) between 1 and 200),
  constraint chk_notification_expiry check (expires_at is null or expires_at > created_at),
  constraint chk_notification_action_data check (jsonb_typeof(action_data)='object')
);
create unique index uq_notification_student_event on public.institute_notifications(institute_id,student_id,event_key) where student_id is not null;
create unique index uq_notification_member_event on public.institute_notifications(institute_id,member_id,event_key) where member_id is not null;
create index idx_notification_student_created on public.institute_notifications(institute_id,student_id,created_at desc,id desc) where student_id is not null;
create index idx_notification_student_unread on public.institute_notifications(institute_id,student_id,created_at desc) where student_id is not null and read_at is null;

alter table public.institute_notifications enable row level security;
revoke all on public.institute_notifications from anon,authenticated;
grant select on public.institute_notifications to authenticated;
grant update(read_at) on public.institute_notifications to authenticated;
create policy student_own_notifications_read on public.institute_notifications for select to authenticated
  using (student_id is not null and exists(select 1 from public.students s where s.institute_id=institute_notifications.institute_id and s.id=institute_notifications.student_id and s.auth_id=auth.uid()));
create policy student_own_notifications_update on public.institute_notifications for update to authenticated
  using (student_id is not null and exists(select 1 from public.students s where s.institute_id=institute_notifications.institute_id and s.id=institute_notifications.student_id and s.auth_id=auth.uid()))
  with check (student_id is not null and exists(select 1 from public.students s where s.institute_id=institute_notifications.institute_id and s.id=institute_notifications.student_id and s.auth_id=auth.uid()));
create policy member_exam_notifications_read on public.institute_notifications for select to authenticated
  using (member_id=private.current_institute_member_id(institute_id) and private.has_institute_permission(institute_id,'academic.exams.read'));

create or replace function public.create_exam_publication_notifications(p_institute_id uuid,p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_type text; v_count integer;
begin
  if p_institute_id not in (select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if v_exam.status not in ('scheduled','in_progress') then raise exception 'EXAM_NOT_PUBLISHED' using errcode='55000'; end if;
  v_type:=case when v_exam.purpose='practice' then 'practice_test_available' when v_exam.delivery_mode='online' then 'online_exam_published' else 'exam_scheduled' end;
  insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
  select p_institute_id,s.id,v_type,v_exam.name,
    case when v_exam.purpose='practice' then 'A new practice test is available.' else 'An examination has been scheduled.' end,
    'exam_published:'||p_exam_id::text||':'||s.id::text,
    jsonb_build_object('resource_type','academic_exam','resource_id',p_exam_id,'action','view')
  from (select distinct r.enrollment_id from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id where r.institute_id=p_institute_id and p.exam_id=p_exam_id) eligible
  join public.student_enrollments e on e.institute_id=p_institute_id and e.id=eligible.enrollment_id
  join public.students s on s.institute_id=e.institute_id and s.id=e.student_id and s.status='active'
  where s.auth_id is not null
  on conflict do nothing;
  get diagnostics v_count=row_count;
  return jsonb_build_object('created',v_count,'event_type',v_type);
end $$;
revoke all on function public.create_exam_publication_notifications(uuid,uuid) from public,anon;
grant execute on function public.create_exam_publication_notifications(uuid,uuid) to authenticated;
