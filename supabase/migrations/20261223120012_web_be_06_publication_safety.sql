-- WEB-BE-06 — publication permissions, revision serialization and durable
-- emergency suppressions for the website content types without an existing
-- withdrawal/revocation lifecycle.

insert into public.institute_permissions(key,module,description) values
  ('website.preview','website','Preview website draft content'),
  ('website.publish','website','Publish and republish website content'),
  ('website.unpublish','website','Manually unpublish website content'),
  ('website.content.revoke','website','Immediately suppress published website content')
on conflict(key) do nothing;

insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key='administrator'
  and p.key in('website.preview','website.publish','website.unpublish','website.content.revoke')
on conflict do nothing;

create table public.website_content_revocations(
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  website_id uuid not null,
  target_type text not null,
  target_id uuid not null,
  reason text not null,
  revoked_by uuid not null,
  revoked_at timestamptz not null default statement_timestamp(),
  constraint website_content_revocations_website_fk foreign key(institute_id,website_id)
    references public.institute_websites(institute_id,id) on delete cascade,
  constraint website_content_revocations_actor_fk foreign key(institute_id,revoked_by)
    references public.institute_members(institute_id,id) on delete restrict,
  constraint website_content_revocations_target_type check(target_type in('course_profile','faculty_profile','branch_profile','achievement','testimonial')),
  constraint website_content_revocations_reason_length check(char_length(btrim(reason)) between 1 and 1000),
  constraint website_content_revocations_unique unique(website_id,target_type,target_id)
);
create index website_content_revocations_lookup_idx
  on public.website_content_revocations(website_id,target_type,target_id);
alter table public.website_content_revocations enable row level security;
revoke all on public.website_content_revocations from public,anon,authenticated;
grant select,insert on public.website_content_revocations to service_role;

create or replace function private.bump_website_draft_revision_for_profile()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_website uuid;v_institute uuid;v_removed_before text;v_removed_after text;v_member uuid;
begin
  v_website:=new.website_id;v_institute:=new.institute_id;
  if tg_op='UPDATE' then
    v_removed_before:=to_jsonb(old)->>'removed_at';
    v_removed_after:=to_jsonb(new)->>'removed_at';
    -- remove_website_profile already increments once inside its locked RPC.
    if v_removed_before is distinct from v_removed_after and v_removed_after is not null then return new;end if;
  end if;
  v_member:=private.current_institute_member_id(v_institute);
  update public.institute_websites
     set draft_revision=draft_revision+1,updated_by=coalesce(v_member,updated_by)
   where id=v_website and institute_id=v_institute;
  return new;
end $$;
revoke all on function private.bump_website_draft_revision_for_profile() from public,anon,authenticated;

create trigger trg_website_courses_revision
before insert or update on public.website_courses
for each row execute function private.bump_website_draft_revision_for_profile();
create trigger trg_website_faculty_revision
before insert or update on public.website_faculty
for each row execute function private.bump_website_draft_revision_for_profile();
create trigger trg_website_branches_revision
before insert or update on public.website_branches
for each row execute function private.bump_website_draft_revision_for_profile();

create or replace function private.guard_website_publication_write()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (old.status is distinct from new.status
      or old.published_config is distinct from new.published_config
      or old.published_revision is distinct from new.published_revision
      or old.first_published_at is distinct from new.first_published_at
      or old.published_at is distinct from new.published_at
      or old.unpublished_at is distinct from new.unpublished_at)
     and current_setting('studentconnect.website_publication_write',true) is distinct from 'on' then
    raise exception 'WEBSITE_PUBLICATION_RPC_REQUIRED' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.guard_website_publication_write() from public,anon,authenticated;
drop trigger if exists trg_guard_website_publication_write on public.institute_websites;
create trigger trg_guard_website_publication_write before update on public.institute_websites
for each row execute function private.guard_website_publication_write();

create or replace function private.website_content_is_suppressed(p_website_id uuid,p_type text,p_target_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.website_content_revocations r
    where r.website_id=p_website_id and r.target_type=p_type and r.target_id=p_target_id)
$$;
revoke all on function private.website_content_is_suppressed(uuid,text,uuid) from public,anon,authenticated;
grant execute on function private.website_content_is_suppressed(uuid,text,uuid) to service_role;

