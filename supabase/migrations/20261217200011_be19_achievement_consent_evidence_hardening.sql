-- BE-19: require verified consent evidence to remain a private, available file.
-- Capture the achievement state before the withdrawal trigger changes publication state.

create or replace function public.record_guardian_achievement_consent(p_achievement_id uuid,p_guardian_name text,p_relationship text,p_document_id uuid,p_fields text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_achievement public.student_achievements%rowtype; v_student public.students%rowtype; v_member uuid; v_consent_id uuid;
begin
  select * into v_achievement from public.student_achievements where id=p_achievement_id for update;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002'; end if;
  if not private.has_institute_permission(v_achievement.institute_id,'academic.achievements.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select * into v_student from public.students where institute_id=v_achievement.institute_id and id=v_achievement.student_id;
  if v_student.date_of_birth is not null and v_student.date_of_birth<(current_date-interval '18 years')::date then raise exception 'STUDENT_CONSENT_REQUIRED' using errcode='42501'; end if;
  if not exists(select 1 from jsonb_array_elements(v_student.guardian_details) g where lower(btrim(g->>'name'))=lower(btrim(p_guardian_name)) and lower(btrim(g->>'relationship'))=lower(btrim(p_relationship))) then raise exception 'GUARDIAN_NOT_ON_STUDENT_PROFILE' using errcode='23514'; end if;
  if not exists(
    select 1 from public.student_documents d
    join public.shared_files f on f.institute_id=d.institute_id and f.id=d.file_id
    where d.institute_id=v_student.institute_id and d.student_id=v_student.id and d.id=p_document_id
      and d.document_type='achievement_public_consent' and d.verification_status='verified'
      and f.visibility='private' and f.status='available' and f.deleted_at is null
  ) then raise exception 'VERIFIED_PRIVATE_GUARDIAN_CONSENT_DOCUMENT_REQUIRED' using errcode='23514'; end if;
  if coalesce(cardinality(p_fields),0)=0 or exists(select 1 from unnest(p_fields) f where f not in('name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline')) then raise exception 'ACHIEVEMENT_CONSENT_FIELDS_INVALID' using errcode='22023'; end if;
  if exists(select 1 from public.student_achievement_consents where achievement_id=p_achievement_id and status='active') then raise exception 'ACHIEVEMENT_CONSENT_ALREADY_ACTIVE' using errcode='23505'; end if;
  v_member:=private.current_institute_member_id(v_student.institute_id);
  insert into public.student_achievement_consents(institute_id,achievement_id,student_id,consenting_party_type,consenting_party_name,guardian_relationship,permitted_fields,evidence_document_id,granted_by_member_id)
  values(v_student.institute_id,p_achievement_id,v_student.id,'guardian',btrim(p_guardian_name),btrim(p_relationship),p_fields,p_document_id,v_member) returning id into v_consent_id;
  return jsonb_build_object('consent_id',v_consent_id,'status','active','permitted_fields',p_fields,'evidence_document_id',p_document_id,'granted_at',now());
end $$;
revoke all on function public.record_guardian_achievement_consent(uuid,text,text,uuid,text[]) from public,anon;
grant execute on function public.record_guardian_achievement_consent(uuid,text,text,uuid,text[]) to authenticated;

create or replace function public.withdraw_student_achievement_consent(p_achievement_id uuid,p_reason text default 'Withdrawn by student')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_consent public.student_achievement_consents%rowtype; v_student_auth uuid; v_old text;
begin
  select s.auth_id into v_student_auth from public.student_achievements a join public.students s on s.institute_id=a.institute_id and s.id=a.student_id where a.id=p_achievement_id;
  if not found or v_student_auth is distinct from auth.uid() then raise exception 'STUDENT_ACCESS_DENIED' using errcode='42501'; end if;
  select * into v_consent from public.student_achievement_consents where achievement_id=p_achievement_id and status='active' for update;
  if not found then raise exception 'ACTIVE_CONSENT_NOT_FOUND' using errcode='P0002'; end if;
  if v_consent.consenting_party_type<>'student' then raise exception 'GUARDIAN_WITHDRAWAL_REQUIRES_INSTITUTE_REVIEW' using errcode='42501'; end if;
  select status into v_old from public.student_achievements where id=p_achievement_id for update;
  update public.student_achievement_consents set status='withdrawn',withdrawn_at=now(),withdrawn_by_student_auth_id=auth.uid(),withdrawal_reason=coalesce(nullif(btrim(p_reason),''),'Withdrawn by student') where id=v_consent.id;
  if v_old='published' then update public.student_achievements set status='unpublished',unpublished_at=now(),public_display='{}',is_featured=false where id=p_achievement_id; end if;
  perform private.log_student_achievement_event(v_consent.institute_id,p_achievement_id,'student_auth',null,auth.uid(),'consent_withdrawn',v_old,case when v_old='published' then 'unpublished' else v_old end,coalesce(nullif(btrim(p_reason),''),'Withdrawn by student'));
  return jsonb_build_object('achievement_id',p_achievement_id,'consent_status','withdrawn','public_access_revoked',true);
end $$;
revoke all on function public.withdraw_student_achievement_consent(uuid,text) from public,anon;
grant execute on function public.withdraw_student_achievement_consent(uuid,text) to authenticated;
