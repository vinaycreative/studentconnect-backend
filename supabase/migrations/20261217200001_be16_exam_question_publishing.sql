create table public.academic_exam_question_links (
  institute_id uuid not null,
  exam_id uuid not null,
  exam_subject_id uuid not null,
  question_id uuid not null,
  question_order integer not null,
  marks numeric(8,2) not null,
  negative_marks numeric(8,2) not null default 0,
  created_at timestamptz not null default now(),
  constraint pk_academic_exam_question_links primary key(exam_subject_id,question_id),
  constraint fk_exam_question_link_exam foreign key(institute_id,exam_id) references public.academic_exams(institute_id,id) on delete restrict,
  constraint fk_exam_question_link_paper foreign key(institute_id,exam_subject_id) references public.academic_exam_subjects(institute_id,id) on delete restrict,
  constraint fk_exam_question_link_question foreign key(institute_id,question_id) references public.academic_questions(institute_id,id) on delete restrict,
  constraint chk_exam_question_link_order check(question_order >= 0),
  constraint chk_exam_question_link_marks check(marks > 0 and negative_marks >= 0),
  constraint uq_exam_question_link_order unique(exam_subject_id,question_order)
);
create index idx_exam_question_links_exam on public.academic_exam_question_links(institute_id,exam_id,exam_subject_id,question_order);
alter table public.academic_exam_question_links enable row level security;
grant select,insert,update,delete on public.academic_exam_question_links to authenticated;
create policy exam_question_links_staff on public.academic_exam_question_links for all to authenticated
  using (private.can_access_academic_exam(institute_id,exam_id) and private.has_institute_permission(institute_id,'academic.exams.manage'))
  with check (private.can_access_academic_exam(institute_id,exam_id) and private.has_institute_permission(institute_id,'academic.exams.manage'));

create or replace function public.publish_online_academic_exam(p_institute_id uuid,p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_member uuid; v_exam_result jsonb;
begin
  if p_institute_id not in (select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if v_exam.delivery_mode <> 'online' then raise exception 'ONLINE_EXAM_REQUIRED' using errcode='22023'; end if;
  if v_exam.status <> 'draft' then raise exception 'EXAM_IMMUTABLE' using errcode='55000'; end if;
  if v_exam.availability_starts_at is null or v_exam.availability_ends_at is null then raise exception 'EXAM_AVAILABILITY_REQUIRED' using errcode='23514'; end if;
  if not exists(select 1 from public.academic_exam_question_links l where l.institute_id=p_institute_id and l.exam_id=p_exam_id) then raise exception 'EXAM_QUESTIONS_REQUIRED' using errcode='23514'; end if;
  if exists(select 1 from public.academic_exam_subjects p where p.institute_id=p_institute_id and p.exam_id=p_exam_id and not exists(select 1 from public.academic_exam_question_links l where l.institute_id=p_institute_id and l.exam_subject_id=p.id)) then
    raise exception 'EXAM_PAPER_QUESTIONS_REQUIRED' using errcode='23514';
  end if;
  insert into public.academic_exam_question_snapshots(institute_id,exam_id,exam_subject_id,source_question_id,question_order,question_type,content,options,correct_option_ids,explanation,marks,negative_marks)
  select l.institute_id,l.exam_id,l.exam_subject_id,q.id,l.question_order,q.question_type,q.content,q.options,q.correct_option_ids,q.explanation,l.marks,l.negative_marks
  from public.academic_exam_question_links l join public.academic_questions q on q.institute_id=l.institute_id and q.id=l.question_id
  where l.institute_id=p_institute_id and l.exam_id=p_exam_id and q.status='active';
  if not found then raise exception 'EXAM_QUESTIONS_REQUIRED' using errcode='23514'; end if;
  v_exam_result := public.manage_academic_exam(p_institute_id,'schedule',p_exam_id,'{}'::jsonb);
  v_member := private.current_institute_member_id(p_institute_id);
  return v_exam_result || jsonb_build_object('published_question_count',(select count(*) from public.academic_exam_question_snapshots where institute_id=p_institute_id and exam_id=p_exam_id),'published_by',v_member);
end $$;
revoke all on function public.publish_online_academic_exam(uuid,uuid) from public,anon;
grant execute on function public.publish_online_academic_exam(uuid,uuid) to authenticated;
