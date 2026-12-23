create or replace function public.website_public_content_safety(p_website_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_snapshot jsonb;v_revision integer;v_courses jsonb;v_faculty jsonb;v_branches jsonb;v_achievements jsonb;v_testimonials jsonb;v_assets jsonb;
begin
  select published_config,published_revision into v_snapshot,v_revision from public.institute_websites where id=p_website_id and status='published';
  if not found or jsonb_typeof(v_snapshot)<>'object' or v_snapshot->>'snapshot_schema_version'<>'1'
     or not coalesce((public.website_public_availability(p_website_id)->>'available')::boolean,false) then
    return jsonb_build_object('available',false,'courses','[]'::jsonb,'faculty','[]'::jsonb,'branches','[]'::jsonb,'achievements','[]'::jsonb,'testimonials','[]'::jsonb,'assets','[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(item->>'id'),'[]'::jsonb) into v_courses from jsonb_array_elements(coalesce(v_snapshot#>'{content,courses}','[]'::jsonb)) item
    where public.website_published_content_eligible(p_website_id,'course_profile',(item->>'id')::uuid);
  select coalesce(jsonb_agg(item->>'id'),'[]'::jsonb) into v_faculty from jsonb_array_elements(coalesce(v_snapshot#>'{content,faculty}','[]'::jsonb)) item
    where public.website_published_content_eligible(p_website_id,'faculty_profile',(item->>'id')::uuid);
  select coalesce(jsonb_agg(item->>'id'),'[]'::jsonb) into v_branches from jsonb_array_elements(coalesce(v_snapshot#>'{content,branches}','[]'::jsonb)) item
    where public.website_published_content_eligible(p_website_id,'branch_profile',(item->>'id')::uuid);
  select coalesce(jsonb_agg(item->>'id'),'[]'::jsonb) into v_achievements from jsonb_array_elements(coalesce(v_snapshot#>'{content,achievements}','[]'::jsonb)) item
    where public.website_published_content_eligible(p_website_id,'achievement',(item->>'id')::uuid);
  select coalesce(jsonb_agg(item->>'id'),'[]'::jsonb) into v_testimonials from jsonb_array_elements(coalesce(v_snapshot#>'{content,testimonials}','[]'::jsonb)) item
    where public.website_published_content_eligible(p_website_id,'testimonial',(item->>'id')::uuid);
  select coalesce(jsonb_agg(item->>'id'),'[]'::jsonb) into v_assets from jsonb_array_elements(coalesce(v_snapshot->'asset_references','[]'::jsonb)) item
    where public.website_published_content_eligible(p_website_id,'asset',(item->>'id')::uuid)
      and not exists(
        select 1 from public.website_faculty f where f.website_id=p_website_id and f.photo_asset_id=(item->>'id')::uuid
          and private.website_published_selects_profile(v_snapshot,f.id,'faculty')
          and not public.website_published_content_eligible(p_website_id,'faculty_profile',f.id)
      );
  return jsonb_build_object('available',true,'published_revision',v_revision,'courses',v_courses,'faculty',v_faculty,'branches',v_branches,'achievements',v_achievements,'testimonials',v_testimonials,'assets',v_assets);
exception when invalid_text_representation or invalid_parameter_value then
  return jsonb_build_object('available',false,'courses','[]'::jsonb,'faculty','[]'::jsonb,'branches','[]'::jsonb,'achievements','[]'::jsonb,'testimonials','[]'::jsonb,'assets','[]'::jsonb);
end $$;
revoke all on function public.website_public_content_safety(uuid) from public,anon,authenticated;
grant execute on function public.website_public_content_safety(uuid) to service_role;
