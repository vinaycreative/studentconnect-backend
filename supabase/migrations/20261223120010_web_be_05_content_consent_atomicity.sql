-- WEB-BE-05 forward hardening: monotonic testimonial consent history and
-- atomic, tenant-scoped configuration/testimonial mutations.
alter table public.website_testimonial_consent_events add column if not exists event_order bigint generated always as identity;
create unique index if not exists uq_website_testimonial_consent_event_order on public.website_testimonial_consent_events(event_order);
drop index if exists public.idx_website_testimonial_consent_latest;
create index idx_website_testimonial_consent_latest on public.website_testimonial_consent_events(institute_id,website_id,testimonial_id,event_order desc);

create or replace function private.guard_website_draft_config_write()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.draft_config is distinct from new.draft_config and current_setting('studentconnect.website_config_write',true) is distinct from 'on' then
    raise exception 'WEBSITE_CONFIGURATION_RPC_REQUIRED' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.guard_website_draft_config_write() from public,anon,authenticated;
drop trigger if exists trg_guard_website_draft_config_write on public.institute_websites;
create trigger trg_guard_website_draft_config_write before update of draft_config on public.institute_websites for each row execute function private.guard_website_draft_config_write();

drop policy if exists student_achievements_staff_read on public.student_achievements;
create policy student_achievements_staff_read on public.student_achievements for select to authenticated using(
  private.has_institute_permission(institute_id,'academic.achievements.read') and (
    (source_type='internal' and exists(
      select 1 from public.academic_exam_ranking_entries e join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
      where e.institute_id=student_achievements.institute_id and e.id=student_achievements.ranking_entry_id and private.can_access_academic_exam(student_achievements.institute_id,r.exam_id)
    )) or source_type='external'
  )
);

