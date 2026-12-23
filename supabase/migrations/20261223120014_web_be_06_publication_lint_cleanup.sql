-- WEB-BE-06 — Remove unused local variables from the publication RPC.
create or replace function public.publish_website(p_website_id uuid,p_expected_draft_revision integer,p_snapshot jsonb,p_actor_member_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_slug text;v_revision integer;v_first timestamptz;v_published_revision integer;v_entitlements jsonb;v_type text;v_item jsonb;v_id uuid;v_event public.website_testimonial_consent_events%rowtype;v_profile_ok boolean;
begin
  select institute_id,slug,draft_revision,first_published_at,published_revision
    into v_institute,v_slug,v_revision,v_first,v_published_revision
    from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if v_revision<>p_expected_draft_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001';end if;
  if not exists(select 1 from public.institute_members m where m.institute_id=v_institute and m.id=p_actor_member_id and m.status='active') then raise exception 'WEBSITE_PUBLICATION_ACTOR_INVALID' using errcode='42501';end if;
  if not exists(select 1 from public.institutes i where i.id=v_institute and i.status='active') then raise exception 'INSTITUTE_UNAVAILABLE' using errcode='42501';end if;
  v_entitlements:=private.build_institute_entitlement_snapshot(v_institute);
  if coalesce((v_entitlements->>'business_operations_enabled')::boolean,false) is not true
     or not exists(select 1 from jsonb_array_elements(coalesce(v_entitlements->'entitlements','[]'::jsonb)) e where e->>'feature_key'='website.enabled' and (e->>'is_enabled')::boolean) then
    raise exception 'WEBSITE_ENTITLEMENT_UNAVAILABLE' using errcode='42501';
  end if;
  if jsonb_typeof(p_snapshot)<>'object' or p_snapshot->>'snapshot_schema_version'<>'1'
     or p_snapshot#>>'{website_identity,id}'<>p_website_id::text
     or p_snapshot#>>'{website_identity,slug}'<>v_slug
     or (p_snapshot->>'draft_revision')::integer<>v_revision
     or jsonb_typeof(p_snapshot->'pages')<>'array'
     or jsonb_typeof(p_snapshot#>'{content,courses}')<>'array'
     or jsonb_typeof(p_snapshot#>'{content,faculty}')<>'array'
     or jsonb_typeof(p_snapshot#>'{content,branches}')<>'array'
     or jsonb_typeof(p_snapshot#>'{content,achievements}')<>'array'
     or jsonb_typeof(p_snapshot#>'{content,testimonials}')<>'array'
     or jsonb_typeof(p_snapshot->'asset_references')<>'array' then
    raise exception 'WEBSITE_SNAPSHOT_INVALID' using errcode='22023';
  end if;
  if p_snapshot->'template'<>'"modern"'::jsonb or not exists(select 1 from jsonb_array_elements(p_snapshot->'pages') p where p->>'type'='home' and (p->>'enabled')::boolean) then
    raise exception 'WEBSITE_SNAPSHOT_INVALID' using errcode='22023';
  end if;
  for v_type,v_item in
    select 'course_profile',value from jsonb_array_elements(p_snapshot#>'{content,courses}')
    union all select 'faculty_profile',value from jsonb_array_elements(p_snapshot#>'{content,faculty}')
    union all select 'branch_profile',value from jsonb_array_elements(p_snapshot#>'{content,branches}')
  loop
    begin v_id:=(v_item->>'id')::uuid;exception when others then raise exception 'WEBSITE_SNAPSHOT_INVALID' using errcode='22023';end;
    if private.website_content_is_suppressed(p_website_id,v_type,v_id) then raise exception 'WEBSITE_CONTENT_REVOKED' using errcode='23514';end if;
    if v_type='course_profile' then
      select exists(select 1 from public.website_courses c join public.academic_courses o on o.institute_id=c.institute_id and o.id=c.course_id
        where c.website_id=p_website_id and c.id=v_id and c.is_visible and o.status='active') into v_profile_ok;
    elsif v_type='faculty_profile' then
      select exists(select 1 from public.website_faculty f join public.institute_professors o on o.institute_id=f.institute_id and o.id=f.professor_id
        where f.website_id=p_website_id and f.id=v_id and f.is_visible and f.consent_confirmed_at is not null and f.consent_withdrawn_at is null and f.removed_at is null and o.status='active') into v_profile_ok;
    else
      select exists(select 1 from public.website_branches b join public.institute_branches o on o.institute_id=b.institute_id and o.id=b.branch_id
        where b.website_id=p_website_id and b.id=v_id and b.is_visible and o.status='active') into v_profile_ok;
    end if;
    if not v_profile_ok then raise exception 'WEBSITE_PROFILE_BECAME_INELIGIBLE' using errcode='23514';end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_snapshot#>'{content,achievements}') loop
    begin v_id:=(v_item->>'id')::uuid;exception when others then raise exception 'WEBSITE_SNAPSHOT_INVALID' using errcode='22023';end;
    if private.website_content_is_suppressed(p_website_id,'achievement',v_id) or not private.website_achievement_is_eligible(v_institute,v_id) then raise exception 'WEBSITE_ACHIEVEMENT_BECAME_INELIGIBLE' using errcode='23514';end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_snapshot#>'{content,testimonials}') loop
    begin v_id:=(v_item->>'id')::uuid;exception when others then raise exception 'WEBSITE_SNAPSHOT_INVALID' using errcode='22023';end;
    v_event:=private.website_testimonial_latest_consent(p_website_id,v_id);
    if private.website_content_is_suppressed(p_website_id,'testimonial',v_id)
       or (v_item->>'is_visible')::boolean is not true
       or v_item->>'photo_asset_id' is not null
       or v_event.action is distinct from 'confirmed'
       or v_event.approved_content is distinct from private.website_testimonial_content(v_item) then
      raise exception 'WEBSITE_TESTIMONIAL_BECAME_INELIGIBLE' using errcode='23514';
    end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_snapshot->'asset_references') loop
    begin v_id:=(v_item->>'id')::uuid;exception when others then raise exception 'WEBSITE_SNAPSHOT_INVALID' using errcode='22023';end;
    if not private.website_asset_is_eligible(p_website_id,v_id,v_item->>'usage') then raise exception 'WEBSITE_ASSET_BECAME_INELIGIBLE' using errcode='23514';end if;
  end loop;
  perform set_config('studentconnect.website_publication_write','on',true);
  update public.institute_websites
     set status='published',published_config=p_snapshot,published_revision=v_revision,
         first_published_at=coalesce(first_published_at,statement_timestamp()),published_at=statement_timestamp(),
         unpublished_at=null,updated_by=p_actor_member_id
   where id=p_website_id
   returning first_published_at,published_revision into v_first,v_published_revision;
  return jsonb_build_object('website_id',p_website_id,'slug',v_slug,'status','published','draft_revision',v_revision,
    'published_revision',v_published_revision,'first_published_at',v_first,'published_at',statement_timestamp(),'unpublished_at',null);
end $$;
revoke all on function public.publish_website(uuid,integer,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.publish_website(uuid,integer,jsonb,uuid) to service_role;
