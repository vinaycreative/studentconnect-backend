-- WEB-BE-05: prevent direct table updates from bypassing testimonial consent
-- canonicalization and keep content edits on the website revision RPC.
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

create or replace function private.website_achievement_is_eligible(p_institute_id uuid,p_achievement_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1
    from public.student_achievements a
    where a.institute_id=p_institute_id
      and a.id=p_achievement_id
      and a.status in ('approved','published')
      and a.approved_at is not null
      and a.approved_by is not null
      and (
        (
          a.source_type='internal'
          and a.ranking_entry_id is not null
          and exists(
            select 1
            from public.academic_exam_ranking_entries e
            join public.academic_exam_rankings r on r.institute_id=e.institute_id and r.id=e.ranking_id
            join public.academic_exams x on x.institute_id=r.institute_id and x.id=r.exam_id
            where e.institute_id=a.institute_id and e.id=a.ranking_entry_id
              and r.status='finalized' and x.status<>'cancelled' and x.results_published_at is not null
          )
          and exists(
            select 1
            from public.student_achievement_consents c
            join public.students s on s.institute_id=c.institute_id and s.id=c.student_id
            where c.institute_id=a.institute_id and c.achievement_id=a.id and c.status='active'
              and c.permitted_fields @> array['name']::text[]
              and c.permitted_fields && array['rank','reward','headline']::text[]
              and (
                ((s.date_of_birth is null or s.date_of_birth>(current_date-interval '18 years')::date) and c.consenting_party_type='guardian')
                or (s.date_of_birth<=(current_date-interval '18 years')::date and c.consenting_party_type='student')
              )
          )
        )
        or (
          a.source_type='external'
          and a.verified_at is not null
          and a.externally_verified_by is not null
          and (
            a.student_id is null
            or exists(
              select 1
              from public.student_achievement_consents c
              join public.students s on s.institute_id=c.institute_id and s.id=c.student_id
              where c.institute_id=a.institute_id and c.achievement_id=a.id and c.student_id=a.student_id and c.status='active'
                and c.permitted_fields @> array['name','achievement_title']::text[]
                and (
                  ((s.date_of_birth is null or s.date_of_birth>(current_date-interval '18 years')::date) and c.consenting_party_type='guardian')
                  or (s.date_of_birth<=(current_date-interval '18 years')::date and c.consenting_party_type='student')
                )
            )
          )
        )
      )
  )
$$;
revoke all on function private.website_achievement_is_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function private.website_achievement_is_eligible(uuid,uuid) to service_role;

