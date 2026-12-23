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
  return public.service_submit_public_website_enquiry(
    p_website_slug,p_student_name,p_phone,p_contact_consent,p_privacy_acknowledged,p_privacy_policy_reference,
    p_email,p_course_slug,p_branch_ref,p_message,p_attribution,p_idempotency_key
  );
end $$;

revoke all on function public.service_submit_public_website_enquiry_at_revision(text,integer,text,text,boolean,boolean,text,text,text,text,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.service_submit_public_website_enquiry_at_revision(text,integer,text,text,boolean,boolean,text,text,text,text,text,jsonb,text)
  to service_role;
