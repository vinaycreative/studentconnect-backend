-- WEB-BE-04 forward hardening: serialize profile references with asset revocation
-- and bind public eligibility to exact published image/profile selections.
create or replace function private.guard_website_asset_file()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_provider text; v_key text; v_mime text; v_status text; v_visibility text; v_deleted timestamptz;
begin
  select f.storage_provider,f.storage_key,f.mime_type,f.status,f.visibility,f.deleted_at into v_provider,v_key,v_mime,v_status,v_visibility,v_deleted
    from public.shared_files f where f.institute_id=new.institute_id and f.id=new.file_id;
  if not found or v_provider<>'supabase-storage' or v_status<>'available' or v_visibility<>'private' or v_deleted is not null
    or v_key is distinct from new.institute_id::text||'/'||new.website_id::text||'/'||new.file_id::text
    or v_mime not in('image/jpeg','image/png','image/webp') then
    raise exception 'WEBSITE_ASSET_FILE_INELIGIBLE' using errcode='23514';
  end if;
  return new;
end $$;

create or replace function private.guard_website_profile_asset()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_asset_id uuid; v_asset_type text; v_status text; v_allowed text[];
begin
  if tg_table_name='website_courses' then v_asset_id:=new.cover_asset_id; v_allowed:=array['course_cover','marketing'];
  elsif tg_table_name='website_faculty' then v_asset_id:=new.photo_asset_id; v_allowed:=array['faculty_photo','marketing'];
  else v_asset_id:=new.cover_asset_id; v_allowed:=array['branch_cover','marketing']; end if;
  if v_asset_id is null then return new; end if;
  select a.asset_type,a.status into v_asset_type,v_status from public.website_assets a
    where a.institute_id=new.institute_id and a.website_id=new.website_id and a.id=v_asset_id for share;
  if not found or v_status<>'available' or not(v_asset_type=any(v_allowed)) then
    raise exception 'WEBSITE_ASSET_INELIGIBLE' using errcode='23514';
  end if;
  return new;
end $$;

create or replace function private.website_published_selects_profile(p_configuration jsonb,p_profile_id uuid,p_profile_type text)
returns boolean language sql immutable set search_path='' as $$
  select exists(
    select 1 from jsonb_array_elements(coalesce(p_configuration->'pages','[]'::jsonb)) page
    cross join lateral jsonb_array_elements(coalesce(page->'sections','[]'::jsonb)) section
    where section->>'type'=case p_profile_type when 'course' then 'featured_courses' when 'faculty' then 'faculty_showcase' else 'branches' end
      and case p_profile_type when 'course' then section->'course_ids' when 'faculty' then section->'faculty_ids' else section->'branch_ids' end @> jsonb_build_array(p_profile_id::text)
  )
$$;
revoke all on function private.website_published_selects_profile(jsonb,uuid,text) from public,anon,authenticated;

