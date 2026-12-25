-- WEB-BE-05: extend BE-19 achievements and add durable website testimonial consent.
-- Testimonial content remains in institute_websites.draft_config; this table is
-- an append-only consent/safety history, not a second testimonial store.

alter table public.student_achievements
  drop constraint student_achievements_status_check,
  drop constraint student_achievements_category_check,
  drop constraint chk_student_achievement_public_status,
  add column source_type text not null default 'internal',
  add column external_title text,
  add column external_source_name text,
  add column external_description text,
  add column external_year integer,
  add column external_marketing_description text,
  add column externally_verified_by uuid,
  alter column student_id drop not null,
  alter column ranking_entry_id drop not null,
  alter column verified_at drop not null;

alter table public.student_achievements
  add constraint chk_student_achievement_source check(source_type in('internal','external')),
  add constraint chk_student_achievement_status check(status in('pending_verification','verified','approved','published','unpublished','invalidated')),
  add constraint chk_student_achievement_category check(category in('exam_rank','reward_recognition','external_exam','external_award')),
  add constraint chk_student_achievement_public_status check((status='approved' and approved_at is not null and approved_by is not null) or status in('pending_verification','verified','published','unpublished','invalidated')),
  add constraint chk_student_achievement_source_data check(
    (source_type='internal' and student_id is not null and ranking_entry_id is not null and category in('exam_rank','reward_recognition') and external_title is null and external_source_name is null and external_description is null and external_year is null and external_marketing_description is null and externally_verified_by is null and verified_at is not null)
    or
    (source_type='external' and ranking_entry_id is null and category in('external_exam','external_award') and nullif(btrim(external_title),'') is not null and nullif(btrim(external_source_name),'') is not null and external_year between 1900 and 2200 and (status='pending_verification' or (verified_at is not null and externally_verified_by is not null)))
  ),
  add constraint fk_student_achievement_external_verifier foreign key(institute_id,externally_verified_by) references public.institute_members(institute_id,id) on delete restrict,
  add constraint chk_student_achievement_external_description check(external_description is null or char_length(external_description)<=3000),
  add constraint chk_student_achievement_external_marketing_description check(external_marketing_description is null or char_length(external_marketing_description)<=2000);

alter table public.student_achievement_consents drop constraint chk_achievement_consent_fields;
alter table public.student_achievement_consents add constraint chk_achievement_consent_fields check(
  cardinality(permitted_fields)>0 and permitted_fields <@ array[
    'name','exam','rank','marks','percentage','achievement_date','course','batch','reward','headline',
    'achievement_title','achievement_source','achievement_description','achievement_year'
  ]::text[]
);

alter table public.student_achievement_events drop constraint student_achievement_events_action_check;
alter table public.student_achievement_events add constraint student_achievement_events_action_check check(action in('generated','approved','published','unpublished','featured','unfeatured','invalidated','consent_withdrawn','external_created','external_verified'));

drop policy student_achievements_staff_read on public.student_achievements;
create policy student_achievements_staff_read on public.student_achievements for select to authenticated using(
  private.has_institute_permission(institute_id,'academic.achievements.read') and (
    (source_type='internal' and exists(
      select 1 from public.academic_exam_ranking_entries e join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
      where e.institute_id=student_achievements.institute_id and e.id=student_achievements.ranking_entry_id and private.can_access_academic_exam(student_achievements.institute_id,r.exam_id)
    )) or source_type='external'
  )
);

