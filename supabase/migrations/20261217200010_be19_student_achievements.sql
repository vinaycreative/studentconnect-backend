-- BE-19: verified achievement history and consent-gated public recognition.
-- Achievements reference BE-18 ranking entries and rewards; academic values remain authoritative there.

insert into public.institute_permissions(key,module,description) values
  ('academic.achievements.read','academic','View verified student achievements within academic scope'),
  ('academic.achievements.manage','academic','Manage private student achievement records and consent evidence'),
  ('academic.achievements.publish','academic','Approve and publish consented student achievements')
on conflict(key) do nothing;

insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r
join public.institute_permissions p on p.key in('academic.achievements.read','academic.achievements.manage','academic.achievements.publish')
where r.system_key='administrator' on conflict(role_id,permission_id) do nothing;
insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r
join public.institute_permissions p on p.key='academic.achievements.read'
where r.system_key='professor' on conflict(role_id,permission_id) do nothing;

alter table public.academic_exam_reward_awards add constraint uq_exam_reward_award_tenant_id unique(institute_id,id);

alter function private.initialize_institute_roles(uuid) rename to initialize_institute_roles_be19_base;
create function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
  v_result:=private.initialize_institute_roles_be19_base(p_institute_id);
  insert into public.institute_role_permissions(institute_id,role_id,permission_id)
  select p_institute_id,r.id,p.id from public.institute_roles r join public.institute_permissions p on
    (r.system_key='administrator' and p.key in('academic.achievements.read','academic.achievements.manage','academic.achievements.publish'))
    or (r.system_key='professor' and p.key='academic.achievements.read')
  where r.institute_id=p_institute_id on conflict(role_id,permission_id) do nothing;
  return v_result;
end $$;
revoke all on function private.initialize_institute_roles(uuid) from public,anon,authenticated;
revoke all on function private.initialize_institute_roles_be19_base(uuid) from public,anon,authenticated;
grant execute on function private.initialize_institute_roles(uuid) to service_role;

