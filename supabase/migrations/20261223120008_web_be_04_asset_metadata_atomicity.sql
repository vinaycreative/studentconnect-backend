-- WEB-BE-04 forward hardening: metadata changes serialize with draft saves,
-- preserve published alt text and cannot race asset selection or revocation.
create or replace function public.update_website_asset_metadata(p_website_id uuid,p_asset_id uuid,p_asset_type text default null,p_alt_text text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid; v_member uuid; v_status text; v_type text; v_alt text; v_changed boolean:=false; v_asset jsonb; v_revision integer; v_referenced boolean; v_published jsonb;
begin
  if p_asset_type is null and p_alt_text is null then raise exception 'WEBSITE_ASSET_METADATA_REQUIRED' using errcode='22023'; end if;
  if p_asset_type is not null and p_asset_type not in('logo','favicon','hero','section_image','course_cover','faculty_photo','branch_cover','social_share','marketing') then raise exception 'WEBSITE_ASSET_TYPE_INVALID' using errcode='22023'; end if;
  if p_alt_text is not null and char_length(btrim(p_alt_text))>300 then raise exception 'WEBSITE_ASSET_ALT_TEXT_INVALID' using errcode='22023'; end if;
  select w.institute_id,w.published_config into v_institute,v_published from public.institute_websites w where w.id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002'; end if;
  if not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select a.status,a.asset_type,a.alt_text into v_status,v_type,v_alt from public.website_assets a where a.institute_id=v_institute and a.website_id=p_website_id and a.id=p_asset_id for update;
  if not found then raise exception 'WEBSITE_ASSET_NOT_FOUND' using errcode='P0002'; end if;
  if v_status<>'available' then raise exception 'WEBSITE_ASSET_REVOKED' using errcode='23514'; end if;
  if p_asset_type is not null and p_asset_type is distinct from v_type then
    v_referenced:=private.jsonb_has_scalar((select draft_config from public.institute_websites where id=p_website_id),p_asset_id::text)
      or private.jsonb_has_scalar(v_published,p_asset_id::text)
      or exists(select 1 from public.website_courses where website_id=p_website_id and cover_asset_id=p_asset_id)
      or exists(select 1 from public.website_faculty where website_id=p_website_id and photo_asset_id=p_asset_id)
      or exists(select 1 from public.website_branches where website_id=p_website_id and cover_asset_id=p_asset_id);
    if v_referenced then raise exception 'WEBSITE_ASSET_TYPE_IN_USE' using errcode='23503'; end if;
    v_type:=p_asset_type;v_changed:=true;
  end if;
  if p_alt_text is not null and btrim(p_alt_text) is distinct from v_alt then
    v_referenced:=private.jsonb_has_scalar(v_published,p_asset_id::text)
      or exists(select 1 from public.website_courses c where c.website_id=p_website_id and c.cover_asset_id=p_asset_id and private.website_published_selects_profile(v_published,c.id,'course'))
      or exists(select 1 from public.website_faculty f where f.website_id=p_website_id and f.photo_asset_id=p_asset_id and private.website_published_selects_profile(v_published,f.id,'faculty'))
      or exists(select 1 from public.website_branches b where b.website_id=p_website_id and b.cover_asset_id=p_asset_id and private.website_published_selects_profile(v_published,b.id,'branch'));
    if v_referenced then raise exception 'WEBSITE_ASSET_PUBLISHED_ALT_TEXT_LOCKED' using errcode='23503'; end if;
    v_alt:=btrim(p_alt_text);v_changed:=true;
  end if;
  if v_changed then
    update public.website_assets set asset_type=v_type,alt_text=v_alt where id=p_asset_id returning jsonb_build_object('id',id,'website_id',website_id,'file_id',file_id,'asset_type',asset_type,'alt_text',alt_text,'status',status,'created_at',created_at,'updated_at',updated_at) into v_asset;
    v_member:=private.current_institute_member_id(v_institute);
    update public.institute_websites set draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id returning draft_revision into v_revision;
  else
    select jsonb_build_object('id',a.id,'website_id',a.website_id,'file_id',a.file_id,'asset_type',a.asset_type,'alt_text',a.alt_text,'status',a.status,'created_at',a.created_at,'updated_at',a.updated_at) into v_asset from public.website_assets a where a.id=p_asset_id;
    select draft_revision into v_revision from public.institute_websites where id=p_website_id;
  end if;
  return jsonb_build_object('asset',v_asset,'draft_revision',v_revision,'draft_revision_changed',v_changed);
end $$;
revoke all on function public.update_website_asset_metadata(uuid,uuid,text,text) from public,anon;
grant execute on function public.update_website_asset_metadata(uuid,uuid,text,text) to authenticated;