create table public.website_testimonial_consent_events(
  id uuid primary key default gen_random_uuid(),
  event_order bigint generated always as identity unique,
  institute_id uuid not null,
  website_id uuid not null,
  testimonial_id uuid not null,
  action text not null check(action in('confirmed','withdrawn','invalidated','removed')),
  approved_content jsonb,
  actor_member_id uuid not null,
  reason text,
  created_at timestamptz not null default statement_timestamp(),
  constraint fk_website_testimonial_consent_website foreign key(institute_id,website_id) references public.institute_websites(institute_id,id) on delete cascade,
  constraint fk_website_testimonial_consent_actor foreign key(institute_id,actor_member_id) references public.institute_members(institute_id,id) on delete restrict,
  constraint chk_website_testimonial_consent_snapshot check((action='confirmed')=(approved_content is not null) and (approved_content is null or jsonb_typeof(approved_content)='object'))
);
create index idx_website_testimonial_consent_latest on public.website_testimonial_consent_events(institute_id,website_id,testimonial_id,event_order desc);
alter table public.website_testimonial_consent_events enable row level security;
revoke all on public.website_testimonial_consent_events from anon,authenticated;
grant select,insert on public.website_testimonial_consent_events to service_role;

create or replace function private.website_testimonial_content(p_testimonial jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'author_name',p_testimonial->'author_name',
    'author_type',p_testimonial->'author_type',
    'text',p_testimonial->'text',
    'course_or_designation',p_testimonial->'course_or_designation',
    'rating',p_testimonial->'rating',
    'photo_asset_id',p_testimonial->'photo_asset_id'
  )
$$;
revoke all on function private.website_testimonial_content(jsonb) from public,anon,authenticated;

create or replace function private.website_testimonial_latest_consent(p_website_id uuid,p_testimonial_id uuid)
returns public.website_testimonial_consent_events language sql stable security definer set search_path='' as $$
  select e from public.website_testimonial_consent_events e
  where e.website_id=p_website_id and e.testimonial_id=p_testimonial_id
  order by e.event_order desc limit 1
$$;
revoke all on function private.website_testimonial_latest_consent(uuid,uuid) from public,anon,authenticated;
grant execute on function private.website_testimonial_latest_consent(uuid,uuid) to service_role;

create or replace function private.website_achievement_is_eligible(p_institute_id uuid,p_achievement_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.student_achievements a
    where a.institute_id=p_institute_id and a.id=p_achievement_id
      and a.status in('approved','published') and a.approved_at is not null and a.approved_by is not null
      and (
        (a.source_type='internal' and a.ranking_entry_id is not null and exists(
          select 1 from public.academic_exam_ranking_entries e
          join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
          join public.academic_exams x on x.institute_id=r.institute_id and x.id=r.exam_id
          where e.institute_id=a.institute_id and e.id=a.ranking_entry_id and r.status='finalized' and x.status<>'cancelled' and x.results_published_at is not null
        ) and exists(
          select 1 from public.student_achievement_consents c where c.institute_id=a.institute_id and c.achievement_id=a.id and c.status='active'
            and c.permitted_fields @> array['name']::text[] and c.permitted_fields && array['rank','reward','headline']::text[]
        ))
        or
        (a.source_type='external' and a.verified_at is not null and a.externally_verified_by is not null and
          (a.student_id is null or exists(
            select 1 from public.student_achievement_consents c where c.institute_id=a.institute_id and c.achievement_id=a.id and c.student_id=a.student_id and c.status='active'
              and c.permitted_fields @> array['name','achievement_title']::text[]
          )))
      )
  )
$$;
revoke all on function private.website_achievement_is_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function private.website_achievement_is_eligible(uuid,uuid) to service_role;

create or replace function private.website_asset_is_eligible(p_website_id uuid,p_asset_id uuid,p_usage text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.website_assets a join public.shared_files f on f.institute_id=a.institute_id and f.id=a.file_id
    where a.website_id=p_website_id and a.id=p_asset_id and a.status='available'
      and f.storage_provider='supabase-storage' and f.status='available' and f.visibility='private' and f.deleted_at is null
      and f.storage_key=a.institute_id::text||'/'||a.website_id::text||'/'||a.file_id::text
      and case p_usage
        when 'logo' then a.asset_type in('logo','marketing')
        when 'favicon' then a.asset_type='favicon'
        when 'hero' then a.asset_type in('hero','marketing')
        when 'section_image' then a.asset_type in('section_image','marketing')
        when 'marketing' then a.asset_type='marketing'
        else false
      end
  )