create or replace function public.publish_website(p_website_id uuid,p_expected_draft_revision integer,p_snapshot jsonb,p_actor_member_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_slug text;v_status text;v_revision integer;v_first timestamptz;v_published_revision integer;v_member uuid;v_entitlements jsonb;v_type text;v_item jsonb;v_id uuid;v_event public.website_testimonial_consent_events%rowtype;v_profile_ok boolean;
begin
  select institute_id,slug,status,draft_revision,first_published_at,published_revision
    into v_institute,v_slug,v_status,v_revision,v_first,v_published_revision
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

create or replace function public.unpublish_website(p_website_id uuid,p_expected_draft_revision integer,p_actor_member_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_slug text;v_status text;v_revision integer;v_published_revision integer;v_first timestamptz;v_published timestamptz;v_unpublished timestamptz;
begin
  select institute_id,slug,status,draft_revision,published_revision,first_published_at,published_at,unpublished_at
    into v_institute,v_slug,v_status,v_revision,v_published_revision,v_first,v_published,v_unpublished
    from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if v_revision<>p_expected_draft_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001';end if;
  if not exists(select 1 from public.institute_members m where m.institute_id=v_institute and m.id=p_actor_member_id and m.status='active') then raise exception 'WEBSITE_PUBLICATION_ACTOR_INVALID' using errcode='42501';end if;
  if v_status='draft' then raise exception 'WEBSITE_NOT_PUBLISHED' using errcode='23514';end if;
  if v_status='published' then
    perform set_config('studentconnect.website_publication_write','on',true);
    update public.institute_websites set status='unpublished',unpublished_at=statement_timestamp(),updated_by=p_actor_member_id where id=p_website_id;
    v_status:='unpublished';v_unpublished:=statement_timestamp();
  end if;
  return jsonb_build_object('website_id',p_website_id,'slug',v_slug,'status',v_status,'draft_revision',v_revision,
    'published_revision',v_published_revision,'first_published_at',v_first,'published_at',v_published,'unpublished_at',v_unpublished);
end $$;
revoke all on function public.unpublish_website(uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.unpublish_website(uuid,integer,uuid) to service_role;

create or replace function public.revoke_website_content(p_website_id uuid,p_target_type text,p_target_id uuid,p_reason text,p_actor_member_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_owned boolean:=false;v_inserted integer:=0;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if p_target_type not in('course_profile','faculty_profile','branch_profile','achievement','testimonial')
     or nullif(btrim(p_reason),'') is null or char_length(btrim(p_reason))>1000 then raise exception 'WEBSITE_REVOCATION_INVALID' using errcode='22023';end if;
  if not exists(select 1 from public.institute_members m where m.institute_id=v_institute and m.id=p_actor_member_id and m.status='active') then raise exception 'WEBSITE_PUBLICATION_ACTOR_INVALID' using errcode='42501';end if;
  if p_target_type='course_profile' then select exists(select 1 from public.website_courses where institute_id=v_institute and website_id=p_website_id and id=p_target_id) into v_owned;
  elsif p_target_type='faculty_profile' then select exists(select 1 from public.website_faculty where institute_id=v_institute and website_id=p_website_id and id=p_target_id) into v_owned;
  elsif p_target_type='branch_profile' then select exists(select 1 from public.website_branches where institute_id=v_institute and website_id=p_website_id and id=p_target_id) into v_owned;
  elsif p_target_type='achievement' then select exists(select 1 from public.student_achievements where institute_id=v_institute and id=p_target_id) into v_owned;
  else select exists(select 1 from jsonb_array_elements(coalesce((select draft_config->'testimonials' from public.institute_websites where id=p_website_id),'[]'::jsonb)) t(item) where t.item->>'id'=p_target_id::text)
       or exists(select 1 from public.website_testimonial_consent_events where institute_id=v_institute and website_id=p_website_id and testimonial_id=p_target_id) into v_owned;
  end if;
  if not v_owned then raise exception 'WEBSITE_REVOCATION_TARGET_NOT_FOUND' using errcode='P0002';end if;
  insert into public.website_content_revocations(institute_id,website_id,target_type,target_id,reason,revoked_by)
    values(v_institute,p_website_id,p_target_type,p_target_id,btrim(p_reason),p_actor_member_id)
    on conflict(website_id,target_type,target_id) do nothing;
  get diagnostics v_inserted=row_count;
  return jsonb_build_object('website_id',p_website_id,'target_type',p_target_type,'target_id',p_target_id,
    'revoked',true,'created',v_inserted>0,'restoration_supported',false);
end $$;
revoke all on function public.revoke_website_content(uuid,text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.revoke_website_content(uuid,text,uuid,text,uuid) to service_role;

create or replace function public.website_public_availability(p_website_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_institute uuid;v_status text;v_snapshot jsonb;v_entitlements jsonb;v_published_revision integer;
begin
  select institute_id,status,published_config,published_revision into v_institute,v_status,v_snapshot,v_published_revision from public.institute_websites where id=p_website_id;
  if not found then return jsonb_build_object('available',false,'reason','website_not_found');end if;
  if v_status<>'published' or jsonb_typeof(v_snapshot)<>'object' or v_snapshot->>'snapshot_schema_version'<>'1' then return jsonb_build_object('available',false,'reason','website_unpublished');end if;
  if not exists(select 1 from public.institutes i where i.id=v_institute and i.status='active') then return jsonb_build_object('available',false,'reason','institute_unavailable');end if;
  v_entitlements:=private.build_institute_entitlement_snapshot(v_institute);
  if coalesce((v_entitlements->>'business_operations_enabled')::boolean,false) is not true then return jsonb_build_object('available',false,'reason','subscription_unavailable');end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(v_entitlements->'entitlements','[]'::jsonb)) e where e->>'feature_key'='website.enabled' and (e->>'is_enabled')::boolean) then return jsonb_build_object('available',false,'reason','website_entitlement_disabled');end if;
  return jsonb_build_object('available',true,'reason',null,'published_revision',v_published_revision);
end $$;
revoke all on function public.website_public_availability(uuid) from public,anon,authenticated;
grant execute on function public.website_public_availability(uuid) to service_role;

create or replace function public.website_published_content_eligible(p_website_id uuid,p_target_type text,p_target_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_institute uuid;v_snapshot jsonb;v_selected boolean:=false;v_eligible boolean:=false;
begin
  select institute_id,published_config into v_institute,v_snapshot from public.institute_websites
    where id=p_website_id and status='published';
  if not found or jsonb_typeof(v_snapshot)<>'object' or v_snapshot->>'snapshot_schema_version'<>'1' then return false;end if;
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

create or replace function public.website_testimonial_draft_eligible(p_website_id uuid,p_testimonial_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.institute_websites w
    cross join lateral jsonb_array_elements(coalesce(w.draft_config->'testimonials','[]'::jsonb)) t(item)
    join lateral (select e.action,e.approved_content from public.website_testimonial_consent_events e
      where e.website_id=w.id and e.testimonial_id=p_testimonial_id order by e.event_order desc limit 1) c on true
    where w.id=p_website_id and t.item->>'id'=p_testimonial_id::text and t.item->>'is_visible'='true'
      and t.item->>'photo_asset_id' is null and c.action='confirmed'
      and c.approved_content=private.website_testimonial_content(t.item)
      and not private.website_content_is_suppressed(w.id,'testimonial',p_testimonial_id)
  )
$$;
revoke all on function public.website_testimonial_draft_eligible(uuid,uuid) from public,anon,authenticated;
grant execute on function public.website_testimonial_draft_eligible(uuid,uuid) to service_role;

create or replace function public.revoke_website_asset_safety(p_website_id uuid,p_asset_id uuid,p_actor_member_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_status text;v_revision integer;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002';end if;
  if not exists(select 1 from public.institute_members m where m.institute_id=v_institute and m.id=p_actor_member_id and m.status='active') then raise exception 'WEBSITE_PUBLICATION_ACTOR_INVALID' using errcode='42501';end if;
  select status into v_status from public.website_assets where institute_id=v_institute and website_id=p_website_id and id=p_asset_id for update;
  if not found then raise exception 'WEBSITE_ASSET_NOT_FOUND' using errcode='P0002';end if;
  if v_status='available' then
    update public.website_assets set status='revoked',revoked_at=statement_timestamp() where id=p_asset_id;
    update public.institute_websites set draft_revision=draft_revision+1,updated_by=p_actor_member_id where id=p_website_id;
  end if;
  select draft_revision into v_revision from public.institute_websites where id=p_website_id;
  return jsonb_build_object('website_id',p_website_id,'asset_id',p_asset_id,'revoked',true,'draft_revision',v_revision);
end $$;
revoke all on function public.revoke_website_asset_safety(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.revoke_website_asset_safety(uuid,uuid,uuid) to service_role;