create or replace function public.website_testimonial_publicly_eligible(p_website_id uuid,p_testimonial_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.website_testimonial_publicly_eligible(p_website_id,p_testimonial_id)
$$;
revoke all on function public.website_testimonial_publicly_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function public.website_testimonial_publicly_eligible(uuid,uuid) to service_role;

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
      if v_item->>'id'=p_testimonial_id::text then v_found:=true;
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
          if not private.website_testimonial_content_valid(v_updated,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
          if private.website_testimonial_content(v_updated) is distinct from private.website_testimonial_content(v_item) and v_event.action='confirmed' then perform private.website_testimonial_append_event(p_website_id,v_institute,p_testimonial_id,'invalidated',null,'consented testimonial content changed');v_updated:=v_updated||jsonb_build_object('is_visible',false,'consent_confirmed_at',null,'consent_confirmed_by',null);
          elsif (v_updated->>'is_visible')::boolean and (v_event.action is distinct from 'confirmed' or v_event.approved_content is distinct from private.website_testimonial_content(v_updated)) then raise exception 'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED' using errcode='42501';end if;
          v_item:=v_updated;v_changed:=true;
        else raise exception 'WEBSITE_TESTIMONIAL_ACTION_INVALID' using errcode='22023';end if;
      end if;
      v_next:=v_next||jsonb_build_array(v_item);
    end loop;
    if not v_found and p_action='withdraw_consent' then v_event:=private.website_testimonial_latest_consent(p_website_id,p_testimonial_id);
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
    if not exists(select 1 from jsonb_array_elements(v_items) t(item) where t.item->>'id'=v_prior->>'id') then begin v_id:=(v_prior->>'id')::uuid;exception when others then continue;end;v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);if v_event.action='confirmed' then perform private.website_testimonial_append_event(p_website_id,v_institute,v_id,'removed',null,'testimonial removed from draft configuration');end if;end if;
  end loop;
  if p_configuration->'branding'->>'logo_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(p_configuration->'branding'->>'logo_asset_id')::uuid,'logo') then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
  if p_configuration->'branding'->>'favicon_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(p_configuration->'branding'->>'favicon_asset_id')::uuid,'favicon') then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
  for v_item in select value from jsonb_array_elements(v_items) loop
    begin v_id:=(v_item->>'id')::uuid;exception when others then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end;
    if not private.website_testimonial_content_valid(v_item,p_website_id) then raise exception 'WEBSITE_TESTIMONIAL_INVALID' using errcode='22023';end if;v_content:=private.website_testimonial_content(v_item);
    select t.item into v_prior from jsonb_array_elements(coalesce(v_current->'testimonials','[]'::jsonb)) t(item) where t.item->>'id'=v_id::text limit 1;v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);
    if v_prior is not null and private.website_testimonial_content(v_prior) is distinct from v_content and v_event.action='confirmed' then perform private.website_testimonial_append_event(p_website_id,v_institute,v_id,'invalidated',null,'consented testimonial content changed');v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);end if;
    if coalesce((v_item->>'is_visible')::boolean,false) and (v_event.action is distinct from 'confirmed' or v_event.approved_content is distinct from v_content) then raise exception 'WEBSITE_TESTIMONIAL_CONSENT_REQUIRED' using errcode='42501';end if;
    v_item:=v_item||jsonb_build_object('consent_confirmed_at',case when v_event.action='confirmed' and v_event.approved_content=v_content then v_event.created_at else null end,'consent_confirmed_by',case when v_event.action='confirmed' and v_event.approved_content=v_content then v_event.actor_member_id else null end,'consent_withdrawn_at',case when v_event.action='withdrawn' then v_event.created_at else null end,'consent_withdrawn_by',case when v_event.action='withdrawn' then v_event.actor_member_id else null end,'consent_withdrawal_reason',case when v_event.action='withdrawn' then v_event.reason else null end);v_next:=v_next||jsonb_build_array(v_item);
  end loop;
  v_config:=jsonb_set(p_configuration,'{testimonials}',v_next,true);
  for v_page in select value from jsonb_array_elements(v_config->'pages') loop for v_section in select value from jsonb_array_elements(coalesce(v_page->'sections','[]'::jsonb)) loop
    if v_section->>'type'='achievements' then for v_ref in select value::uuid from jsonb_array_elements_text(coalesce(v_section->'achievement_ids','[]'::jsonb)) loop if not private.website_achievement_is_eligible(v_institute,v_ref) then raise exception 'INVALID_WEBSITE_ACHIEVEMENT_REFERENCE' using errcode='23503';end if;end loop;end if;
    if v_section->>'type' in('hero','about') and v_section->>'image_asset_id' is not null and not private.website_asset_is_eligible(p_website_id,(v_section->>'image_asset_id')::uuid,case when v_section->>'type'='hero' then 'hero' else 'section_image' end) then raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23503';end if;
  end loop;end loop;
  perform set_config('studentconnect.website_config_write','on',true);
  update public.institute_websites set draft_config=v_config,draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id returning draft_revision into v_revision;
  return jsonb_build_object('draft_revision',v_revision,'configuration',v_config);
end $$;
revoke all on function public.save_website_draft_configuration(uuid,integer,jsonb) from public,anon;
grant execute on function public.save_website_draft_configuration(uuid,integer,jsonb) to authenticated;