$$;
revoke all on function private.website_asset_is_eligible(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.website_asset_is_eligible(uuid,uuid,text) to service_role;

create or replace function public.create_external_student_achievement(
  p_institute_id uuid,p_student_id uuid,p_category text,p_title text,p_source_name text,p_description text,p_year integer,p_marketing_description text default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_member uuid;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501'; end if;
  if not private.has_institute_permission(p_institute_id,'academic.achievements.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  perform private.assert_institute_subscription_active(p_institute_id);perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  if p_category not in('external_exam','external_award') or nullif(btrim(p_title),'') is null or char_length(btrim(p_title))>200 or nullif(btrim(p_source_name),'') is null or char_length(btrim(p_source_name))>200 or p_year not between 1900 and 2200 or (p_description is not null and char_length(btrim(p_description))>3000) or (p_marketing_description is not null and char_length(btrim(p_marketing_description))>2000) then
    raise exception 'EXTERNAL_ACHIEVEMENT_INVALID' using errcode='22023';
  end if;
  if coalesce(p_title,'')~*'<\s*/?\s*[a-z][^>]*>' or coalesce(p_source_name,'')~*'<\s*/?\s*[a-z][^>]*>' or coalesce(p_description,'')~*'<\s*/?\s*[a-z][^>]*>' or coalesce(p_marketing_description,'')~*'<\s*/?\s*[a-z][^>]*>' then raise exception 'EXTERNAL_ACHIEVEMENT_INVALID' using errcode='22023';end if;
  if p_student_id is not null and not exists(select 1 from public.students s where s.institute_id=p_institute_id and s.id=p_student_id and s.status='active') then raise exception 'STUDENT_NOT_FOUND' using errcode='P0002';end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  insert into public.student_achievements(institute_id,student_id,ranking_entry_id,category,source_type,status,verified_at,external_title,external_source_name,external_description,external_year,external_marketing_description)
  values(p_institute_id,p_student_id,null,p_category,'external','pending_verification',null,btrim(p_title),btrim(p_source_name),nullif(btrim(p_description),''),p_year,nullif(btrim(p_marketing_description),'')) returning id into v_id;
  perform private.log_student_achievement_event(p_institute_id,v_id,'institute_member',v_member,null,'external_created',null,'pending_verification');
  return jsonb_build_object('achievement_id',v_id,'source_type','external','category',p_category,'status','pending_verification','verified_at',null,'approved_at',null);
end $$;
revoke all on function public.create_external_student_achievement(uuid,uuid,text,text,text,text,integer,text) from public,anon;
grant execute on function public.create_external_student_achievement(uuid,uuid,text,text,text,text,integer,text) to authenticated;

create or replace function public.verify_external_student_achievement(p_institute_id uuid,p_achievement_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.student_achievements%rowtype;v_member uuid;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501';end if;
  if not private.has_institute_permission(p_institute_id,'academic.achievements.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  perform private.assert_institute_subscription_active(p_institute_id);perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  select * into v_row from public.student_achievements where institute_id=p_institute_id and id=p_achievement_id for update;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002';end if;
  if v_row.source_type<>'external' or v_row.status<>'pending_verification' then raise exception 'EXTERNAL_ACHIEVEMENT_NOT_VERIFIABLE' using errcode='55000';end if;
  v_member:=private.current_institute_member_id(p_institute_id);
  update public.student_achievements set status='verified',verified_at=statement_timestamp(),externally_verified_by=v_member where id=p_achievement_id;
  perform private.log_student_achievement_event(p_institute_id,p_achievement_id,'institute_member',v_member,null,'external_verified','pending_verification','verified');
  return jsonb_build_object('achievement_id',p_achievement_id,'status','verified','verified_at',statement_timestamp(),'verified_by',v_member);
end $$;
revoke all on function public.verify_external_student_achievement(uuid,uuid) from public,anon;
grant execute on function public.verify_external_student_achievement(uuid,uuid) to authenticated;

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

create or replace function public.publish_external_student_achievement(p_institute_id uuid,p_achievement_id uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.student_achievements%rowtype;v_student public.students%rowtype;v_member uuid;v_fields text[];v_permitted text[];v_display jsonb:='{}';v_field text;
begin
  if p_institute_id not in(select private.user_institute_ids()) then raise exception 'INSTITUTE_ACCESS_DENIED' using errcode='42501';end if;
  if not private.has_institute_permission(p_institute_id,'academic.achievements.publish') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  perform private.assert_institute_subscription_active(p_institute_id);perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  select * into v_row from public.student_achievements where institute_id=p_institute_id and id=p_achievement_id for update;
  if not found then raise exception 'ACHIEVEMENT_NOT_FOUND' using errcode='P0002';end if;
  if v_row.source_type<>'external' or v_row.status<>'approved' or v_row.verified_at is null or v_row.externally_verified_by is null then raise exception 'EXTERNAL_ACHIEVEMENT_NOT_APPROVED' using errcode='55000';end if;
  if jsonb_typeof(p_payload->'fields')<>'array' then raise exception 'PUBLIC_FIELDS_REQUIRED' using errcode='22023';end if;
  select array_agg(value) into v_fields from jsonb_array_elements_text(p_payload->'fields') as item(value);
  if coalesce(cardinality(v_fields),0)=0 or exists(select 1 from unnest(v_fields) f where f not in('name','achievement_title','achievement_source','achievement_description','achievement_year','headline','photo')) then raise exception 'PUBLIC_FIELDS_INVALID' using errcode='22023';end if;
  if 'photo'=any(v_fields) then raise exception 'PUBLIC_PHOTO_STORAGE_UNAVAILABLE' using errcode='55000';end if;
  if not ('achievement_title'=any(v_fields)) then raise exception 'PUBLIC_TITLE_REQUIRED' using errcode='22023';end if;
  if v_row.student_id is not null then
    select * into v_student from public.students where institute_id=p_institute_id and id=v_row.student_id;
    if not found then raise exception 'STUDENT_NOT_FOUND' using errcode='P0002';end if;
    select c.permitted_fields into v_permitted from public.student_achievement_consents c where c.institute_id=p_institute_id and c.achievement_id=p_achievement_id and c.student_id=v_row.student_id and c.status='active';
    if v_permitted is null then raise exception 'ACTIVE_ACHIEVEMENT_CONSENT_REQUIRED' using errcode='42501';end if;
    if v_student.date_of_birth is null or v_student.date_of_birth>(current_date-interval '18 years')::date then
      if not exists(select 1 from public.student_achievement_consents c where c.achievement_id=p_achievement_id and c.status='active' and c.consenting_party_type='guardian') then raise exception 'GUARDIAN_CONSENT_REQUIRED' using errcode='42501';end if;
    elsif not exists(select 1 from public.student_achievement_consents c where c.achievement_id=p_achievement_id and c.status='active' and c.consenting_party_type='student') then raise exception 'STUDENT_CONSENT_REQUIRED' using errcode='42501';end if;
    if not (v_permitted @> v_fields) then raise exception 'PUBLIC_FIELDS_NOT_CONSENTED' using errcode='42501';end if;
    if 'name'=any(v_fields) then v_display:=v_display||jsonb_build_object('student_name',concat_ws(' ',v_student.first_name,v_student.last_name));end if;
  elsif 'name'=any(v_fields) then raise exception 'STUDENT_NAME_REQUIRES_STUDENT_CONSENT' using errcode='42501';
  end if;
  foreach v_field in array v_fields loop
    if v_field='achievement_title' then v_display:=v_display||jsonb_build_object('achievement_title',v_row.external_title);
    elsif v_field='achievement_source' then v_display:=v_display||jsonb_build_object('achievement_source',v_row.external_source_name);
    elsif v_field='achievement_description' then v_display:=v_display||jsonb_build_object('achievement_description',v_row.external_description);
    elsif v_field='achievement_year' then v_display:=v_display||jsonb_build_object('achievement_year',v_row.external_year);
    elsif v_field='headline' and nullif(btrim(p_payload->>'headline'),'') is not null then v_display:=v_display||jsonb_build_object('headline',left(btrim(p_payload->>'headline'),200));
    end if;
  end loop;
  v_member:=private.current_institute_member_id(p_institute_id);
  update public.student_achievements set status='published',published_at=statement_timestamp(),public_display=v_display,is_featured=coalesce((p_payload->>'is_featured')::boolean,false),display_order=coalesce((p_payload->>'display_order')::integer,0),publish_starts_at=nullif(p_payload->>'publish_starts_at','')::timestamptz,publish_ends_at=nullif(p_payload->>'publish_ends_at','')::timestamptz where id=p_achievement_id;
  perform private.log_student_achievement_event(p_institute_id,p_achievement_id,'institute_member',v_member,null,'published','approved','published',null,jsonb_build_object('public_display',v_display));
  return jsonb_build_object('achievement_id',p_achievement_id,'source_type','external','status','published','public_display',v_display,'is_featured',coalesce((p_payload->>'is_featured')::boolean,false),'display_order',coalesce((p_payload->>'display_order')::integer,0));
end $$;
revoke all on function public.publish_external_student_achievement(uuid,uuid,jsonb) from public,anon;
grant execute on function public.publish_external_student_achievement(uuid,uuid,jsonb) to authenticated;

create or replace function public.list_website_eligible_achievements(p_website_id uuid,p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_institute uuid;v_items jsonb;
begin
  if p_limit<1 or p_limit>100 or p_offset<0 then raise exception 'PUBLIC_PAGINATION_INVALID' using errcode='22023';end if;
  select institute_id into v_institute from public.institute_websites where id=p_website_id;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if not private.has_institute_permission(v_institute,'website.content.read') or not private.has_institute_permission(v_institute,'academic.achievements.read') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id),'[]'::jsonb) into v_items from(
    select a.id,a.created_at,jsonb_build_object(
      'id',a.id,'source_type',a.source_type,'category',a.category,'status',a.status,'verified_at',a.verified_at,'approved_at',a.approved_at,
      'title',case when a.source_type='external' and (a.student_id is null or exists(select 1 from public.student_achievement_consents c where c.achievement_id=a.id and c.status='active' and 'achievement_title'=any(c.permitted_fields))) then a.external_title else case when a.category='exam_rank' then 'Examination rank achievement' when a.category='reward_recognition' then 'Academic reward recognition' else 'Verified external achievement' end end,
      'consented_fields',coalesce((select c.permitted_fields from public.student_achievement_consents c where c.achievement_id=a.id and c.status='active'),'{}'::text[])
    ) as item from public.student_achievements a
    where a.institute_id=v_institute and private.website_achievement_is_eligible(v_institute,a.id)
    order by a.created_at desc,a.id limit p_limit offset p_offset
  ) q;
  return jsonb_build_object('achievements',v_items,'limit',p_limit,'offset',p_offset);
end $$;
revoke all on function public.list_website_eligible_achievements(uuid,integer,integer) from public,anon;
grant execute on function public.list_website_eligible_achievements(uuid,integer,integer) to authenticated;

create or replace function private.website_testimonial_content_valid(p_testimonial jsonb,p_website_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_photo uuid;
begin
  if jsonb_typeof(p_testimonial)<>'object' or nullif(btrim(p_testimonial->>'author_name'),'') is null or char_length(btrim(p_testimonial->>'author_name'))>200 or p_testimonial->>'author_type' is null or p_testimonial->>'author_type' not in('student','parent') or nullif(btrim(p_testimonial->>'text'),'') is null or char_length(btrim(p_testimonial->>'text'))>2000 then return false;end if;
  if (p_testimonial->>'author_name')~*'<\s*/?\s*[a-z][^>]*>' or (p_testimonial->>'text')~*'<\s*/?\s*[a-z][^>]*>' then return false;end if;
  if p_testimonial->>'course_or_designation' is not null and char_length(btrim(p_testimonial->>'course_or_designation'))>160 then return false;end if;
  if p_testimonial->'rating'<>'null'::jsonb and (jsonb_typeof(p_testimonial->'rating')<>'number' or (p_testimonial->>'rating')::integer not between 1 and 5 or (p_testimonial->>'rating')::numeric<>(p_testimonial->>'rating')::integer) then return false;end if;
  if p_testimonial->>'photo_asset_id' is not null then
    begin v_photo:=(p_testimonial->>'photo_asset_id')::uuid;exception when others then return false;end;
    if not private.website_asset_is_eligible(p_website_id,v_photo,'marketing') then return false;end if;
  end if;
  return true;
end $$;
revoke all on function private.website_testimonial_content_valid(jsonb,uuid) from public,anon,authenticated;
grant execute on function private.website_testimonial_content_valid(jsonb,uuid) to service_role;

create or replace function private.website_testimonial_publicly_eligible(p_website_id uuid,p_testimonial_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.institute_websites w
    cross join lateral jsonb_array_elements(coalesce(w.published_config->'testimonials','[]'::jsonb)) t(item)
    join lateral (select e.action,e.approved_content from public.website_testimonial_consent_events e where e.website_id=w.id and e.testimonial_id=p_testimonial_id order by e.event_order desc limit 1) consent on true
    where w.id=p_website_id and w.status='published' and t.item->>'id'=p_testimonial_id::text
      and t.item->>'is_visible'='true' and consent.action='confirmed'
      and consent.approved_content=private.website_testimonial_content(t.item)
      and t.item->>'photo_asset_id' is null
  )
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
declare v_institute uuid;v_revision integer;v_config jsonb;v_items jsonb;v_next jsonb:='[]'::jsonb;v_item jsonb;v_updated jsonb;v_id uuid;v_found boolean:=false;v_content jsonb;v_event public.website_testimonial_consent_events%rowtype;v_member uuid;v_changed boolean:=false;v_requested_visible boolean;
begin
  select institute_id,draft_revision,draft_config into v_institute,v_revision,v_config from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if v_revision<>p_expected_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001';end if;
  if p_action='withdraw_consent' then
    if not private.has_institute_permission(v_institute,'website.consent.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  else
    if not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
    perform private.assert_institute_subscription_active(v_institute);perform private.assert_institute_feature_enabled(v_institute,'website.enabled');
  end if;
  v_member:=private.current_institute_member_id(v_institute);v_items:=coalesce(v_config->'testimonials','[]'::jsonb);
  if jsonb_typeof(v_items)<>'array' then raise exception 'WEBSITE_TESTIMONIALS_INVALID' using errcode='22023';end if;
  if p_action='create' then
    v_id:=coalesce(p_testimonial_id,gen_random_uuid());
    if exists(select 1 from jsonb_array_elements(v_items) t(item) where t.item->>'id'=v_id::text) then raise exception 'WEBSITE_TESTIMONIAL_ID_CONFLICT' using errcode='23505';end if;
    v_item:=jsonb_build_object('id',v_id,'author_name',p_payload->'author_name','author_type',p_payload->'author_type','text',p_payload->'text','course_or_designation',coalesce(p_payload->'course_or_designation','null'::jsonb),'rating',coalesce(p_payload->'rating','null'::jsonb),'photo_asset_id',coalesce(p_payload->'photo_asset_id','null'::jsonb),'is_visible',false,'display_order',coalesce((p_payload->>'display_order')::integer,0),'consent_confirmed_at',null,'consent_confirmed_by',null,'consent_withdrawn_at',null,'consent_withdrawn_by',null,'consent_withdrawal_reason',null);
    if not private.website_testimonial_content_valid(v_item,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;
    v_next:=v_items||jsonb_build_array(v_item);v_found:=true;v_changed:=true;
  else
    if p_testimonial_id is null then raise exception 'WEBSITE_TESTIMONIAL_NOT_FOUND' using errcode='P0002';end if;
    for v_item in select value from jsonb_array_elements(v_items) loop
      if v_item->>'id'=p_testimonial_id::text then
        v_found:=true;
        if p_action='remove' then
          v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
          perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'removed',null,'testimonial removed');
          v_changed:=true;continue;
        elsif p_action='confirm_consent' then
          if not private.has_institute_permission(v_institute,'website.consent.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
          if not private.website_testimonial_content_valid(v_item,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;
          v_content:=private.website_testimonial_content(v_item);
          perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'confirmed',v_content,null);
          v_item:=v_item||jsonb_build_object('consent_confirmed_at',statement_timestamp(),'consent_confirmed_by',v_member,'consent_withdrawn_at',null,'consent_withdrawn_by',null,'consent_withdrawal_reason',null);
          v_changed:=true;
        elsif p_action='withdraw_consent' then
          v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
          if v_event.action='withdrawn' or not exists(select 1 from public.website_testimonial_consent_events e where e.website_id=p_website_id and e.testimonial_id=p_testimonial_id and e.action='confirmed') then raise exception 'ACTIVE_TESTIMONIAL_CONSENT_NOT_FOUND' using errcode='P0002';end if;
          perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'withdrawn',null,nullif(btrim(p_payload->>'reason'),''));
          v_item:=v_item||jsonb_build_object('is_visible',false,'consent_withdrawn_at',statement_timestamp(),'consent_withdrawn_by',v_member,'consent_withdrawal_reason',coalesce(nullif(btrim(p_payload->>'reason'),''),'Consent withdrawn'));
          v_changed:=true;
        elsif p_action='update' then
          v_updated:=v_item||jsonb_build_object('author_name',p_payload->'author_name','author_type',p_payload->'author_type','text',p_payload->'text','course_or_designation',coalesce(p_payload->'course_or_designation','null'::jsonb),'rating',coalesce(p_payload->'rating','null'::jsonb),'photo_asset_id',coalesce(p_payload->'photo_asset_id','null'::jsonb),'display_order',coalesce((p_payload->>'display_order')::integer,(v_item->>'display_order')::integer,0),'is_visible',coalesce((p_payload->>'is_visible')::boolean,false));
          if not private.website_testimonial_content_valid(v_updated,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;
          v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
          if private.website_testimonial_content(v_updated) is distinct from private.website_testimonial_content(v_item) and v_event.action='confirmed' then
            perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'invalidated',null,'consented testimonial content changed');
            v_updated:=v_updated||jsonb_build_object('is_visible',false,'consent_confirmed_at',null,'consent_confirmed_by',null);
          elsif (v_updated->>'is_visible')::boolean and (v_event.action is distinct from 'confirmed' or v_event.approved_content is distinct from private.website_testimonial_content(v_updated)) then
            raise exception 'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED' using errcode='42501';
          end if;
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
  if v_changed then
    v_config:=jsonb_set(v_config,'{testimonials}',v_next,true);
    update public.institute_websites set draft_config=v_config,draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id returning draft_revision into v_revision;
  end if;
  return jsonb_build_object('testimonial_id',coalesce(v_id,p_testimonial_id),'revision',v_revision,'configuration',v_config,'testimonial',case when p_action='remove' then null else (select t.item from jsonb_array_elements(v_next) t(item) where t.item->>'id'=coalesce(v_id,p_testimonial_id)::text limit 1) end);
end $$;
revoke all on function public.mutate_website_testimonial(uuid,integer,text,uuid,jsonb) from public,anon;
grant execute on function public.mutate_website_testimonial(uuid,integer,text,uuid,jsonb) to authenticated;

create or replace function public.save_website_draft_configuration(p_website_id uuid,p_expected_revision integer,p_configuration jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_revision integer;v_current jsonb;v_config jsonb;v_items jsonb;v_next jsonb:='[]'::jsonb;v_item jsonb;v_id uuid;v_event public.website_testimonial_consent_events%rowtype;v_prior jsonb;v_content jsonb;v_member uuid;v_section jsonb;v_page jsonb;v_ref uuid;v_refs text[];
begin
  select institute_id,draft_revision,draft_config into v_institute,v_revision,v_current from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if not private.has_institute_permission(v_institute,'website.manage') or not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501';end if;
  perform private.assert_institute_subscription_active(v_institute);perform private.assert_institute_feature_enabled(v_institute,'website.enabled');
  if v_revision<>p_expected_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001';end if;
  if jsonb_typeof(p_configuration)<>'object' or jsonb_typeof(p_configuration->'pages')<>'array' or jsonb_typeof(p_configuration->'testimonials')<>'array' or p_configuration->>'schema_version'<>'2' then raise exception 'WEBSITE_CONFIGURATION_INVALID' using errcode='22023';end if;
  v_member:=private.current_institute_member_id(v_institute);v_items:=p_configuration->'testimonials';
  if (select count(*) from jsonb_array_elements(v_items))<>(select count(distinct item->>'id') from jsonb_array_elements(v_items) t(item)) then raise exception 'WEBSITE_TESTIMONIAL_ID_CONFLICT' using errcode='23505';end if;
  if p_configuration->'branding'->>'logo_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(p_configuration->'branding'->>'logo_asset_id')::uuid,'logo') then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
  if p_configuration->'branding'->>'favicon_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(p_configuration->'branding'->>'favicon_asset_id')::uuid,'favicon') then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
  for v_item in select value from jsonb_array_elements(v_items) loop
    begin v_id:=(v_item->>'id')::uuid;exception when others then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end;
    if not private.website_testimonial_content_valid(v_item,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;
    v_content:=private.website_testimonial_content(v_item);
    select t.item into v_prior from jsonb_array_elements(coalesce(v_current->'testimonials','[]'::jsonb)) t(item) where t.item->>'id'=v_id::text limit 1;
    v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);
    if v_prior is not null and private.website_testimonial_content(v_prior) is distinct from v_content and v_event.action='confirmed' then
      perform private.website_testimonial_append_event(p_website_id,v_institute,v_id,'invalidated',null,'consented testimonial content changed');
      v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);
    end if;
    if coalesce((v_item->>'is_visible')::boolean,false) and (v_event.action is distinct from 'confirmed' or v_event.approved_content is distinct from v_content) then raise exception 'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED' using errcode='42501';end if;
    v_item:=v_item||jsonb_build_object(
      'consent_confirmed_at',case when v_event.action='confirmed' and v_event.approved_content=v_content then v_event.created_at else null end,
      'consent_confirmed_by',case when v_event.action='confirmed' and v_event.approved_content=v_content then v_event.actor_member_id else null end,
      'consent_withdrawn_at',case when v_event.action='withdrawn' then v_event.created_at else null end,
      'consent_withdrawn_by',case when v_event.action='withdrawn' then v_event.actor_member_id else null end,
      'consent_withdrawal_reason',case when v_event.action='withdrawn' then v_event.reason else null end
    );
    v_next:=v_next||jsonb_build_array(v_item);
  end loop;
  v_config:=jsonb_set(p_configuration,'{testimonials}',v_next,true);
  for v_page in select value from jsonb_array_elements(v_config->'pages') loop
    for v_section in select value from jsonb_array_elements(coalesce(v_page->'sections','[]'::jsonb)) loop
      if v_section->>'type'='achievements' then
        for v_ref in select value::uuid from jsonb_array_elements_text(coalesce(v_section->'achievement_ids','[]'::jsonb)) loop
          if not private.website_achievement_is_eligible(v_institute,v_ref) then raise exception 'INVALID_WEBSITE_ACHIEVEMENT_REFERENCE' using errcode='23503';end if;
        end loop;
      end if;
      if v_section->>'type' in('hero','about') and v_section->>'image_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(v_section->>'image_asset_id')::uuid,case when v_section->>'type'='hero' then 'hero' else 'section_image' end) then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
    end loop;
  end loop;
  update public.institute_websites set draft_config=v_config,draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id returning draft_revision into v_revision;
  return jsonb_build_object('draft_revision',v_revision,'configuration',v_config);
end $$;
revoke all on function public.save_website_draft_configuration(uuid,integer,jsonb) from public,anon;
grant execute on function public.save_website_draft_configuration(uuid,integer,jsonb) to authenticated;



