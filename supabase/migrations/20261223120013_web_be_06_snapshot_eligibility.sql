-- WEB-BE-06: allow the composed snapshot's asset usages and expose only
-- consent-filtered achievement fields to the website composer.

create or replace function private.website_asset_is_eligible(p_website_id uuid,p_asset_id uuid,p_usage text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.website_assets a join public.shared_files f on f.institute_id=a.institute_id and f.id=a.file_id
    where a.website_id=p_website_id and a.id=p_asset_id and a.status='available'
      and f.storage_provider='supabase-storage' and f.status='available' and f.visibility='private' and f.deleted_at is null
      and f.storage_key=a.institute_id::text||'/'||a.website_id::text||'/'||a.file_id::text
      and f.mime_type in('image/jpeg','image/png','image/webp')
      and case p_usage
        when 'logo' then a.asset_type in('logo','marketing')
        when 'favicon' then a.asset_type='favicon'
        when 'hero' then a.asset_type in('hero','marketing')
        when 'section_image' then a.asset_type in('section_image','marketing')
        when 'course_cover' then a.asset_type in('course_cover','marketing')
        when 'faculty_photo' then a.asset_type in('faculty_photo','marketing')
        when 'branch_cover' then a.asset_type in('branch_cover','marketing')
        when 'social_share' then a.asset_type in('social_share','marketing')
        when 'marketing' then a.asset_type='marketing'
        else false
      end
  )
$$;
revoke all on function private.website_asset_is_eligible(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.website_asset_is_eligible(uuid,uuid,text) to service_role;

create or replace function public.website_achievement_snapshot(p_website_id uuid,p_achievement_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_institute uuid;v_result jsonb;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,
    'source_type',a.source_type,
    'category',a.category,
    'title',case when a.source_type='external' and (a.student_id is null or 'achievement_title'=any(c.permitted_fields)) then a.external_title else case when a.category='exam_rank' then 'Examination rank achievement' when a.category='reward_recognition' then 'Academic reward recognition' else 'Verified external achievement' end end,
    'achievement_source',case when a.source_type='external' and (a.student_id is null or 'achievement_source'=any(c.permitted_fields)) then a.external_source_name else null end,
    'description',case when a.source_type='external' and (a.student_id is null or 'achievement_description'=any(c.permitted_fields)) then a.external_description else null end,
    'year',case when a.source_type='external' and (a.student_id is null or 'achievement_year'=any(c.permitted_fields)) then a.external_year else null end,
    'marketing_description',case when a.source_type='external' and a.student_id is null then a.external_marketing_description else null end
  ) order by a.created_at desc,a.id),'[]'::jsonb)
  into v_result
  from public.student_achievements a
  left join lateral(select sc.permitted_fields from public.student_achievement_consents sc
    where sc.institute_id=a.institute_id and sc.achievement_id=a.id and sc.status='active' order by sc.granted_at desc limit 1)c on true
  where a.institute_id=v_institute and a.id=any(coalesce(p_achievement_ids,'{}'::uuid[]))
    and private.website_achievement_is_eligible(v_institute,a.id);
  return v_result;