create table public.student_achievements(
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  student_id uuid not null,
  ranking_entry_id uuid not null,
  category text not null check(category in('exam_rank','reward_recognition')),
  reward_award_id uuid,
  status text not null default 'verified' check(status in('verified','approved','published','unpublished','invalidated')),
  verified_at timestamptz not null default now(),
  approved_by uuid,
  approved_at timestamptz,
  published_at timestamptz,
  unpublished_at timestamptz,
  invalidated_at timestamptz,
  invalidation_reason text,
  public_display jsonb not null default '{}',
  is_featured boolean not null default false,
  display_order integer not null default 0,
  publish_starts_at timestamptz,
  publish_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_student_achievement_student foreign key(institute_id,student_id) references public.students(institute_id,id) on delete restrict,
  constraint fk_student_achievement_rank_entry foreign key(institute_id,ranking_entry_id) references public.academic_exam_ranking_entries(institute_id,id) on delete restrict,
  constraint fk_student_achievement_reward foreign key(institute_id,reward_award_id) references public.academic_exam_reward_awards(institute_id,id) on delete restrict,
  constraint fk_student_achievement_approver foreign key(institute_id,approved_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_student_achievement_tenant_id unique(institute_id,id),
  constraint chk_student_achievement_reward_kind check((category='reward_recognition')=(reward_award_id is not null)),
  constraint chk_student_achievement_public_status check((status='approved' and approved_at is not null and approved_by is not null) or status in('verified','published','unpublished','invalidated')),
  constraint chk_student_achievement_published check(status<>'published' or published_at is not null),
  constraint chk_student_achievement_window check(publish_ends_at is null or publish_starts_at is null or publish_ends_at>publish_starts_at),
  constraint chk_student_achievement_public_display check(jsonb_typeof(public_display)='object')
);
create unique index uq_student_achievement_rank on public.student_achievements(ranking_entry_id) where category='exam_rank';
create unique index uq_student_achievement_reward on public.student_achievements(reward_award_id) where reward_award_id is not null;
create index idx_student_achievement_student on public.student_achievements(institute_id,student_id,created_at desc,id);
create index idx_student_achievement_entry_status on public.student_achievements(institute_id,ranking_entry_id,status);
create index idx_student_achievement_public on public.student_achievements(institute_id,status,is_featured,display_order,published_at desc) where status='published';

create table public.student_achievement_consents(
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  achievement_id uuid not null,
  student_id uuid not null,
  consenting_party_type text not null check(consenting_party_type in('student','guardian')),
  consenting_party_name text not null,
  guardian_relationship text,
  permitted_fields text[] not null,
  evidence_document_id uuid,
  granted_by_student_auth_id uuid,
  granted_by_member_id uuid,
  status text not null default 'active' check(status in('active','withdrawn')),
  granted_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  withdrawn_by_student_auth_id uuid,
  withdrawn_by_member_id uuid,
  withdrawal_reason text,
  constraint fk_achievement_consent_achievement foreign key(institute_id,achievement_id) references public.student_achievements(institute_id,id) on delete restrict,
  constraint fk_achievement_consent_student foreign key(institute_id,student_id) references public.students(institute_id,id) on delete restrict,
  constraint fk_achievement_consent_document foreign key(institute_id,evidence_document_id) references public.student_documents(institute_id,id) on delete restrict,
  constraint fk_achievement_consent_student_actor foreign key(granted_by_student_auth_id) references public.student_auth(id) on delete restrict,
  constraint fk_achievement_consent_member_actor foreign key(institute_id,granted_by_member_id) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_achievement_consent_withdraw_student foreign key(withdrawn_by_student_auth_id) references public.student_auth(id) on delete restrict,
  constraint fk_achievement_consent_withdraw_member foreign key(institute_id,withdrawn_by_member_id) references public.institute_members(institute_id,id) on delete restrict,
  constraint chk_achievement_consent_fields check(cardinality(permitted_fields)>0 and permitted_fields <@ array['name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline']::text[]),
  constraint chk_achievement_consent_grant_actor check((consenting_party_type='student' and granted_by_student_auth_id is not null and granted_by_member_id is null and evidence_document_id is null) or (consenting_party_type='guardian' and granted_by_member_id is not null and granted_by_student_auth_id is null and evidence_document_id is not null and guardian_relationship is not null)),
  constraint chk_achievement_consent_withdrawal check((status='withdrawn')=(withdrawn_at is not null) and (status='active' or nullif(btrim(withdrawal_reason),'') is not null))
);
create unique index uq_student_achievement_active_consent on public.student_achievement_consents(achievement_id) where status='active';
create index idx_student_achievement_consent_student on public.student_achievement_consents(institute_id,student_id,achievement_id,status);

create table public.student_achievement_events(
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  achievement_id uuid not null,
  actor_type text not null check(actor_type in('institute_member','student_auth','system')),
  actor_member_id uuid,
  actor_student_auth_id uuid,
  action text not null check(action in('generated','approved','published','unpublished','featured','unfeatured','invalidated','consent_withdrawn')),
  previous_status text,
  new_status text,
  reason text,
  event_data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  constraint fk_student_achievement_event_achievement foreign key(institute_id,achievement_id) references public.student_achievements(institute_id,id) on delete restrict,
  constraint fk_student_achievement_event_member foreign key(institute_id,actor_member_id) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_student_achievement_event_student foreign key(actor_student_auth_id) references public.student_auth(id) on delete restrict,
  constraint chk_student_achievement_event_actor check((actor_type='institute_member' and actor_member_id is not null and actor_student_auth_id is null) or (actor_type='student_auth' and actor_student_auth_id is not null and actor_member_id is null) or (actor_type='system' and actor_member_id is null and actor_student_auth_id is null)),
  constraint chk_student_achievement_event_data check(jsonb_typeof(event_data)='object')
);
create index idx_student_achievement_events_history on public.student_achievement_events(institute_id,achievement_id,created_at,id);

alter table public.student_achievements enable row level security;
alter table public.student_achievement_consents enable row level security;
alter table public.student_achievement_events enable row level security;
revoke all on public.student_achievements,public.student_achievement_consents,public.student_achievement_events from anon,authenticated;
grant select on public.student_achievements,public.student_achievement_consents,public.student_achievement_events to authenticated;
create policy student_achievements_staff_read on public.student_achievements for select to authenticated using(
  private.has_institute_permission(student_achievements.institute_id,'academic.achievements.read') and exists(
    select 1 from public.academic_exam_ranking_entries e join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
    where e.institute_id=student_achievements.institute_id and e.id=student_achievements.ranking_entry_id and private.can_access_academic_exam(student_achievements.institute_id,r.exam_id)));
create policy student_achievements_self_read on public.student_achievements for select to authenticated using(
  exists(select 1 from public.students s where s.institute_id=student_achievements.institute_id and s.id=student_achievements.student_id and s.auth_id=auth.uid()));
create policy student_achievement_consents_staff_read on public.student_achievement_consents for select to authenticated using(private.has_institute_permission(institute_id,'academic.achievements.manage'));
create policy student_achievement_consents_self_read on public.student_achievement_consents for select to authenticated using(
  exists(select 1 from public.students s where s.institute_id=student_achievement_consents.institute_id and s.id=student_achievement_consents.student_id and s.auth_id=auth.uid()));
create policy student_achievement_events_staff_read on public.student_achievement_events for select to authenticated using(private.has_institute_permission(institute_id,'academic.achievements.read'));

create or replace function private.log_student_achievement_event(p_institute_id uuid,p_achievement_id uuid,p_actor_type text,p_actor_member_id uuid,p_actor_student_auth_id uuid,p_action text,p_previous text,p_new text,p_reason text default null,p_event_data jsonb default '{}')
returns void language sql security definer set search_path='' as $$
  insert into public.student_achievement_events(institute_id,achievement_id,actor_type,actor_member_id,actor_student_auth_id,action,previous_status,new_status,reason,event_data)
  values(p_institute_id,p_achievement_id,p_actor_type,p_actor_member_id,p_actor_student_auth_id,p_action,p_previous,p_new,p_reason,coalesce(p_event_data,'{}'))
$$;
revoke all on function private.log_student_achievement_event(uuid,uuid,text,uuid,uuid,text,text,text,text,jsonb) from public,anon,authenticated;

create or replace function private.after_student_achievement_generated()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_exam_id uuid; v_exam_name text;
begin
  select r.exam_id,x.name into v_exam_id,v_exam_name from public.academic_exam_ranking_entries e
  join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
  join public.academic_exams x on x.institute_id=r.institute_id and x.id=r.exam_id
  where e.institute_id=new.institute_id and e.id=new.ranking_entry_id;
  perform private.log_student_achievement_event(new.institute_id,new.id,'system',null,null,'generated',null,'verified');
  insert into public.institute_notifications(institute_id,student_id,notification_type,title,message,event_key,action_data)
  select new.institute_id,s.id,'student_achievement_verified','Achievement verified',
    case when new.category='reward_recognition' then 'A confirmed examination reward is now part of your academic achievements.' else 'Your examination rank has been verified.' end,
    'student_achievement_verified:'||new.id::text,jsonb_build_object('resource_type','student_achievement','resource_id',new.id,'action','view')
  from public.students s where s.institute_id=new.institute_id and s.id=new.student_id and s.auth_id is not null
  on conflict do nothing;
  return new;
end $$;
revoke all on function private.after_student_achievement_generated() from public,anon,authenticated;
create trigger trg_student_achievement_generated after insert on public.student_achievements for each row execute function private.after_student_achievement_generated();

create or replace function private.create_reward_student_achievement()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_entry public.academic_exam_ranking_entries%rowtype; v_rank public.academic_exam_rankings%rowtype; v_exam public.academic_exams%rowtype;
begin
  if new.status not in('confirmed','distributed') or (tg_op='UPDATE' and old.status=new.status) then return new; end if;
  select e.* into v_entry from public.academic_exam_ranking_entries e where e.institute_id=new.institute_id and e.id=new.ranking_entry_id;
  select r.* into v_rank from public.academic_exam_rankings r where r.institute_id=v_entry.institute_id and r.id=v_entry.ranking_id;
  select x.* into v_exam from public.academic_exams x where x.institute_id=v_rank.institute_id and x.id=v_rank.exam_id;
  if v_rank.status='finalized' and v_exam.purpose<>'practice' and v_exam.results_published_at is not null then
    insert into public.student_achievements(institute_id,student_id,ranking_entry_id,category,reward_award_id,status)
    values(new.institute_id,v_entry.student_id,v_entry.id,'reward_recognition',new.id,'verified')
    on conflict(reward_award_id) where reward_award_id is not null do nothing;
  end if;
  return new;
end $$;
revoke all on function private.create_reward_student_achievement() from public,anon,authenticated;
create trigger trg_reward_award_student_achievement after insert or update of status on public.academic_exam_reward_awards for each row execute function private.create_reward_student_achievement();

create or replace function public.generate_student_achievements(p_institute_id uuid,p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_exam public.academic_exams%rowtype; v_member uuid; v_rank_count integer:=0; v_reward_count integer:=0;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.achievements.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id); perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=p_exam_id;
  if not found then raise exception 'EXAM_NOT_FOUND' using errcode='P0002'; end if;
  if v_exam.purpose='practice' then raise exception 'PRACTICE_ACHIEVEMENTS_NOT_ALLOWED' using errcode='23514'; end if;
  if v_exam.status='cancelled' or v_exam.results_published_at is null then raise exception 'EXAM_RESULTS_NOT_PUBLISHED' using errcode='55000'; end if;
  if not exists(select 1 from public.academic_exam_rankings where institute_id=p_institute_id and exam_id=p_exam_id and status='finalized') then raise exception 'RANKING_NOT_FINALIZED' using errcode='55000'; end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  with inserted as (
    insert into public.student_achievements(institute_id,student_id,ranking_entry_id,category,status)
    select p_institute_id,e.student_id,e.id,'exam_rank','verified'
    from public.academic_exam_ranking_entries e join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
    where e.institute_id=p_institute_id and r.exam_id=p_exam_id and r.status='finalized' and e.rank between 1 and 3
    on conflict(ranking_entry_id) where category='exam_rank' do nothing returning id
  ) select count(*) into v_rank_count from inserted;
  with inserted as (
    insert into public.student_achievements(institute_id,student_id,ranking_entry_id,category,reward_award_id,status)
    select p_institute_id,e.student_id,e.id,'reward_recognition',a.id,'verified'
    from public.academic_exam_reward_awards a join public.academic_exam_ranking_entries e on e.institute_id=a.institute_id and e.id=a.ranking_entry_id
    join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
    where a.institute_id=p_institute_id and r.exam_id=p_exam_id and r.status='finalized' and a.status in('confirmed','distributed')
    on conflict(reward_award_id) where reward_award_id is not null do nothing returning id
  ) select count(*) into v_reward_count from inserted;
  return jsonb_build_object('exam_id',p_exam_id,'rank_achievements_created',v_rank_count,'reward_achievements_created',v_reward_count,'generated_by',v_member);
end $$;
revoke all on function public.generate_student_achievements(uuid,uuid) from public,anon;
grant execute on function public.generate_student_achievements(uuid,uuid) to authenticated;

create or replace function public.record_student_achievement_consent(p_achievement_id uuid,p_fields text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_student public.students%rowtype; v_achievement public.student_achievements%rowtype; v_id uuid; v_name text;
begin
  select * into v_achievement from public.student_achievements where id=p_achievement_id;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002'; end if;
  select s.* into v_student from public.students s where s.institute_id=v_achievement.institute_id and s.id=v_achievement.student_id and s.auth_id=auth.uid() for update;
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

create or replace function public.withdraw_student_achievement_consent(p_achievement_id uuid,p_reason text default 'Withdrawn by student')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_consent public.student_achievement_consents%rowtype; v_student_auth uuid; v_achievement public.student_achievements%rowtype; v_old text;
begin
  select s.auth_id into v_student_auth from public.student_achievements a join public.students s on s.institute_id=a.institute_id and s.id=a.student_id where a.id=p_achievement_id;
  if not found or v_student_auth is distinct from auth.uid() then raise exception 'STUDENT_ACCESS_DENIED' using errcode='42501'; end if;
  select * into v_achievement from public.student_achievements where id=p_achievement_id;
  select * into v_consent from public.student_achievement_consents where achievement_id=p_achievement_id and status='active' for update;
  if not found then raise exception 'ACTIVE_CONSENT_NOT_FOUND' using errcode='P0002'; end if;
  if v_consent.consenting_party_type<>'student' then raise exception 'GUARDIAN_WITHDRAWAL_REQUIRES_INSTITUTE_REVIEW' using errcode='42501'; end if;
  update public.student_achievement_consents set status='withdrawn',withdrawn_at=now(),withdrawn_by_student_auth_id=auth.uid(),withdrawal_reason=coalesce(nullif(btrim(p_reason),''),'Withdrawn by student') where id=v_consent.id;
  select status into v_old from public.student_achievements where id=p_achievement_id;
  if v_old='published' then update public.student_achievements set status='unpublished',unpublished_at=now(),public_display='{}',is_featured=false where id=p_achievement_id; end if;
  perform private.log_student_achievement_event(v_consent.institute_id,p_achievement_id,'student_auth',null,auth.uid(),'consent_withdrawn',v_old,case when v_old='published' then 'unpublished' else v_old end,coalesce(nullif(btrim(p_reason),''),'Withdrawn by student'));
  return jsonb_build_object('achievement_id',p_achievement_id,'consent_status','withdrawn','public_access_revoked',true);
end $$;
revoke all on function public.withdraw_student_achievement_consent(uuid,text) from public,anon;
grant execute on function public.withdraw_student_achievement_consent(uuid,text) to authenticated;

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
  if not exists(select 1 from public.student_documents d where d.institute_id=v_student.institute_id and d.student_id=v_student.id and d.id=p_document_id and d.document_type='achievement_public_consent' and d.verification_status='verified') then raise exception 'VERIFIED_GUARDIAN_CONSENT_DOCUMENT_REQUIRED' using errcode='23514'; end if;
  if coalesce(cardinality(p_fields),0)=0 or exists(select 1 from unnest(p_fields) f where f not in('name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline')) then raise exception 'ACHIEVEMENT_CONSENT_FIELDS_INVALID' using errcode='22023'; end if;
  if exists(select 1 from public.student_achievement_consents where achievement_id=p_achievement_id and status='active') then raise exception 'ACHIEVEMENT_CONSENT_ALREADY_ACTIVE' using errcode='23505'; end if;
  v_member:=private.current_institute_member_id(v_student.institute_id);
  insert into public.student_achievement_consents(institute_id,achievement_id,student_id,consenting_party_type,consenting_party_name,guardian_relationship,permitted_fields,evidence_document_id,granted_by_member_id)
  values(v_student.institute_id,p_achievement_id,v_student.id,'guardian',btrim(p_guardian_name),btrim(p_relationship),p_fields,p_document_id,v_member) returning id into v_consent_id;
  return jsonb_build_object('consent_id',v_consent_id,'status','active','permitted_fields',p_fields,'evidence_document_id',p_document_id,'granted_at',now());
end $$;
revoke all on function public.record_guardian_achievement_consent(uuid,text,text,uuid,text[]) from public,anon;
grant execute on function public.record_guardian_achievement_consent(uuid,text,text,uuid,text[]) to authenticated;

create or replace function public.manage_student_achievement(p_institute_id uuid,p_achievement_id uuid,p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_achievement public.student_achievements%rowtype; v_student public.students%rowtype; v_rank public.academic_exam_ranking_entries%rowtype; v_run public.academic_exam_rankings%rowtype; v_exam public.academic_exams%rowtype; v_member uuid; v_fields text[]; v_display jsonb:='{}'; v_award public.academic_exam_reward_awards%rowtype; v_old text;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.achievements.publish') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id); perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  select * into v_achievement from public.student_achievements where institute_id=p_institute_id and id=p_achievement_id for update;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002'; end if;
  v_member:=private.current_institute_member_id(p_institute_id); v_old:=v_achievement.status;
  if p_action='approve' then
    if v_achievement.status not in('verified','unpublished') then raise exception 'ACHIEVEMENT_NOT_APPROVABLE' using errcode='55000'; end if;
    update public.student_achievements set status='approved',approved_by=v_member,approved_at=now(),is_featured=false,public_display='{}' where id=p_achievement_id;
    perform private.log_student_achievement_event(p_institute_id,p_achievement_id,'institute_member',v_member,null,'approved',v_old,'approved');
  elsif p_action='publish' then
    if v_achievement.status<>'approved' then raise exception 'ACHIEVEMENT_NOT_APPROVED' using errcode='55000'; end if;
    select * into v_rank from public.academic_exam_ranking_entries where institute_id=p_institute_id and id=v_achievement.ranking_entry_id;
    select * into v_run from public.academic_exam_rankings where institute_id=p_institute_id and id=v_rank.ranking_id;
    select * into v_exam from public.academic_exams where institute_id=p_institute_id and id=v_run.exam_id;
    select * into v_student from public.students where institute_id=p_institute_id and id=v_achievement.student_id;
    if v_run.status<>'finalized' or v_exam.status='cancelled' or v_exam.results_published_at is null then raise exception 'ACHIEVEMENT_SOURCE_NOT_CURRENT' using errcode='55000'; end if;
    if (select count(*) from public.student_achievement_consents c where c.institute_id=p_institute_id and c.achievement_id=p_achievement_id and c.status='active')<>1 then raise exception 'ACTIVE_ACHIEVEMENT_CONSENT_REQUIRED' using errcode='42501'; end if;
    select c.permitted_fields into v_fields from public.student_achievement_consents c where c.institute_id=p_institute_id and c.achievement_id=p_achievement_id and c.status='active';
    if v_student.date_of_birth is null or v_student.date_of_birth>(current_date-interval '18 years')::date then
      if not exists(select 1 from public.student_achievement_consents c where c.achievement_id=p_achievement_id and c.status='active' and c.consenting_party_type='guardian') then raise exception 'GUARDIAN_CONSENT_REQUIRED' using errcode='42501'; end if;
    else
      if not exists(select 1 from public.student_achievement_consents c where c.achievement_id=p_achievement_id and c.status='active' and c.consenting_party_type='student') then raise exception 'STUDENT_CONSENT_REQUIRED' using errcode='42501'; end if;
    end if;
    if jsonb_typeof(p_payload->'fields')<>'array' then raise exception 'PUBLIC_FIELDS_REQUIRED' using errcode='22023'; end if;
    select array_agg(value) into v_fields from jsonb_array_elements_text(p_payload->'fields') as t(value);
    if coalesce(cardinality(v_fields),0)=0 or exists(select 1 from unnest(v_fields) f where f not in('name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline','photo')) then raise exception 'PUBLIC_FIELDS_INVALID' using errcode='22023'; end if;
    if 'photo'=any(v_fields) then raise exception 'PUBLIC_PHOTO_STORAGE_UNAVAILABLE' using errcode='55000'; end if;
    if not (select c.permitted_fields @> v_fields from public.student_achievement_consents c where c.achievement_id=p_achievement_id and c.status='active') then raise exception 'PUBLIC_FIELDS_NOT_CONSENTED' using errcode='42501'; end if;
    if not ('name'=any(v_fields) and 'exam'=any(v_fields) and 'rank'=any(v_fields)) then raise exception 'PUBLIC_NAME_EXAM_RANK_REQUIRED' using errcode='22023'; end if;
    if 'name'=any(v_fields) then v_display:=v_display||jsonb_build_object('student_name',concat_ws(' ',v_student.first_name,v_student.last_name)); end if;
    if 'exam'=any(v_fields) then v_display:=v_display||jsonb_build_object('exam_name',v_exam.name); end if;
    if 'rank'=any(v_fields) then v_display:=v_display||jsonb_build_object('rank',v_rank.rank,'scope',v_run.scope_type); end if;
    if 'marks'=any(v_fields) then v_display:=v_display||jsonb_build_object('obtained_marks',v_rank.obtained_marks,'maximum_marks',v_rank.maximum_marks); end if;
    if 'percentage'=any(v_fields) then v_display:=v_display||jsonb_build_object('percentage',v_rank.percentage); end if;
    if 'achievement_date'=any(v_fields) then v_display:=v_display||jsonb_build_object('achievement_date',v_run.finalized_at::date); end if;
    if 'course'=any(v_fields) then v_display:=v_display||jsonb_build_object('course_name',(select c.name from public.student_enrollments en join public.academic_courses c on c.institute_id=en.institute_id and c.id=en.course_id where en.institute_id=p_institute_id and en.id=v_rank.enrollment_id)); end if;
    if 'batch'=any(v_fields) then v_display:=v_display||jsonb_build_object('batch_name',(select b.name from public.academic_batches b where b.institute_id=p_institute_id and b.id=v_rank.batch_id)); end if;
    if 'reward'=any(v_fields) then
      select * into v_award from public.academic_exam_reward_awards where institute_id=p_institute_id and ranking_entry_id=v_rank.id and status in('confirmed','distributed') order by created_at limit 1;
      if found then v_display:=v_display||jsonb_build_object('reward_description',(select re.name from public.academic_exam_rewards re where re.institute_id=p_institute_id and re.id=v_award.reward_id)); end if;
    end if;
    if 'headline'=any(v_fields) and nullif(btrim(p_payload->>'headline'),'') is not null then v_display:=v_display||jsonb_build_object('headline',left(btrim(p_payload->>'headline'),200)); end if;
    update public.student_achievements set status='published',published_at=now(),public_display=v_display,
      is_featured=coalesce((p_payload->>'is_featured')::boolean,false),display_order=coalesce((p_payload->>'display_order')::integer,0),
      publish_starts_at=nullif(p_payload->>'publish_starts_at','')::timestamptz,publish_ends_at=nullif(p_payload->>'publish_ends_at','')::timestamptz
      where id=p_achievement_id;
    perform private.log_student_achievement_event(p_institute_id,p_achievement_id,'institute_member',v_member,null,'published',v_old,'published',null,jsonb_build_object('public_display',v_display,'display_order',coalesce((p_payload->>'display_order')::integer,0),'is_featured',coalesce((p_payload->>'is_featured')::boolean,false)));
  elsif p_action='unpublish' then
    if v_achievement.status<>'published' then raise exception 'ACHIEVEMENT_NOT_PUBLISHED' using errcode='55000'; end if;
    update public.student_achievements set status='unpublished',unpublished_at=now(),is_featured=false,public_display='{}' where id=p_achievement_id;
    perform private.log_student_achievement_event(p_institute_id,p_achievement_id,'institute_member',v_member,null,'unpublished',v_old,'unpublished',null,jsonb_build_object('reason',p_payload->>'reason'));
  elsif p_action='feature' then
    if v_achievement.status<>'published' then raise exception 'ACHIEVEMENT_NOT_PUBLISHED' using errcode='55000'; end if;
    update public.student_achievements set is_featured=coalesce((p_payload->>'is_featured')::boolean,false),display_order=coalesce((p_payload->>'display_order')::integer,0) where id=p_achievement_id;
    perform private.log_student_achievement_event(p_institute_id,p_achievement_id,'institute_member',v_member,null,case when coalesce((p_payload->>'is_featured')::boolean,false) then 'featured' else 'unfeatured' end,v_old,v_old,null,jsonb_build_object('display_order',coalesce((p_payload->>'display_order')::integer,0)));
  elsif p_action='withdraw_guardian_consent' then
    if nullif(btrim(p_payload->>'reason'),'') is null then raise exception 'WITHDRAWAL_REASON_REQUIRED' using errcode='22023'; end if;
    update public.student_achievement_consents set status='withdrawn',withdrawn_at=now(),withdrawn_by_member_id=v_member,withdrawal_reason=btrim(p_payload->>'reason')
    where institute_id=p_institute_id and achievement_id=p_achievement_id and status='active' and consenting_party_type='guardian';
    if not found then raise exception 'ACTIVE_GUARDIAN_CONSENT_NOT_FOUND' using errcode='P0002'; end if;
    perform private.log_student_achievement_event(p_institute_id,p_achievement_id,'institute_member',v_member,null,'consent_withdrawn',v_old,'unpublished',btrim(p_payload->>'reason'));
  else raise exception 'ACHIEVEMENT_ACTION_INVALID' using errcode='22023'; end if;
  select * into v_achievement from public.student_achievements where id=p_achievement_id;
  return jsonb_build_object('achievement_id',v_achievement.id,'status',v_achievement.status,'is_featured',v_achievement.is_featured,'display_order',v_achievement.display_order,'public_display',v_achievement.public_display);
end $$;
revoke all on function public.manage_student_achievement(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.manage_student_achievement(uuid,uuid,text,jsonb) to authenticated;

create or replace function public.get_public_student_achievements(p_institute_identifier text,p_exam_id uuid default null,p_featured_only boolean default false,p_limit integer default 30,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_institute uuid; v_total bigint; v_items jsonb;
begin
  if p_limit<1 or p_limit>50 or p_offset<0 then raise exception 'PUBLIC_PAGINATION_INVALID' using errcode='22023'; end if;
  select i.id into v_institute from public.institutes i where (lower(i.slug)=lower(btrim(p_institute_identifier)) or lower(i.code)=lower(btrim(p_institute_identifier))) and i.status='active' limit 1;
  if v_institute is null then raise exception 'INSTITUTE_NOT_FOUND' using errcode='P0002'; end if;
  select count(*) into v_total from public.student_achievements a
  join public.academic_exam_ranking_entries e on e.institute_id=a.institute_id and e.id=a.ranking_entry_id
  join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
  join public.academic_exams x on x.institute_id=r.institute_id and x.id=r.exam_id
  where a.institute_id=v_institute and a.status='published' and r.status='finalized' and x.status<>'cancelled' and x.results_published_at is not null
    and (a.publish_starts_at is null or a.publish_starts_at<=now()) and (a.publish_ends_at is null or a.publish_ends_at>now())
    and (p_exam_id is null or x.id=p_exam_id) and (not p_featured_only or a.is_featured)
    and exists(select 1 from public.student_achievement_consents c where c.institute_id=a.institute_id and c.achievement_id=a.id and c.status='active');
  select coalesce(jsonb_agg(q.item order by q.is_featured desc,q.display_order,q.published_at desc,q.rank,q.id), '[]'::jsonb) into v_items from (
    select a.id,a.is_featured,a.display_order,a.published_at,e.rank,
      (a.public_display || jsonb_build_object('is_featured',a.is_featured)) as item
    from public.student_achievements a
    join public.academic_exam_ranking_entries e on e.institute_id=a.institute_id and e.id=a.ranking_entry_id
    join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
    join public.academic_exams x on x.institute_id=r.institute_id and x.id=r.exam_id
    where a.institute_id=v_institute and a.status='published' and r.status='finalized' and x.status<>'cancelled' and x.results_published_at is not null
      and (a.publish_starts_at is null or a.publish_starts_at<=now()) and (a.publish_ends_at is null or a.publish_ends_at>now())
      and (p_exam_id is null or x.id=p_exam_id) and (not p_featured_only or a.is_featured)
      and exists(select 1 from public.student_achievement_consents c where c.institute_id=a.institute_id and c.achievement_id=a.id and c.status='active')
    order by a.is_featured desc,a.display_order,a.published_at desc,e.rank,a.id limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('achievements',v_items,'total',v_total,'limit',p_limit,'offset',p_offset);
end $$;
revoke all on function public.get_public_student_achievements(text,uuid,boolean,integer,integer) from public,authenticated;
grant execute on function public.get_public_student_achievements(text,uuid,boolean,integer,integer) to anon,service_role;

create or replace function private.invalidate_student_achievements(p_institute_id uuid,p_exam_id uuid,p_reason text)
returns integer language plpgsql security definer set search_path='' as $$
declare v_count integer;
begin
  with invalidated as (
    update public.student_achievements a set status='invalidated',invalidated_at=now(),invalidation_reason=p_reason,is_featured=false,public_display='{}'
    from public.academic_exam_ranking_entries e join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
    where a.institute_id=p_institute_id and a.ranking_entry_id=e.id and r.institute_id=p_institute_id and r.exam_id=p_exam_id and r.status='superseded' and a.status<>'invalidated'
    returning a.id,a.status
  ) select count(*) into v_count from invalidated;
  return v_count;
end $$;
revoke all on function private.invalidate_student_achievements(uuid,uuid,text) from public,anon,authenticated;

create or replace function private.invalidate_exam_achievements_on_rank_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_exam_id uuid; v_reason text; v_achievement record;
begin
  if old.status is distinct from new.status and new.status='superseded' then
    select exam_id into v_exam_id from public.academic_exam_rankings where id=new.id;
    v_reason:='ranking_refinalized:'||coalesce(new.refinalization_reason,'authorized correction');
    for v_achievement in
      select a.id,a.status from public.student_achievements a
      join public.academic_exam_ranking_entries e on e.institute_id=a.institute_id and e.id=a.ranking_entry_id
      where a.institute_id=new.institute_id and e.ranking_id=new.id and a.status<>'invalidated' for update of a
    loop
      update public.student_achievements set status='invalidated',invalidated_at=now(),invalidation_reason=v_reason,is_featured=false,public_display='{}' where id=v_achievement.id;
      perform private.log_student_achievement_event(new.institute_id,v_achievement.id,'system',null,null,'invalidated',v_achievement.status,'invalidated',v_reason);
    end loop;
  end if;
  return new;
end $$;
revoke all on function private.invalidate_exam_achievements_on_rank_change() from public,anon,authenticated;
create trigger trg_invalidate_achievements_on_ranking_supersede after update of status on public.academic_exam_rankings for each row execute function private.invalidate_exam_achievements_on_rank_change();

create or replace function private.invalidate_exam_achievements_on_exam_cancel()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_achievement record;
begin
  if old.status is distinct from new.status and new.status='cancelled' then
    for v_achievement in
      select a.id,a.status from public.student_achievements a
      join public.academic_exam_ranking_entries e on e.institute_id=a.institute_id and e.id=a.ranking_entry_id
      join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
      where a.institute_id=new.institute_id and r.exam_id=new.id and a.status<>'invalidated' for update of a
    loop
      update public.student_achievements set status='invalidated',invalidated_at=now(),invalidation_reason='exam_cancelled',is_featured=false,public_display='{}' where id=v_achievement.id;
      perform private.log_student_achievement_event(new.institute_id,v_achievement.id,'system',null,null,'invalidated',v_achievement.status,'invalidated','exam_cancelled');
    end loop;
  end if;
  return new;
end $$;
revoke all on function private.invalidate_exam_achievements_on_exam_cancel() from public,anon,authenticated;
create trigger trg_invalidate_achievements_on_exam_cancel after update of status on public.academic_exams for each row execute function private.invalidate_exam_achievements_on_exam_cancel();

create or replace function private.unpublish_achievement_after_consent_withdrawal()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status='active' and new.status='withdrawn' then
    update public.student_achievements set status='unpublished',unpublished_at=now(),is_featured=false,public_display='{}'
    where institute_id=new.institute_id and id=new.achievement_id and status='published';
  end if;
  return new;
end $$;
revoke all on function private.unpublish_achievement_after_consent_withdrawal() from public,anon,authenticated;
create trigger trg_unpublish_achievement_after_consent_withdrawal after update of status on public.student_achievement_consents for each row execute function private.unpublish_achievement_after_consent_withdrawal();
