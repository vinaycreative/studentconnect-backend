-- Keep the consent permission scoped to withdrawal and do not grant general profile writes.
drop policy website_faculty_write on public.website_faculty;
create policy website_faculty_write on public.website_faculty for all to authenticated
using(private.has_institute_permission(institute_id,'website.content.manage'))
with check(private.has_institute_permission(institute_id,'website.content.manage'));

create or replace function public.withdraw_website_faculty_consent(p_website_id uuid,p_professor_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid; v_profile uuid; v_withdrawn timestamptz;
begin
  select w.institute_id into v_institute from public.institute_websites w where w.id=p_website_id;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002'; end if;
  if not private.has_institute_permission(v_institute,'website.consent.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  select f.id into v_profile from public.website_faculty f where f.website_id=p_website_id and f.professor_id=p_professor_id and f.removed_at is null for update;
  if not found then raise exception 'WEBSITE_PROFILE_NOT_FOUND' using errcode='P0002'; end if;
  update public.website_faculty set consent_withdrawn_at=statement_timestamp(),is_visible=false where id=v_profile returning consent_withdrawn_at into v_withdrawn;
  return jsonb_build_object('id',v_profile,'consent_withdrawn_at',v_withdrawn,'is_visible',false);
end $$;
revoke all on function public.withdraw_website_faculty_consent(uuid,uuid) from public,anon;
grant execute on function public.withdraw_website_faculty_consent(uuid,uuid) to authenticated;
