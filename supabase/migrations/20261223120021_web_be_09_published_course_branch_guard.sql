create or replace function private.guard_public_website_enquiry_course()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_enquiry public.student_enquiries%rowtype; v_website public.institute_websites%rowtype;
begin
  select * into v_enquiry from public.student_enquiries
    where institute_id = new.institute_id and id = new.enquiry_id;
  if not found or v_enquiry.source <> 'website' or v_enquiry.created_by is not null
     or v_enquiry.source_details->>'channel' <> 'public_website' then return new; end if;
  select * into v_website from public.institute_websites where institute_id = new.institute_id;
  if not found then return new; end if;
  if not exists (
    select 1 from public.website_courses wc
    where wc.website_id = v_website.id and wc.institute_id = new.institute_id
      and wc.course_id = new.course_id
      and public.website_published_content_eligible(v_website.id, 'course_profile', wc.id)
  ) then raise exception 'INVALID_COURSE_SELECTION'; end if;
  if v_enquiry.branch_id is not null and not exists (
    select 1
    from public.academic_courses c
    join public.website_courses wc on wc.institute_id = c.institute_id and wc.course_id = c.id and wc.website_id = v_website.id
    cross join lateral jsonb_array_elements(v_website.published_config->'content'->'courses') course_item
    join public.website_branches wb on wb.website_id = v_website.id and wb.institute_id = v_enquiry.institute_id and wb.branch_id = v_enquiry.branch_id
    where c.institute_id = new.institute_id and c.id = new.course_id
      and course_item->>'id' = wc.id::text
      and course_item->'available_branch_ids' @> jsonb_build_array(wb.id::text)
      and (c.branch_availability_type = 'all' or exists (
        select 1 from public.academic_course_branches cb
        where cb.institute_id = c.institute_id and cb.course_id = c.id and cb.branch_id = v_enquiry.branch_id
      ))
  ) then raise exception 'COURSE_BRANCH_INCOMPATIBLE'; end if;
  return new;
end $$;

create or replace function public.service_submit_public_website_enquiry_at_revision(
  p_website_slug text,
  p_published_revision integer,
  p_student_name text,
  p_phone text,
  p_contact_consent boolean,
  p_privacy_acknowledged boolean,
  p_privacy_policy_reference text,
  p_email text default null,
  p_course_slug text default null,
  p_branch_ref text default null,
  p_message text default null,
  p_attribution jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_website public.institute_websites%rowtype;
begin
  select * into v_website from public.institute_websites
    where slug = lower(btrim(p_website_slug)) for share;
  if not found or v_website.status <> 'published'
     or v_website.published_revision is distinct from p_published_revision then
    raise exception 'WEBSITE_UNAVAILABLE';
  end if;
  if p_course_slug is not null and p_branch_ref is not null and not exists (
    select 1
    from jsonb_array_elements(v_website.published_config->'content'->'courses') course_item
    cross join jsonb_array_elements(v_website.published_config->'content'->'branches') branch_item
    where course_item->>'slug' = p_course_slug and branch_item->>'code' = p_branch_ref
      and course_item->'available_branch_ids' @> jsonb_build_array(branch_item->>'id')
  ) then raise exception 'COURSE_BRANCH_INCOMPATIBLE'; end if;
  return public.service_submit_public_website_enquiry(
    p_website_slug,p_student_name,p_phone,p_contact_consent,p_privacy_acknowledged,p_privacy_policy_reference,
    p_email,p_course_slug,p_branch_ref,p_message,p_attribution,p_idempotency_key
  );
end $$;

revoke all on function public.service_submit_public_website_enquiry_at_revision(text,integer,text,text,boolean,boolean,text,text,text,text,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.service_submit_public_website_enquiry_at_revision(text,integer,text,text,boolean,boolean,text,text,text,text,text,jsonb,text)
  to service_role;
