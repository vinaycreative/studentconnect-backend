-- SP-BE-05: enforce student institute eligibility for direct authenticated access.
-- Student ownership checks live in narrowly scoped definer helpers to avoid nested caller RLS.
create or replace function private.student_can_access_institute_module(p_institute_id uuid,p_feature_key text default null)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_owner uuid; v_sub public.platform_subscriptions%rowtype; v_enabled boolean;
begin
  if auth.uid() is null then return false; end if;
  if not exists(select 1 from public.students s where s.institute_id=p_institute_id and s.auth_id=auth.uid() and s.status='active') then return false; end if;
  if not exists(select 1 from public.institutes i where i.id=p_institute_id and i.status='active') then return false; end if;
  v_owner:=private.resolve_institute_owner_auth_id(p_institute_id);if v_owner is null then return false;end if;
  select * into v_sub from private.resolve_owner_effective_subscription(v_owner);if v_sub.id is null then return false;end if;
  select e.is_enabled into v_enabled from private.resolve_owner_feature_entitlement(v_sub.id,v_sub.plan_version_id,'student_portal.enabled') e;if coalesce(v_enabled,false) is not true then return false;end if;
  if p_feature_key is not null and p_feature_key<>'student_portal.enabled' then select e.is_enabled into v_enabled from private.resolve_owner_feature_entitlement(v_sub.id,v_sub.plan_version_id,p_feature_key) e;if coalesce(v_enabled,false) is not true then return false;end if;end if;
  return true;
exception when others then return false;
end $$;
revoke all on function private.student_can_access_institute_module(uuid,text) from public,anon;
grant execute on function private.student_can_access_institute_module(uuid,text) to authenticated,service_role;

create or replace function private.student_can_access_student_record(p_institute_id uuid,p_student_id uuid,p_feature_key text default null)
returns boolean language sql stable security definer set search_path='' as $$
  select private.student_can_access_institute_module(p_institute_id,p_feature_key)
    and exists(select 1 from public.students s where s.institute_id=p_institute_id and s.id=p_student_id and s.auth_id=auth.uid() and s.status='active')
$$;
revoke all on function private.student_can_access_student_record(uuid,uuid,text) from public,anon;
grant execute on function private.student_can_access_student_record(uuid,uuid,text) to authenticated,service_role;

create or replace function private.student_can_access_exam_attempt(p_institute_id uuid,p_attempt_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.student_can_access_institute_module(p_institute_id,'academic.enabled')
    and exists(select 1 from public.academic_exam_attempts a join public.students s on s.institute_id=a.institute_id and s.id=a.student_id
      where a.institute_id=p_institute_id and a.id=p_attempt_id and s.auth_id=auth.uid() and s.status='active')
$$;
revoke all on function private.student_can_access_exam_attempt(uuid,uuid) from public,anon;
grant execute on function private.student_can_access_exam_attempt(uuid,uuid) to authenticated,service_role;

drop policy student_own_notifications_read on public.institute_notifications;
create policy student_own_notifications_read on public.institute_notifications for select to authenticated using(student_id is not null and private.student_can_access_student_record(institute_id,student_id));
drop policy student_own_notifications_update on public.institute_notifications;
create policy student_own_notifications_update on public.institute_notifications for update to authenticated
using(student_id is not null and private.student_can_access_student_record(institute_id,student_id))
with check(student_id is not null and private.student_can_access_student_record(institute_id,student_id));

drop policy student_achievements_self_read on public.student_achievements;
create policy student_achievements_self_read on public.student_achievements for select to authenticated using(private.student_can_access_student_record(institute_id,student_id,'academic.enabled'));
drop policy student_achievement_consents_self_read on public.student_achievement_consents;
create policy student_achievement_consents_self_read on public.student_achievement_consents for select to authenticated using(private.student_can_access_student_record(institute_id,student_id,'academic.enabled'));
drop policy exam_attempt_student_read on public.academic_exam_attempts;
create policy exam_attempt_student_read on public.academic_exam_attempts for select to authenticated using(private.student_can_access_student_record(institute_id,student_id,'academic.enabled'));
drop policy exam_answer_student_read on public.academic_exam_attempt_answers;
create policy exam_answer_student_read on public.academic_exam_attempt_answers for select to authenticated using(private.student_can_access_exam_attempt(institute_id,attempt_id));

create or replace function public.record_student_achievement_consent(p_achievement_id uuid,p_fields text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_student public.students%rowtype; v_achievement public.student_achievements%rowtype; v_id uuid; v_name text;
begin
  select * into v_achievement from public.student_achievements where id=p_achievement_id;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002'; end if;
  if not private.student_can_access_student_record(v_achievement.institute_id,v_achievement.student_id,'academic.enabled') then raise exception 'STUDENT_ACCESS_DENIED' using errcode='42501'; end if;
  select s.* into v_student from public.students s where s.institute_id=v_achievement.institute_id and s.id=v_achievement.student_id and s.auth_id=auth.uid() and s.status='active' for update;
  if not found then raise exception 'STUDENT_ACCESS_DENIED' using errcode='42501'; end if;
  if v_student.date_of_birth is null or v_student.date_of_birth>(current_date-interval '18 years')::date then raise exception 'GUARDIAN_CONSENT_REQUIRED' using errcode='42501'; end if;
  if v_achievement.status not in('verified','approved','unpublished') then raise exception 'ACHIEVEMENT_NOT_CONSENTABLE' using errcode='55000'; end if;
  if coalesce(cardinality(p_fields),0)=0 or exists(select 1 from unnest(p_fields) f where f not in('name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline')) then raise exception 'ACHIEVEMENT_CONSENT_FIELDS_INVALID' using errcode='22023'; end if;
  if exists(select 1 from public.student_achievement_consents where achievement_id=p_achievement_id and status='active') then raise exception 'ACHIEVEMENT_CONSENT_ALREADY_ACTIVE' using errcode='23505'; end if;
  v_name:=concat_ws(' ',v_student.first_name,v_student.last_name);
  insert into public.student_achievement_consents(institute_id,achievement_id,student_id,consenting_party_type,consenting_party_name,permitted_fields,granted_by_student_auth_id)
  values(v_achievement.institute_id,p_achievement_id,v_student.id,'student',v_name,p_fields,auth.uid()) returning id into v_id;
  return jsonb_build_object('consent_id',v_id,'status','active','permitted_fields',p_fields,'granted_at',now());
end $$;
revoke all on function public.record_student_achievement_consent(uuid,text[]) from public,anon;
grant execute on function public.record_student_achievement_consent(uuid,text[]) to authenticated;
