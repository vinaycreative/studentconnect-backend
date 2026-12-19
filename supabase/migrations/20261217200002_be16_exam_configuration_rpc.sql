create or replace function public.configure_online_academic_exam(
  p_institute_id uuid, p_exam_id uuid, p_purpose text, p_availability_starts_at timestamptz,
  p_availability_ends_at timestamptz, p_duration_minutes integer, p_max_attempts integer,
  p_shuffle_questions boolean, p_shuffle_options boolean, p_result_visibility text, p_answer_visibility text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype;
begin
  if p_institute_id not in (select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  if p_purpose not in ('competitive','practice') then raise exception 'EXAM_PURPOSE_INVALID' using errcode='22023'; end if;
  if p_availability_ends_at <= p_availability_starts_at or (p_duration_minutes is not null and p_duration_minutes < 1) or p_max_attempts < 0 then raise exception 'EXAM_CONFIGURATION_INVALID' using errcode='22023'; end if;
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if v_exam.status <> 'draft' then raise exception 'EXAM_IMMUTABLE' using errcode='55000'; end if;
  update public.academic_exams set delivery_mode='online', purpose=p_purpose,
    availability_starts_at=p_availability_starts_at, availability_ends_at=p_availability_ends_at,
    duration_minutes=p_duration_minutes, max_attempts=case when p_purpose='competitive' then 1 else p_max_attempts end,
    shuffle_questions=p_shuffle_questions, shuffle_options=p_shuffle_options,
    result_visibility=p_result_visibility, answer_visibility=p_answer_visibility
  where institute_id=p_institute_id and id=p_exam_id;
  return jsonb_build_object('exam_id',p_exam_id,'delivery_mode','online','purpose',p_purpose);
end $$;
revoke all on function public.configure_online_academic_exam(uuid,uuid,text,timestamptz,timestamptz,integer,integer,boolean,boolean,text,text) from public,anon;
grant execute on function public.configure_online_academic_exam(uuid,uuid,text,timestamptz,timestamptz,integer,integer,boolean,boolean,text,text) to authenticated;

create or replace function public.set_academic_exam_questions(p_institute_id uuid,p_exam_id uuid,p_paper_id uuid,p_questions jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_row jsonb; v_count integer:=0;
begin
  if p_institute_id not in (select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  if jsonb_typeof(p_questions)<>'array' then raise exception 'EXAM_QUESTIONS_INVALID' using errcode='22023'; end if;
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if v_exam.status<>'draft' or v_exam.delivery_mode<>'online' then raise exception 'EXAM_IMMUTABLE' using errcode='55000'; end if;
  if not exists(select 1 from public.academic_exam_subjects where institute_id=p_institute_id and id=p_paper_id and exam_id=p_exam_id) then raise exception 'EXAM_PAPER_NOT_FOUND' using errcode='P0002'; end if;
  delete from public.academic_exam_question_links where institute_id=p_institute_id and exam_id=p_exam_id and exam_subject_id=p_paper_id;
  for v_row in select value from jsonb_array_elements(p_questions) loop
    insert into public.academic_exam_question_links(institute_id,exam_id,exam_subject_id,question_id,question_order,marks,negative_marks)
    values(p_institute_id,p_exam_id,p_paper_id,(v_row->>'question_id')::uuid,(v_row->>'question_order')::integer,(v_row->>'marks')::numeric,coalesce((v_row->>'negative_marks')::numeric,0));
    v_count:=v_count+1;
  end loop;
  return jsonb_build_object('exam_id',p_exam_id,'paper_id',p_paper_id,'question_count',v_count);
end $$;
revoke all on function public.set_academic_exam_questions(uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.set_academic_exam_questions(uuid,uuid,uuid,jsonb) to authenticated;
