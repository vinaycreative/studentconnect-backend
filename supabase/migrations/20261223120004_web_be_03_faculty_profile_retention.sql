-- Retain faculty consent evidence when a website profile is removed.
alter table public.website_faculty add column removed_at timestamptz;

create or replace function public.remove_website_profile(p_website_id uuid,p_profile_type text,p_profile_id uuid,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid; v_revision integer; v_config jsonb; v_member uuid; v_field text; v_found boolean:=false;
begin
  if p_profile_type not in ('course','faculty','branch') then raise exception 'PROFILE_TYPE_INVALID' using errcode='22023'; end if;
  select w.institute_id,w.draft_revision,w.draft_config into v_institute,v_revision,v_config from public.institute_websites w where w.id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002'; end if;
  if not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  if v_revision<>p_expected_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001'; end if;
  v_field:=case p_profile_type when 'course' then 'course_ids' when 'faculty' then 'faculty_ids' else 'branch_ids' end;
  select exists(select 1 from jsonb_array_elements(coalesce(v_config->'pages','[]'::jsonb)) page cross join lateral jsonb_array_elements(coalesce(page->'sections','[]'::jsonb)) section where jsonb_typeof(section->v_field)='array' and section->v_field @> jsonb_build_array(p_profile_id::text)) into v_found;
  if v_found then raise exception 'PROFILE_REFERENCED_BY_DRAFT' using errcode='23503'; end if;
  if p_profile_type='course' then delete from public.website_courses where website_id=p_website_id and id=p_profile_id;
  elsif p_profile_type='faculty' then update public.website_faculty set removed_at=statement_timestamp(),is_visible=false where website_id=p_website_id and id=p_profile_id and removed_at is null;
  else delete from public.website_branches where website_id=p_website_id and id=p_profile_id; end if;
  if not found then raise exception 'WEBSITE_PROFILE_NOT_FOUND' using errcode='P0002'; end if;
  v_member:=private.current_institute_member_id(v_institute);
  update public.institute_websites set draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id;
  return jsonb_build_object('removed',true,'draft_revision',v_revision+1,'consent_history_preserved',p_profile_type='faculty');
end $$;
