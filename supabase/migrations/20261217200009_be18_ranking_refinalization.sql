alter table public.academic_exam_rankings
  add column refinalization_reason text,
  add constraint chk_exam_rank_refinalization_reason
    check (refinalization_reason is null or nullif(btrim(refinalization_reason),'') is not null),
  add constraint fk_exam_rank_superseded_by
    foreign key (institute_id,superseded_by) references public.academic_exam_rankings(institute_id,id) on delete restrict;

drop function public.finalize_academic_exam_rankings(uuid,uuid);

create function public.finalize_academic_exam_rankings(p_institute_id uuid,p_exam_id uuid,p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_exam public.academic_exams%rowtype;
  v_member uuid;
  v_scope text;
  v_scope_id uuid;
  v_rank_id uuid;
  v_previous_id uuid;
  v_version integer;
  v_count integer;
  v_created integer:=0;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if not private.can_access_academic_exam(p_institute_id,p_exam_id) then raise exception 'EXAM_SCOPE_DENIED' using errcode='42501'; end if;
  if not v_exam.rankings_enabled then raise exception 'EXAM_RANKINGS_DISABLED' using errcode='55000'; end if;
  if v_exam.purpose='practice' or v_exam.status<>'completed' or v_exam.results_published_at is null then raise exception 'EXAM_RANKING_NOT_READY' using errcode='55000'; end if;
  if v_exam.delivery_mode='online' and v_exam.availability_ends_at>now() then raise exception 'EXAM_NOT_CLOSED' using errcode='55000'; end if;
  if exists(select 1 from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id where r.institute_id=p_institute_id and p.exam_id=p_exam_id and (r.attendance_status='pending' or (r.attendance_status='present' and r.marks_obtained is null))) then raise exception 'EXAM_RESULTS_INCOMPLETE' using errcode='55000'; end if;
  if exists(select 1 from public.academic_exam_rankings where institute_id=p_institute_id and exam_id=p_exam_id and status='finalized') and nullif(btrim(p_reason),'') is null then
    raise exception 'RANKING_REFINALIZATION_REASON_REQUIRED' using errcode='22023';
  end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  for v_scope in select unnest(v_exam.ranking_scopes) loop
    for v_scope_id in
      select distinct case when v_scope='batch' then b.id when v_scope='branch' then b.branch_id else null end
      from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id
      join public.student_batch_assignments ba on ba.institute_id=r.institute_id and ba.id=r.batch_assignment_id
      join public.academic_batches b on b.institute_id=ba.institute_id and b.id=ba.batch_id
      where r.institute_id=p_institute_id and p.exam_id=p_exam_id and r.attendance_status in('present','absent')
      union select null::uuid where v_scope='institute'
    loop
      if v_scope='institute' then v_scope_id:=null; end if;
      select id into v_previous_id from public.academic_exam_rankings where institute_id=p_institute_id and exam_id=p_exam_id and scope_type=v_scope and coalesce(batch_id,branch_id) is not distinct from v_scope_id and status='finalized' for update;
      select coalesce(max(version),0)+1 into v_version from public.academic_exam_rankings where institute_id=p_institute_id and exam_id=p_exam_id and scope_type=v_scope and coalesce(batch_id,branch_id) is not distinct from v_scope_id;
      if v_previous_id is not null then update public.academic_exam_rankings set status='superseded',superseded_at=now() where id=v_previous_id; end if;
      insert into public.academic_exam_rankings(institute_id,exam_id,scope_type,batch_id,branch_id,version,status,participant_count,finalized_by,refinalization_reason)
      values(p_institute_id,p_exam_id,v_scope,case when v_scope='batch' then v_scope_id end,case when v_scope='branch' then v_scope_id end,v_version,'finalized',0,v_member,case when v_previous_id is not null then btrim(p_reason) end) returning id into v_rank_id;
      if v_previous_id is not null then update public.academic_exam_rankings set superseded_by=v_rank_id where id=v_previous_id; end if;
      with paper_totals as (
        select e.student_id,e.id enrollment_id,sum(r.marks_obtained) obtained,sum(p.max_marks) maximum,
          bool_and(r.attendance_status='present' and r.marks_obtained is not null) complete
        from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id
        join public.student_enrollments e on e.institute_id=r.institute_id and e.id=r.enrollment_id
        where r.institute_id=p_institute_id and p.exam_id=p_exam_id
        group by e.student_id,e.id
        having count(*)=(select count(*) from public.academic_exam_subjects p2 where p2.institute_id=p_institute_id and p2.exam_id=p_exam_id)
          and bool_and(r.attendance_status='present' and r.marks_obtained is not null)
      ), memberships as (
        select distinct r.enrollment_id,ba.batch_id,b.branch_id,ba.id assignment_id
        from public.academic_student_exam_results r join public.academic_exam_subjects p on p.institute_id=r.institute_id and p.id=r.exam_subject_id
        join public.student_batch_assignments ba on ba.institute_id=r.institute_id and ba.id=r.batch_assignment_id
        join public.academic_batches b on b.institute_id=ba.institute_id and b.id=ba.batch_id
        where r.institute_id=p_institute_id and p.exam_id=p_exam_id
      ), candidates as (
        select t.student_id,t.enrollment_id,m.assignment_id,m.batch_id,m.branch_id,t.obtained,t.maximum,round(t.obtained*100/t.maximum,2) percentage
        from paper_totals t join memberships m on m.enrollment_id=t.enrollment_id
        where v_scope='institute' or (v_scope='batch' and m.batch_id=v_scope_id) or (v_scope='branch' and m.branch_id=v_scope_id)
      ), ranked as (select *,rank() over(order by obtained desc) rank from candidates)
      insert into public.academic_exam_ranking_entries(institute_id,ranking_id,student_id,enrollment_id,batch_assignment_id,batch_id,branch_id,rank,obtained_marks,maximum_marks,percentage)
      select p_institute_id,v_rank_id,student_id,enrollment_id,assignment_id,batch_id,branch_id,rank,obtained,maximum,percentage from ranked;
      get diagnostics v_count=row_count;
      update public.academic_exam_rankings set participant_count=v_count where id=v_rank_id;
      v_created:=v_created+1;
      insert into public.academic_exam_reward_awards(institute_id,reward_id,ranking_id,ranking_entry_id)
      select p_institute_id,re.id,v_rank_id,entry.id
      from public.academic_exam_rewards re join public.academic_exam_ranking_entries entry on entry.institute_id=re.institute_id and entry.ranking_id=v_rank_id
      where re.institute_id=p_institute_id and re.exam_id=p_exam_id and re.status='published' and re.scope_type=v_scope
        and entry.rank between re.rank_from and re.rank_through
        and (v_scope='institute' or (v_scope='batch' and re.batch_id=v_scope_id) or (v_scope='branch' and re.branch_id=v_scope_id));
    end loop;
  end loop;
  return jsonb_build_object('exam_id',p_exam_id,'rankings_created',v_created,'refinalized',p_reason is not null,'reason',case when p_reason is not null then btrim(p_reason) end);
end $$;
revoke all on function public.finalize_academic_exam_rankings(uuid,uuid,text) from public,anon;
grant execute on function public.finalize_academic_exam_rankings(uuid,uuid,text) to authenticated;
