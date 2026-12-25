alter table public.student_enquiries
  add column website_id uuid,
  add column website_attribution jsonb,
  add column contact_consent_at timestamptz,
  add column privacy_acknowledged_at timestamptz,
  add column privacy_policy_reference text,
  add constraint fk_student_enquiries_website foreign key (institute_id, website_id)
    references public.institute_websites(institute_id, id) on delete restrict,
  add constraint chk_student_enquiries_website_metadata check (
    (website_id is null and website_attribution is null and contact_consent_at is null
      and privacy_acknowledged_at is null and privacy_policy_reference is null)
    or (website_id is not null and source = 'website' and website_attribution is not null
      and jsonb_typeof(website_attribution) = 'object' and contact_consent_at is not null
      and privacy_acknowledged_at is not null and privacy_policy_reference is not null)
  );

create index idx_student_enquiries_website_attribution
  on public.student_enquiries(institute_id, website_id, created_at desc)
  where website_id is not null;

create or replace function private.guard_public_website_enquiry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_website public.institute_websites%rowtype;
begin
  if new.source <> 'website' or new.created_by is not null
     or new.source_details->>'channel' <> 'public_website' then return new; end if;
  select * into v_website from public.institute_websites
    where institute_id = new.institute_id for share;
  if not found then return new; end if;
  if v_website.status <> 'published'
     or not coalesce((public.website_public_availability(v_website.id)->>'available')::boolean, false)
     or coalesce(v_website.published_config->'lead_generation'->>'enabled', 'true') <> 'true' then
    raise exception 'WEBSITE_NOT_AVAILABLE';
  end if;
  if new.branch_id is not null and not exists (
    select 1 from public.website_branches wb
    where wb.website_id = v_website.id and wb.institute_id = new.institute_id
      and wb.branch_id = new.branch_id
      and public.website_published_content_eligible(v_website.id, 'branch_profile', wb.id)
  ) then raise exception 'INVALID_BRANCH_SELECTION'; end if;
  return new;
end $$;

create trigger trg_guard_public_website_enquiry
before insert or update of source, source_details, branch_id on public.student_enquiries
for each row execute function private.guard_public_website_enquiry();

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
    select 1 from public.academic_courses c
    where c.institute_id = new.institute_id and c.id = new.course_id
      and (c.branch_availability_type = 'all' or exists (
        select 1 from public.academic_course_branches cb
        where cb.institute_id = c.institute_id and cb.course_id = c.id and cb.branch_id = v_enquiry.branch_id
      ))
  ) then raise exception 'COURSE_BRANCH_INCOMPATIBLE'; end if;
  return new;
end $$;

create constraint trigger trg_guard_public_website_enquiry_course
after insert or update on public.student_enquiry_courses
deferrable initially deferred for each row execute function private.guard_public_website_enquiry_course();

