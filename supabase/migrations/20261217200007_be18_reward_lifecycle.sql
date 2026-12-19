create or replace function public.manage_academic_exam_reward(p_institute_id uuid,p_exam_id uuid,p_action text,p_reward_id uuid default null,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_reward public.academic_exam_rewards%rowtype; v_member uuid; v_scope text; v_scope_id uuid;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id); perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id for update;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if not private.can_access_academic_exam(p_institute_id,p_exam_id) then raise exception 'EXAM_SCOPE_DENIED' using errcode='42501'; end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  if p_action='create' then
    if v_exam.status<>'draft' or not v_exam.rankings_enabled then raise exception 'REWARD_CONFIGURATION_CLOSED' using errcode='55000'; end if;
    v_scope:=p_payload->>'scope_type';
    if not v_scope=any(v_exam.ranking_scopes) then raise exception 'REWARD_SCOPE_NOT_ENABLED' using errcode='23514'; end if;
    v_scope_id:=nullif(p_payload->>'scope_id','')::uuid;
    if (v_scope='institute' and v_scope_id is not null) or (v_scope<>'institute' and v_scope_id is null) then raise exception 'REWARD_SCOPE_INVALID' using errcode='22023'; end if;
    if v_scope='batch' and not exists(select 1 from public.academic_exam_batches where institute_id=p_institute_id and exam_id=p_exam_id and batch_id=v_scope_id) then raise exception 'REWARD_SCOPE_INVALID' using errcode='23503'; end if;
    if v_scope='branch' and not exists(select 1 from public.academic_exam_batches eb join public.academic_batches b on b.institute_id=eb.institute_id and b.id=eb.batch_id where eb.institute_id=p_institute_id and eb.exam_id=p_exam_id and b.branch_id=v_scope_id) then raise exception 'REWARD_SCOPE_INVALID' using errcode='23503'; end if;
    insert into public.academic_exam_rewards(institute_id,exam_id,scope_type,batch_id,branch_id,rank_from,rank_through,name,description,value_amount,currency,created_by)
    values(p_institute_id,p_exam_id,v_scope,case when v_scope='batch' then v_scope_id end,case when v_scope='branch' then v_scope_id end,(p_payload->>'rank_from')::integer,(p_payload->>'rank_through')::integer,btrim(p_payload->>'name'),nullif(p_payload->>'description',''),nullif(p_payload->>'value_amount','')::numeric,nullif(p_payload->>'currency',''),v_member)
    returning * into v_reward;
    return to_jsonb(v_reward);
  elsif p_action='update' then
    if v_exam.status<>'draft' then raise exception 'REWARD_CONFIGURATION_CLOSED' using errcode='55000'; end if;
    update public.academic_exam_rewards set name=btrim(p_payload->>'name'),description=nullif(p_payload->>'description',''),rank_from=(p_payload->>'rank_from')::integer,rank_through=(p_payload->>'rank_through')::integer,value_amount=nullif(p_payload->>'value_amount','')::numeric,currency=nullif(p_payload->>'currency','')
      where institute_id=p_institute_id and exam_id=p_exam_id and id=p_reward_id and status='draft' returning * into v_reward;
    if not found then raise exception 'EXAM_REWARD_NOT_FOUND' using errcode='P0002'; end if;
    return to_jsonb(v_reward);
  elsif p_action='delete' then
    if v_exam.status<>'draft' then raise exception 'REWARD_CONFIGURATION_CLOSED' using errcode='55000'; end if;
    delete from public.academic_exam_rewards where institute_id=p_institute_id and exam_id=p_exam_id and id=p_reward_id and status='draft';
    if not found then raise exception 'EXAM_REWARD_NOT_FOUND' using errcode='P0002'; end if;
    return jsonb_build_object('reward_id',p_reward_id,'deleted',true);
  elsif p_action='cancel' then
    if not private.has_institute_permission(p_institute_id,'academic.exams.correct') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
    update public.academic_exam_rewards set status='cancelled',cancelled_at=now(),cancelled_by=v_member,cancellation_reason=nullif(btrim(p_payload->>'reason'),'')
      where institute_id=p_institute_id and exam_id=p_exam_id and id=p_reward_id and status='published' returning * into v_reward;
    if not found then raise exception 'EXAM_REWARD_NOT_FOUND' using errcode='P0002'; end if;
    update public.academic_exam_reward_awards set status='cancelled',updated_at=now(),cancellation_reason=v_reward.cancellation_reason
      where institute_id=p_institute_id and reward_id=p_reward_id and status in('pending','confirmed');
    return to_jsonb(v_reward);
  else raise exception 'EXAM_REWARD_ACTION_INVALID' using errcode='22023'; end if;
end $$;
revoke all on function public.manage_academic_exam_reward(uuid,uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.manage_academic_exam_reward(uuid,uuid,text,uuid,jsonb) to authenticated;

create or replace function public.manage_academic_exam_reward_award(p_institute_id uuid,p_award_id uuid,p_action text,p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_award public.academic_exam_reward_awards%rowtype; v_reward public.academic_exam_rewards%rowtype; v_member uuid;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.exams.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  select * into v_award from public.academic_exam_reward_awards where institute_id=p_institute_id and id=p_award_id for update;
  if not found then raise exception 'EXAM_REWARD_AWARD_NOT_FOUND' using errcode='P0002'; end if;
  select * into v_reward from public.academic_exam_rewards where institute_id=p_institute_id and id=v_award.reward_id for update;
  if not private.can_access_academic_exam(p_institute_id,v_reward.exam_id) then raise exception 'EXAM_SCOPE_DENIED' using errcode='42501'; end if;
  if p_action='confirm' and v_award.status='pending' then
    update public.academic_exam_reward_awards set status='confirmed',confirmed_by=v_member,confirmed_at=now(),updated_at=now() where id=p_award_id returning * into v_award;
  elsif p_action='distribute' and v_award.status='confirmed' then
    update public.academic_exam_reward_awards set status='distributed',distributed_by=v_member,distributed_at=now(),updated_at=now() where id=p_award_id returning * into v_award;
  elsif p_action='cancel' and v_award.status in('pending','confirmed') and nullif(btrim(p_reason),'') is not null then
    if not private.has_institute_permission(p_institute_id,'academic.exams.correct') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
    update public.academic_exam_reward_awards set status='cancelled',cancellation_reason=btrim(p_reason),updated_at=now() where id=p_award_id returning * into v_award;
  else raise exception 'EXAM_REWARD_AWARD_TRANSITION_INVALID' using errcode='55000'; end if;
  return to_jsonb(v_award);
end $$;
revoke all on function public.manage_academic_exam_reward_award(uuid,uuid,text,text) from public,anon;
grant execute on function public.manage_academic_exam_reward_award(uuid,uuid,text,text) to authenticated;

create or replace function private.publish_exam_rewards_on_schedule()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status is distinct from new.status and new.status='scheduled' then
    update public.academic_exam_rewards set status='published',published_at=now()
      where institute_id=new.institute_id and exam_id=new.id and status='draft';
  end if;
  return new;
end $$;
revoke all on function private.publish_exam_rewards_on_schedule() from public,anon,authenticated;
create trigger trg_publish_exam_rewards_on_schedule after update of status on public.academic_exams
  for each row when(old.status is distinct from new.status and new.status='scheduled') execute function private.publish_exam_rewards_on_schedule();