create or replace function public.remove_website_asset(p_website_id uuid,p_asset_id uuid,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid; v_status text; v_file uuid; v_draft jsonb; v_published jsonb; v_referenced boolean; v_member uuid; v_revision integer;
begin
  if p_mode not in('remove','revoke') then raise exception 'WEBSITE_ASSET_MODE_INVALID' using errcode='22023'; end if;
  select w.institute_id,w.draft_config,w.published_config into v_institute,v_draft,v_published
    from public.institute_websites w where w.id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002'; end if;
  if not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select a.status,a.file_id into v_status,v_file from public.website_assets a
    where a.institute_id=v_institute and a.website_id=p_website_id and a.id=p_asset_id for update;
  if not found then raise exception 'WEBSITE_ASSET_NOT_FOUND' using errcode='P0002'; end if;
  if p_mode='remove' then
    v_referenced:=private.jsonb_has_scalar(v_draft,p_asset_id::text) or private.jsonb_has_scalar(v_published,p_asset_id::text)
      or exists(select 1 from public.website_courses where website_id=p_website_id and cover_asset_id=p_asset_id)
      or exists(select 1 from public.website_faculty where website_id=p_website_id and photo_asset_id=p_asset_id)
      or exists(select 1 from public.website_branches where website_id=p_website_id and cover_asset_id=p_asset_id);
    if v_referenced then raise exception 'WEBSITE_ASSET_REFERENCED' using errcode='23503'; end if;
  end if;
  if v_status='available' then
    update public.website_assets set status='revoked',revoked_at=statement_timestamp() where id=p_asset_id;
    v_member:=private.current_institute_member_id(v_institute);
    update public.institute_websites set draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id;
  end if;
  select w.draft_revision into v_revision from public.institute_websites w where w.id=p_website_id;
  return jsonb_build_object('asset_id',p_asset_id,'file_id',v_file,'status','revoked','mode',p_mode,'draft_revision',v_revision,'draft_revision_changed',v_member is not null,'storage_retained',true);
end $$;
revoke all on function public.remove_website_asset(uuid,uuid,text) from public,anon;
grant execute on function public.remove_website_asset(uuid,uuid,text) to authenticated;

create or replace function public.update_website_asset_metadata(p_website_id uuid,p_asset_id uuid,p_asset_type text default null,p_alt_text text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid; v_member uuid; v_status text; v_type text; v_alt text; v_changed boolean:=false; v_asset jsonb; v_revision integer; v_referenced boolean;
begin
  if p_asset_type is null and p_alt_text is null then raise exception 'WEBSITE_ASSET_METADATA_REQUIRED' using errcode='22023'; end if;
  if p_asset_type is not null and p_asset_type not in('logo','favicon','hero','section_image','course_cover','faculty_photo','branch_cover','social_share','marketing') then raise exception 'WEBSITE_ASSET_TYPE_INVALID' using errcode='22023'; end if;
  if p_alt_text is not null and char_length(btrim(p_alt_text))>300 then raise exception 'WEBSITE_ASSET_ALT_TEXT_INVALID' using errcode='22023'; end if;
  select w.institute_id into v_institute from public.institute_websites w where w.id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002'; end if;
  if not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select a.status,a.asset_type,a.alt_text into v_status,v_type,v_alt from public.website_assets a where a.institute_id=v_institute and a.website_id=p_website_id and a.id=p_asset_id for update;
  if not found then raise exception 'WEBSITE_ASSET_NOT_FOUND' using errcode='P0002'; end if;
  if v_status<>'available' then raise exception 'WEBSITE_ASSET_REVOKED' using errcode='23514'; end if;
  if p_asset_type is not null and p_asset_type is distinct from v_type then
    v_referenced:=private.jsonb_has_scalar((select draft_config from public.institute_websites where id=p_website_id),p_asset_id::text)
      or private.jsonb_has_scalar((select published_config from public.institute_websites where id=p_website_id),p_asset_id::text)
      or exists(select 1 from public.website_courses where website_id=p_website_id and cover_asset_id=p_asset_id)
      or exists(select 1 from public.website_faculty where website_id=p_website_id and photo_asset_id=p_asset_id)
      or exists(select 1 from public.website_branches where website_id=p_website_id and cover_asset_id=p_asset_id);
    if v_referenced then raise exception 'WEBSITE_ASSET_TYPE_IN_USE' using errcode='23503'; end if;
    v_type:=p_asset_type;v_changed:=true;
  end if;
  if p_alt_text is not null and btrim(p_alt_text) is distinct from v_alt then
    v_referenced:=private.jsonb_has_scalar((select published_config from public.institute_websites where id=p_website_id),p_asset_id::text)
      or exists(select 1 from public.website_courses c where c.website_id=p_website_id and c.cover_asset_id=p_asset_id and private.website_published_selects_profile((select published_config from public.institute_websites where id=p_website_id),c.id,'course'))
      or exists(select 1 from public.website_faculty f where f.website_id=p_website_id and f.photo_asset_id=p_asset_id and private.website_published_selects_profile((select published_config from public.institute_websites where id=p_website_id),f.id,'faculty'))
      or exists(select 1 from public.website_branches b where b.website_id=p_website_id and b.cover_asset_id=p_asset_id and private.website_published_selects_profile((select published_config from public.institute_websites where id=p_website_id),b.id,'branch'));
    if v_referenced then raise exception 'WEBSITE_ASSET_PUBLISHED_ALT_TEXT_LOCKED' using errcode='23503'; end if;
    v_alt:=btrim(p_alt_text);v_changed:=true;
  end if;
  if v_changed then
    update public.website_assets set asset_type=v_type,alt_text=v_alt where id=p_asset_id returning jsonb_build_object('id',id,'website_id',website_id,'file_id',file_id,'asset_type',asset_type,'alt_text',alt_text,'status',status,'created_at',created_at,'updated_at',updated_at) into v_asset;
    v_member:=private.current_institute_member_id(v_institute);
    update public.institute_websites set draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id returning draft_revision into v_revision;
  else
    select to_jsonb(a) into v_asset from public.website_assets a where a.id=p_asset_id;
    select draft_revision into v_revision from public.institute_websites where id=p_website_id;
  end if;
  return jsonb_build_object('asset',v_asset,'draft_revision',v_revision,'draft_revision_changed',v_changed);
end $$;
revoke all on function public.update_website_asset_metadata(uuid,uuid,text,text) from public,anon;
grant execute on function public.update_website_asset_metadata(uuid,uuid,text,text) to authenticated;

create or replace function private.website_asset_publicly_eligible(p_website_id uuid,p_asset_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.website_assets a
    join public.institute_websites w on w.institute_id=a.institute_id and w.id=a.website_id
    join public.shared_files f on f.institute_id=a.institute_id and f.id=a.file_id
    where a.website_id=p_website_id and a.id=p_asset_id and a.status='available'
      and w.status='published' and w.published_config is not null
      and f.storage_provider='supabase-storage' and f.status='available' and f.visibility='private' and f.deleted_at is null
      and f.storage_key like a.institute_id::text||'/'||a.website_id::text||'/%'
      and f.mime_type in('image/jpeg','image/png','image/webp')
      and (
        w.published_config#>>'{branding,logo_asset_id}'=a.id::text
        or w.published_config#>>'{branding,favicon_asset_id}'=a.id::text
        or exists(select 1 from jsonb_array_elements(coalesce(w.published_config->'pages','[]'::jsonb)) page cross join lateral jsonb_array_elements(coalesce(page->'sections','[]'::jsonb)) section where section->>'image_asset_id'=a.id::text)
        or exists(select 1 from public.website_courses c join public.academic_courses o on o.institute_id=c.institute_id and o.id=c.course_id where c.website_id=w.id and c.cover_asset_id=a.id and c.is_visible and o.status='active' and private.website_published_selects_profile(w.published_config,c.id,'course'))
        or exists(select 1 from public.website_faculty p join public.institute_professors o on o.institute_id=p.institute_id and o.id=p.professor_id where p.website_id=w.id and p.photo_asset_id=a.id and p.is_visible and p.consent_confirmed_at is not null and p.consent_withdrawn_at is null and p.removed_at is null and o.status='active' and private.website_published_selects_profile(w.published_config,p.id,'faculty'))
        or exists(select 1 from public.website_branches b join public.institute_branches o on o.institute_id=b.institute_id and o.id=b.branch_id where b.website_id=w.id and b.cover_asset_id=a.id and b.is_visible and o.status='active' and private.website_published_selects_profile(w.published_config,b.id,'branch'))
      )
  )
$$;
revoke all on function private.website_asset_publicly_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function private.website_asset_publicly_eligible(uuid,uuid) to service_role;