create or replace function public.service_submit_public_website_enquiry(
  p_website_slug text,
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
declare
  v_website public.institute_websites%rowtype;
  v_course_profile_id uuid;
  v_course_id uuid;
  v_branch_profile_id uuid;
  v_branch_id uuid;
  v_result jsonb;
  v_enquiry_code text;
  v_policy_sections jsonb;
  v_key text;
  v_value jsonb;
  v_success_message text;
begin
  select * into v_website from public.institute_websites
    where slug = lower(btrim(p_website_slug)) for share;
  if not found then raise exception 'WEBSITE_NOT_FOUND'; end if;
  if v_website.status <> 'published'
     or not coalesce((public.website_public_availability(v_website.id)->>'available')::boolean, false)
     or v_website.published_config->>'snapshot_schema_version' <> '1' then
    raise exception 'WEBSITE_UNAVAILABLE';
  end if;
  if coalesce(v_website.published_config->'lead_generation'->>'enabled', 'true') <> 'true' then
    raise exception 'WEBSITE_ENQUIRY_DISABLED';
  end if;
  if p_contact_consent is not true or p_privacy_acknowledged is not true then
    raise exception 'WEBSITE_CONSENT_REQUIRED';
  end if;
  v_policy_sections := v_website.published_config->'privacy'->'sections';
  if jsonb_typeof(v_policy_sections) is distinct from 'array' then
    raise exception 'PRIVACY_POLICY_UNAVAILABLE';
  end if;
  if jsonb_array_length(v_policy_sections) = 0 or p_privacy_policy_reference is null
     or p_privacy_policy_reference !~ '^sha256:[0-9a-f]{64}$' then raise exception 'PRIVACY_POLICY_UNAVAILABLE'; end if;
  if jsonb_typeof(coalesce(p_attribution, '{}'::jsonb)) <> 'object'
     or octet_length(coalesce(p_attribution, '{}'::jsonb)::text) > 4096 then
    raise exception 'INVALID_ATTRIBUTION';
  end if;
  for v_key, v_value in select key, value from jsonb_each(coalesce(p_attribution, '{}'::jsonb)) loop
    if v_key not in ('hostname','landing_path','referrer','utm_source','utm_medium','utm_campaign','utm_content','utm_term')
       or jsonb_typeof(v_value) not in ('string','null') then raise exception 'INVALID_ATTRIBUTION'; end if;
  end loop;

  if p_course_slug is not null then
    select (item->>'id')::uuid into v_course_profile_id
    from jsonb_array_elements(v_website.published_config->'content'->'courses') item
    where item->>'slug' = p_course_slug limit 1;
    if v_course_profile_id is null
       or not public.website_published_content_eligible(v_website.id, 'course_profile', v_course_profile_id) then
      raise exception 'INVALID_COURSE_SELECTION';
    end if;
    select course_id into v_course_id from public.website_courses
      where website_id = v_website.id and institute_id = v_website.institute_id and id = v_course_profile_id;
    if v_course_id is null then raise exception 'INVALID_COURSE_SELECTION'; end if;
  end if;
  if p_branch_ref is not null then
    select (item->>'id')::uuid into v_branch_profile_id
    from jsonb_array_elements(v_website.published_config->'content'->'branches') item
    where item->>'code' = p_branch_ref limit 1;
    if v_branch_profile_id is null
       or not public.website_published_content_eligible(v_website.id, 'branch_profile', v_branch_profile_id) then
      raise exception 'INVALID_BRANCH_SELECTION';
    end if;
    select branch_id into v_branch_id from public.website_branches
      where website_id = v_website.id and institute_id = v_website.institute_id and id = v_branch_profile_id;
    if v_branch_id is null then raise exception 'INVALID_BRANCH_SELECTION'; end if;
  end if;
  if v_course_id is not null and v_branch_id is not null and not exists (
    select 1 from public.academic_courses c
    where c.institute_id = v_website.institute_id and c.id = v_course_id
      and (c.branch_availability_type = 'all' or exists (
        select 1 from public.academic_course_branches cb
        where cb.institute_id = c.institute_id and cb.course_id = c.id and cb.branch_id = v_branch_id
      ))
  ) then raise exception 'COURSE_BRANCH_INCOMPATIBLE'; end if;

  v_result := public.service_submit_public_student_enquiry(
    v_website.institute_id::text, p_student_name, p_email, p_phone, null, null,
    v_branch_id, p_message, case when v_course_id is null then '{}'::uuid[] else array[v_course_id] end,
    p_idempotency_key
  );
  if coalesce((v_result->>'replayed')::boolean, false) is not true then
    v_enquiry_code := v_result->'enquiry'->>'enquiry_code';
    update public.student_enquiries set
      website_id = v_website.id,
      website_attribution = coalesce(p_attribution, '{}'::jsonb),
      contact_consent_at = statement_timestamp(),
      privacy_acknowledged_at = statement_timestamp(),
      privacy_policy_reference = p_privacy_policy_reference
    where institute_id = v_website.institute_id and enquiry_code = v_enquiry_code
      and source = 'website' and website_id is null;
  end if;
  v_success_message := coalesce(nullif(v_website.published_config->'lead_generation'->>'success_message',''),
    'Thank you for your enquiry. Our team will contact you shortly.');
  return jsonb_build_object('accepted', true, 'message', v_success_message,
    'replayed', coalesce((v_result->>'replayed')::boolean, false));
end $$;

revoke all on function public.service_submit_public_website_enquiry(text,text,text,boolean,boolean,text,text,text,text,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.service_submit_public_website_enquiry(text,text,text,boolean,boolean,text,text,text,text,text,jsonb,text)
  to service_role;

revoke all on function private.guard_public_website_enquiry() from public, anon, authenticated;
revoke all on function private.guard_public_website_enquiry_course() from public, anon, authenticated;