create or replace function public.record_student_achievement_consent(p_achievement_id uuid,p_fields text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_student public.students%rowtype;v_achievement public.student_achievements%rowtype;v_id uuid;v_name text;
begin
  select * into v_achievement from public.student_achievements where id=p_achievement_id;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002';end if;
  if v_achievement.student_id is null or not private.student_can_access_student_record(v_achievement.institute_id,v_achievement.student_id,'academic.enabled') then raise exception 'STUDENT_ACCESS_DENIED' using errcode='42501';end if;
  select s.* into v_student from public.students s where s.institute_id=v_achievement.institute_id and s.id=v_achievement.student_id and s.auth_id=auth.uid() and s.status='active' for update;
  if not found then raise exception 'STUDENT_ACCESS_DENIED' using errcode='42501';end if;
  if v_student.date_of_birth is null or v_student.date_of_birth>(current_date-interval '18 years')::date then raise exception 'GUARDIAN_CONSENT_REQUIRED' using errcode='42501';end if;
  if v_achievement.status not in('verified','approved','unpublished') then raise exception 'ACHIEVEMENT_NOT_CONSENTABLE' using errcode='55000';end if;
  if coalesce(cardinality(p_fields),0)=0 or exists(select 1 from unnest(p_fields) f where f not in('name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline','achievement_title','achievement_source','achievement_description','achievement_year')) then raise exception 'ACHIEVEMENT_CONSENT_FIELDS_INVALID' using errcode='22023';end if;
  if exists(select 1 from public.student_achievement_consents where achievement_id=p_achievement_id and status='active') then raise exception 'ACHIEVEMENT_CONSENT_ALREADY_ACTIVE' using errcode='23505';end if;
  v_name:=concat_ws(' ',v_student.first_name,v_student.last_name);
  insert into public.student_achievement_consents(institute_id,achievement_id,student_id,consenting_party_type,consenting_party_name,permitted_fields,granted_by_student_auth_id)
  values(v_achievement.institute_id,p_achievement_id,v_student.id,'student',v_name,p_fields,auth.uid()) returning id into v_id;
  return jsonb_build_object('consent_id',v_id,'status','active','permitted_fields',p_fields,'granted_at',statement_timestamp());
end $$;
revoke all on function public.record_student_achievement_consent(uuid,text[]) from public,anon;
grant execute on function public.record_student_achievement_consent(uuid,text[]) to authenticated;

create or replace function public.record_guardian_achievement_consent(p_achievement_id uuid,p_guardian_name text,p_relationship text,p_document_id uuid,p_fields text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_achievement public.student_achievements%rowtype;v_student public.students%rowtype;v_member uuid;v_consent_id uuid;
begin
  select * into v_achievement from public.student_achievements where id=p_achievement_id for update;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002';end if;
  if not private.has_institute_permission(v_achievement.institute_id,'academic.achievements.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  if v_achievement.student_id is null then raise exception 'STUDENT_NOT_FOUND' using errcode='P0002';end if;
  select * into v_student from public.students where institute_id=v_achievement.institute_id and id=v_achievement.student_id;
  if v_student.date_of_birth is not null and v_student.date_of_birth<(current_date-interval '18 years')::date then raise exception 'STUDENT_CONSENT_REQUIRED' using errcode='42501';end if;
  if not exists(select 1 from jsonb_array_elements(v_student.guardian_details) g where lower(btrim(g->>'name'))=lower(btrim(p_guardian_name)) and lower(btrim(g->>'relationship'))=lower(btrim(p_relationship))) then raise exception 'GUARDIAN_NOT_ON_STUDENT_PROFILE' using errcode='23514';end if;
  if not exists(select 1 from public.student_documents d join public.shared_files f on f.institute_id=d.institute_id and f.id=d.file_id where d.institute_id=v_student.institute_id and d.student_id=v_student.id and d.id=p_document_id and d.document_type='achievement_public_consent' and d.verification_status='verified' and f.visibility='private' and f.status='available' and f.deleted_at is null) then raise exception 'VERIFIED_PRIVATE_GUARDIAN_CONSENT_DOCUMENT_REQUIRED' using errcode='23514';end if;
  if coalesce(cardinality(p_fields),0)=0 or exists(select 1 from unnest(p_fields) f where f not in('name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline','achievement_title','achievement_source','achievement_description','achievement_year')) then raise exception 'ACHIEVEMENT_CONSENT_FIELDS_INVALID' using errcode='22023';end if;
  if exists(select 1 from public.student_achievement_consents where achievement_id=p_achievement_id and status='active') then raise exception 'ACHIEVEMENT_CONSENT_ALREADY_ACTIVE' using errcode='23505';end if;
  v_member:=private.current_institute_member_id(v_student.institute_id);
  insert into public.student_achievement_consents(institute_id,achievement_id,student_id,consenting_party_type,consenting_party_name,guardian_relationship,permitted_fields,evidence_document_id,granted_by_member_id)
  values(v_student.institute_id,p_achievement_id,v_student.id,'guardian',btrim(p_guardian_name),btrim(p_relationship),p_fields,p_document_id,v_member) returning id into v_consent_id;
  return jsonb_build_object('consent_id',v_consent_id,'status','active','permitted_fields',p_fields,'evidence_document_id',p_document_id,'granted_at',statement_timestamp());
end $$;
revoke all on function public.record_guardian_achievement_consent(uuid,text,text,uuid,text[]) from public,anon;
grant execute on function public.record_guardian_achievement_consent(uuid,text,text,uuid,text[]) to authenticated;

create or replace function private.website_testimonial_latest_consent(p_website_id uuid,p_testimonial_id uuid)
returns public.website_testimonial_consent_events language sql stable security definer set search_path='' as $$
  select e from public.website_testimonial_consent_events e where e.website_id=p_website_id and e.testimonial_id=p_testimonial_id order by e.event_order desc limit 1
$$;
revoke all on function private.website_testimonial_latest_consent(uuid,uuid) from public,anon,authenticated;
grant execute on function private.website_testimonial_latest_consent(uuid,uuid) to service_role;

create or replace function private.website_asset_is_eligible(p_website_id uuid,p_asset_id uuid,p_usage text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.website_assets a join public.shared_files f on f.institute_id=a.institute_id and f.id=a.file_id
    where a.website_id=p_website_id and a.id=p_asset_id and a.status='available' and f.storage_provider='supabase-storage' and f.status='available' and f.visibility='private' and f.deleted_at is null
      and f.storage_key=a.institute_id::text||'/'||a.website_id::text||'/'||a.file_id::text
      and case p_usage when 'logo' then a.asset_type in('logo','marketing') when 'favicon' then a.asset_type='favicon' when 'hero' then a.asset_type in('hero','marketing') when 'section_image' then a.asset_type in('section_image','marketing') when 'marketing' then a.asset_type='marketing' else false end)
$$;
revoke all on function private.website_asset_is_eligible(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.website_asset_is_eligible(uuid,uuid,text) to service_role;

create or replace function private.website_testimonial_content_valid(p_testimonial jsonb,p_website_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_photo uuid;
begin
  if jsonb_typeof(p_testimonial)<>'object' or nullif(btrim(p_testimonial->>'author_name'),'') is null or char_length(btrim(p_testimonial->>'author_name'))>200 or p_testimonial->>'author_type' is null or p_testimonial->>'author_type' not in('student','parent') or nullif(btrim(p_testimonial->>'text'),'') is null or char_length(btrim(p_testimonial->>'text'))>2000 then return false;end if;
  if (p_testimonial->>'author_name')~*'<\s*/?\s*[a-z][^>]*>' or (p_testimonial->>'text')~*'<\s*/?\s*[a-z][^>]*>' then return false;end if;
  if p_testimonial->>'course_or_designation' is not null and char_length(btrim(p_testimonial->>'course_or_designation'))>160 then return false;end if;
  if p_testimonial->'rating'<>'null'::jsonb and (jsonb_typeof(p_testimonial->'rating')<>'number' or (p_testimonial->>'rating')::numeric<1 or (p_testimonial->>'rating')::numeric>5 or trunc((p_testimonial->>'rating')::numeric)<>(p_testimonial->>'rating')::numeric) then return false;end if;
  if p_testimonial->>'photo_asset_id' is not null then begin v_photo:=(p_testimonial->>'photo_asset_id')::uuid;exception when others then return false;end;if not private.website_asset_is_eligible(p_website_id,v_photo,'marketing') then return false;end if;end if;
  return true;
end $$;
revoke all on function private.website_testimonial_content_valid(jsonb,uuid) from public,anon,authenticated;
grant execute on function private.website_testimonial_content_valid(jsonb,uuid) to service_role;

create or replace function private.website_testimonial_publicly_eligible(p_website_id uuid,p_testimonial_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.institute_websites w
    cross join lateral jsonb_array_elements(coalesce(w.published_config->'testimonials','[]'::jsonb)) t(item)
    join lateral (select e.action,e.approved_content from public.website_testimonial_consent_events e where e.website_id=w.id and e.testimonial_id=p_testimonial_id order by e.event_order desc limit 1) c on true
    where w.id=p_website_id and w.status='published' and t.item->>'id'=p_testimonial_id::text and t.item->>'is_visible'='true' and c.action='confirmed'
      and c.approved_content=private.website_testimonial_content(t.item) and t.item->>'photo_asset_id' is null)
$$;
revoke all on function private.website_testimonial_publicly_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function private.website_testimonial_publicly_eligible(uuid,uuid) to service_role;

create or replace function private.website_testimonial_append_event(p_website_id uuid,p_institute_id uuid,p_testimonial_id uuid,p_action text,p_content jsonb,p_reason text default null)
returns void language sql security definer set search_path='' as $$
  insert into public.website_testimonial_consent_events(institute_id,website_id,testimonial_id,action,approved_content,actor_member_id,reason)
  values(p_institute_id,p_website_id,p_testimonial_id,p_action,p_content,private.current_institute_member_id(p_institute_id),p_reason)
$$;
revoke all on function private.website_testimonial_append_event(uuid,uuid,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function private.website_testimonial_append_event(uuid,uuid,uuid,text,jsonb,text) to service_role;

create or replace function public.mutate_website_testimonial(p_website_id uuid,p_expected_revision integer,p_action text,p_testimonial_id uuid,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_revision integer;v_config jsonb;v_items jsonb;v_next jsonb:='[]'::jsonb;v_item jsonb;v_updated jsonb;v_id uuid;v_found boolean:=false;v_content jsonb;v_event public.website_testimonial_consent_events%rowtype;v_member uuid;v_changed boolean:=false;
begin
  select institute_id,draft_revision,draft_config into v_institute,v_revision,v_config from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if v_revision<>p_expected_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001';end if;
  if p_action='withdraw_consent' then if not private.has_institute_permission(v_institute,'website.consent.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  else if not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;perform private.assert_institute_subscription_active(v_institute);perform private.assert_institute_feature_enabled(v_institute,'website.enabled');end if;
  v_member:=private.current_institute_member_id(v_institute);v_items:=coalesce(v_config->'testimonials','[]'::jsonb);
  if jsonb_typeof(v_items)<>'array' then raise exception 'WEBSITE_TESTIMONIALS_INVALID' using errcode='22023';end if;
  if p_action='create' then
    v_id:=coalesce(p_testimonial_id,gen_random_uuid());if exists(select 1 from jsonb_array_elements(v_items) t(item) where t.item->>'id'=v_id::text) then raise exception 'WEBSITE_TESTIMONIAL_ID_CONFLICT' using errcode='23505';end if;
    v_item:=jsonb_build_object('id',v_id,'author_name',p_payload->'author_name','author_type',p_payload->'author_type','text',p_payload->'text','course_or_designation',coalesce(p_payload->'course_or_designation','null'::jsonb),'rating',coalesce(p_payload->'rating','null'::jsonb),'photo_asset_id',coalesce(p_payload->'photo_asset_id','null'::jsonb),'is_visible',false,'display_order',coalesce((p_payload->>'display_order')::integer,0),'consent_confirmed_at',null,'consent_confirmed_by',null,'consent_withdrawn_at',null,'consent_withdrawn_by',null,'consent_withdrawal_reason',null);
    if not private.website_testimonial_content_valid(v_item,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;v_next:=v_items||jsonb_build_array(v_item);v_found:=true;v_changed:=true;
  else
    if p_testimonial_id is null then raise exception 'WEBSITE_TESTIMONIAL_NOT_FOUND' using errcode='P0002';end if;
    for v_item in select value from jsonb_array_elements(v_items) loop
      if v_item->>'id'=p_testimonial_id::text then
        v_found:=true;
        if p_action='remove' then perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'removed',null,'testimonial removed');v_changed:=true;continue;
        elsif p_action='confirm_consent' then
          if not private.has_institute_permission(v_institute,'website.consent.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
          if not private.website_testimonial_content_valid(v_item,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;
          v_content:=private.website_testimonial_content(v_item);perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'confirmed',v_content,null);
          v_item:=v_item||jsonb_build_object('consent_confirmed_at',statement_timestamp(),'consent_confirmed_by',v_member,'consent_withdrawn_at',null,'consent_withdrawn_by',null,'consent_withdrawal_reason',null);v_changed:=true;
        elsif p_action='withdraw_consent' then
          v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
          if v_event.action='withdrawn' or not exists(select 1 from public.website_testimonial_consent_events e where e.website_id=p_website_id and e.testimonial_id=p_testimonial_id and e.action='confirmed') then raise exception 'ACTIVE_TESTIMONIAL_CONSENT_NOT_FOUND' using errcode='P0002';end if;
          perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'withdrawn',null,nullif(btrim(p_payload->>'reason'),''));v_item:=v_item||jsonb_build_object('is_visible',false,'consent_withdrawn_at',statement_timestamp(),'consent_withdrawn_by',v_member,'consent_withdrawal_reason',coalesce(nullif(btrim(p_payload->>'reason'),''),'Consent withdrawn'));v_changed:=true;
        elsif p_action='update' then
          v_updated:=v_item||jsonb_build_object('author_name',p_payload->'author_name','author_type',p_payload->'author_type','text',p_payload->'text','course_or_designation',coalesce(p_payload->'course_or_designation','null'::jsonb),'rating',coalesce(p_payload->'rating','null'::jsonb),'photo_asset_id',coalesce(p_payload->'photo_asset_id','null'::jsonb),'display_order',coalesce((p_payload->>'display_order')::integer,(v_item->>'display_order')::integer,0),'is_visible',coalesce((p_payload->>'is_visible')::boolean,false));
          if not private.website_testimonial_content_valid(v_updated,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;
          v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
          if private.website_testimonial_content(v_updated) is distinct from private.website_testimonial_content(v_item) and v_event.action='confirmed' then perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'invalidated',null,'consented testimonial content changed');v_updated:=v_updated||jsonb_build_object('is_visible',false,'consent_confirmed_at',null,'consent_confirmed_by',null);
          elsif (v_updated->>'is_visible')::boolean and (v_event.action is distinct from 'confirmed' or v_event.approved_content is distinct from private.website_testimonial_content(v_updated)) then raise exception 'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED' using errcode='42501';end if;
          v_item:=v_updated;v_changed:=true;
        else raise exception 'WEBSITE_TESTIMONIAL_ACTION_INVALID' using errcode='22023';end if;
      end if;
      v_next:=v_next||jsonb_build_array(v_item);
    end loop;
    if not v_found and p_action='withdraw_consent' then
      v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
      if v_event.action='withdrawn' or not exists(select 1 from public.website_testimonial_consent_events e where e.website_id=p_website_id and e.testimonial_id=p_testimonial_id and e.action='confirmed') then raise exception 'ACTIVE_TESTIMONIAL_CONSENT_NOT_FOUND' using errcode='P0002';end if;
      perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'withdrawn',null,nullif(btrim(p_payload->>'reason'),''));v_changed:=true;
    elsif not v_found then raise exception 'WEBSITE_TESTIMONIAL_NOT_FOUND' using errcode='P0002';end if;
  end if;
  if v_changed then v_config:=jsonb_set(v_config,'{testimonials}',v_next,true);perform set_config('studentconnect.website_config_write','on',true);update public.institute_websites set draft_config=v_config,draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id returning draft_revision into v_revision;end if;
  return jsonb_build_object('testimonial_id',coalesce(v_id,p_testimonial_id),'revision',v_revision,'configuration',v_config,'testimonial',case when p_action='remove' then null else (select t.item from jsonb_array_elements(v_next) t(item) where t.item->>'id'=coalesce(v_id,p_testimonial_id)::text limit 1) end);
end $$;
revoke all on function public.mutate_website_testimonial(uuid,integer,text,uuid,jsonb) from public,anon;
grant execute on function public.mutate_website_testimonial(uuid,integer,text,uuid,jsonb) to authenticated;

create or replace function public.save_website_draft_configuration(p_website_id uuid,p_expected_revision integer,p_configuration jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_revision integer;v_current jsonb;v_config jsonb;v_items jsonb;v_next jsonb:='[]'::jsonb;v_item jsonb;v_id uuid;v_event public.website_testimonial_consent_events%rowtype;v_prior jsonb;v_content jsonb;v_member uuid;v_section jsonb;v_page jsonb;v_ref uuid;
begin
  select institute_id,draft_revision,draft_config into v_institute,v_revision,v_current from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if not private.has_institute_permission(v_institute,'website.manage') or not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  perform private.assert_institute_subscription_active(v_institute);perform private.assert_institute_feature_enabled(v_institute,'website.enabled');
  if v_revision<>p_expected_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001';end if;
  if jsonb_typeof(p_configuration)<>'object' or jsonb_typeof(p_configuration->'pages')<>'array' or jsonb_typeof(p_configuration->'testimonials')<>'array' or p_configuration->>'schema_version'<>'2' then raise exception 'WEBSITE_CONFIGURATION_INVALID' using errcode='22023';end if;
  v_member:=private.current_institute_member_id(v_institute);v_items:=p_configuration->'testimonials';
  if (select count(*) from jsonb_array_elements(v_items))<>(select count(distinct item->>'id') from jsonb_array_elements(v_items) t(item)) then raise exception 'WEBSITE_TESTIMONIAL_ID_CONFLICT' using errcode='23505';end if;
  for v_prior in select value from jsonb_array_elements(coalesce(v_current->'testimonials','[]'::jsonb)) loop
    if not exists(select 1 from jsonb_array_elements(v_items) t(item) where t.item->>'id'=v_prior->>'id') then
      begin v_id:=(v_prior->>'id')::uuid;exception when others then continue;end;
      v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);
      if v_event.action='confirmed' then perform private.website_testimonial_append_event(p_website_id,v_institute,v_id,'removed',null,'testimonial removed from draft configuration');end if;
    end if;
  end loop;
  if p_configuration->'branding'->>'logo_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(p_configuration->'branding'->>'logo_asset_id')::uuid,'logo') then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
  if p_configuration->'branding'->>'favicon_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(p_configuration->'branding'->>'favicon_asset_id')::uuid,'favicon') then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
  for v_item in select value from jsonb_array_elements(v_items) loop
    begin v_id:=(v_item->>'id')::uuid;exception when others then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end;
    if not private.website_testimonial_content_valid(v_item,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;
    v_content:=private.website_testimonial_content(v_item);select t.item into v_prior from jsonb_array_elements(coalesce(v_current->'testimonials','[]'::jsonb)) t(item) where t.item->>'id'=v_id::text limit 1;v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);
    if v_prior is not null and private.website_testimonial_content(v_prior) is distinct from v_content and v_event.action='confirmed' then perform private.website_testimonial_append_event(p_website_id,v_institute,v_id,'invalidated',null,'consented testimonial content changed');v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);end if;
    if coalesce((v_item->>'is_visible')::boolean,false) and (v_event.action is distinct from 'confirmed' or v_event.approved_content is distinct from v_content) then raise exception 'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED' using errcode='42501';end if;
    v_item:=v_item||jsonb_build_object('consent_confirmed_at',case when v_event.action='confirmed' and v_event.approved_content=v_content then v_event.created_at else null end,'consent_confirmed_by',case when v_event.action='confirmed' and v_event.approved_content=v_content then v_event.actor_member_id else null end,'consent_withdrawn_at',case when v_event.action='withdrawn' then v_event.created_at else null end,'consent_withdrawn_by',case when v_event.action='withdrawn' then v_event.actor_member_id else null end,'consent_withdrawal_reason',case when v_event.action='withdrawn' then v_event.reason else null end);
    v_next:=v_next||jsonb_build_array(v_item);
  end loop;
  v_config:=jsonb_set(p_configuration,'{testimonials}',v_next,true);
  for v_page in select value from jsonb_array_elements(v_config->'pages') loop
    for v_section in select value from jsonb_array_elements(coalesce(v_page->'sections','[]'::jsonb)) loop
      if v_section->>'type'='achievements' then for v_ref in select value::uuid from jsonb_array_elements_text(coalesce(v_section->'achievement_ids','[]'::jsonb)) loop if not private.website_achievement_is_eligible(v_institute,v_ref) then raise exception 'INVALID_WEBSITE_ACHIEVEMENT_REFERENCE' using errcode='23503';end if;end loop;end if;
      if v_section->>'type' in('hero','about') and v_section->>'image_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(v_section->>'image_asset_id')::uuid,case when v_section->>'type'='hero' then 'hero' else 'section_image' end) then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
    end loop;
  end loop;
  perform set_config('studentconnect.website_config_write','on',true);
  update public.institute_websites set draft_config=v_config,draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id returning draft_revision into v_revision;
  return jsonb_build_object('draft_revision',v_revision,'configuration',v_config);
end $$;
revoke all on function public.save_website_draft_configuration(uuid,integer,jsonb) from public,anon;
grant execute on function public.save_website_draft_configuration(uuid,integer,jsonb) to authenticated;