end $$;
revoke all on function public.website_achievement_snapshot(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.website_achievement_snapshot(uuid,uuid[]) to service_role;

create or replace function private.website_asset_publicly_eligible(p_website_id uuid,p_asset_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.website_assets a
    join public.institute_websites w on w.institute_id=a.institute_id and w.id=a.website_id
    join public.shared_files f on f.institute_id=a.institute_id and f.id=a.file_id
    where a.website_id=p_website_id and a.id=p_asset_id and a.status='available'
      and w.status='published' and w.published_config is not null
      and coalesce((public.website_public_availability(w.id)->>'available')::boolean,false)
      and f.storage_provider='supabase-storage' and f.status='available' and f.visibility='private' and f.deleted_at is null
      and f.storage_key=a.institute_id::text||'/'||a.website_id::text||'/'||a.file_id::text
      and f.mime_type in('image/jpeg','image/png','image/webp')
      and (
        w.published_config#>>'{branding,logo_asset_id}'=a.id::text
        or w.published_config#>>'{branding,favicon_asset_id}'=a.id::text
        or exists(select 1 from jsonb_array_elements(coalesce(w.published_config->'pages','[]'::jsonb)) page
          cross join lateral jsonb_array_elements(coalesce(page->'sections','[]'::jsonb)) section where section->>'image_asset_id'=a.id::text)
        or exists(select 1 from public.website_courses c join public.academic_courses o on o.institute_id=c.institute_id and o.id=c.course_id
          where c.website_id=w.id and c.cover_asset_id=a.id and c.is_visible and o.status='active'
            and not private.website_content_is_suppressed(w.id,'course_profile',c.id)
            and private.website_published_selects_profile(w.published_config,c.id,'course'))
        or exists(select 1 from public.website_faculty p join public.institute_professors o on o.institute_id=p.institute_id and o.id=p.professor_id
          where p.website_id=w.id and p.photo_asset_id=a.id and p.is_visible and p.consent_confirmed_at is not null and p.consent_withdrawn_at is null and p.removed_at is null and o.status='active'
            and not private.website_content_is_suppressed(w.id,'faculty_profile',p.id)
            and private.website_published_selects_profile(w.published_config,p.id,'faculty'))
        or exists(select 1 from public.website_branches b join public.institute_branches o on o.institute_id=b.institute_id and o.id=b.branch_id
          where b.website_id=w.id and b.cover_asset_id=a.id and b.is_visible and o.status='active'
            and not private.website_content_is_suppressed(w.id,'branch_profile',b.id)
            and private.website_published_selects_profile(w.published_config,b.id,'branch'))
      )
  )
$$;
revoke all on function private.website_asset_publicly_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function private.website_asset_publicly_eligible(uuid,uuid) to service_role;

create or replace function public.website_published_content_eligible(p_website_id uuid,p_target_type text,p_target_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_institute uuid;v_snapshot jsonb;v_selected boolean:=false;v_eligible boolean:=false;
begin
  select institute_id,published_config into v_institute,v_snapshot from public.institute_websites
    where id=p_website_id and status='published';
  if not found or jsonb_typeof(v_snapshot)<>'object' or v_snapshot->>'snapshot_schema_version'<>'1'
     or not coalesce((public.website_public_availability(p_website_id)->>'available')::boolean,false) then return false;end if;
  if p_target_type='asset' then return private.website_asset_publicly_eligible(p_website_id,p_target_id);end if;
  if p_target_type in('course_profile','faculty_profile','branch_profile') then
    v_selected:=private.website_published_selects_profile(v_snapshot,p_target_id,case p_target_type when 'course_profile' then 'course' when 'faculty_profile' then 'faculty' else 'branch' end);
    if not v_selected or private.website_content_is_suppressed(p_website_id,p_target_type,p_target_id) then return false;end if;
    if p_target_type='course_profile' then select exists(select 1 from public.website_courses c join public.academic_courses o on o.institute_id=c.institute_id and o.id=c.course_id where c.website_id=p_website_id and c.id=p_target_id and c.is_visible and o.status='active') into v_eligible;
    elsif p_target_type='faculty_profile' then select exists(select 1 from public.website_faculty f join public.institute_professors o on o.institute_id=f.institute_id and o.id=f.professor_id where f.website_id=p_website_id and f.id=p_target_id and f.is_visible and f.consent_confirmed_at is not null and f.consent_withdrawn_at is null and f.removed_at is null and o.status='active') into v_eligible;
    else select exists(select 1 from public.website_branches b join public.institute_branches o on o.institute_id=b.institute_id and o.id=b.branch_id where b.website_id=p_website_id and b.id=p_target_id and b.is_visible and o.status='active') into v_eligible;end if;
  elsif p_target_type='achievement' then
    v_selected:=exists(select 1 from jsonb_array_elements(coalesce(v_snapshot->'pages','[]'::jsonb)) p cross join lateral jsonb_array_elements(coalesce(p->'sections','[]'::jsonb)) s where s->>'type'='achievements' and s->'achievement_ids' @> jsonb_build_array(p_target_id::text));
    v_eligible:=v_selected and not private.website_content_is_suppressed(p_website_id,'achievement',p_target_id) and private.website_achievement_is_eligible(v_institute,p_target_id);
  elsif p_target_type='testimonial' then
    v_selected:=exists(select 1 from jsonb_array_elements(coalesce(v_snapshot->'testimonials','[]'::jsonb)) t(item) where t.item->>'id'=p_target_id::text);
    v_eligible:=v_selected and not private.website_content_is_suppressed(p_website_id,'testimonial',p_target_id) and private.website_testimonial_publicly_eligible(p_website_id,p_target_id);
  else return false;end if;
  return v_selected and v_eligible;
end $$;
revoke all on function public.website_published_content_eligible(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.website_published_content_eligible(uuid,text,uuid) to service_role;
