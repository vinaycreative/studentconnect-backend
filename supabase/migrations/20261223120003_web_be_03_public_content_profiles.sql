-- WEB-BE-03 — website-specific public profiles for existing operational records.
alter table public.institute_websites
  add constraint institute_websites_institute_id_id_key unique (institute_id,id);

insert into public.institute_permissions(key,module,description) values
 ('website.content.read','website','View website content profiles'),
 ('website.content.manage','website','Manage website content profiles'),
 ('website.consent.manage','website','Record or withdraw faculty public display consent')
on conflict (key) do nothing;
insert into public.institute_role_permissions(institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r cross join public.institute_permissions p
where r.system_key='administrator' and p.key in ('website.content.read','website.content.manage','website.consent.manage')
on conflict do nothing;

create table public.website_courses (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  website_id uuid not null,
  course_id uuid not null,
  slug text not null,
  short_description text not null default '',
  description text not null default '',
  eligibility text not null default '',
  highlights jsonb not null default '[]'::jsonb,
  cover_asset_id uuid,
  price_display_mode text not null default 'hidden',
  display_price numeric(14,2),
  seo jsonb not null default '{}'::jsonb,
  is_visible boolean not null default false,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_courses_website_fk foreign key(institute_id,website_id) references public.institute_websites(institute_id,id) on delete cascade,
  constraint website_courses_course_fk foreign key(institute_id,course_id) references public.academic_courses(institute_id,id) on delete restrict,
  constraint website_courses_website_course_unique unique(website_id,course_id),
  constraint website_courses_website_slug_unique unique(website_id,slug),
  constraint website_courses_slug_format check(slug=lower(slug) and length(slug) between 3 and 100 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint website_courses_price_mode check(price_display_mode in ('hidden','starting_from','fixed')),
  constraint website_courses_price_value check(display_price is null or display_price>=0),
  constraint website_courses_price_pair check((price_display_mode='hidden' and display_price is null) or (price_display_mode in ('starting_from','fixed') and display_price is not null)),
  constraint website_courses_highlights_array check(jsonb_typeof(highlights)='array'),
  constraint website_courses_seo_object check(jsonb_typeof(seo)='object'),
  constraint website_courses_order_nonnegative check(display_order>=0)
);
create index website_courses_institute_visible_order_idx on public.website_courses(institute_id,is_visible,display_order);
create trigger trg_website_courses_updated_at before update on public.website_courses for each row execute function private.set_updated_at();

create table public.website_faculty (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  website_id uuid not null,
  professor_id uuid not null,
  display_name text not null,
  designation text not null default '',
  qualification text not null default '',
  experience_years integer,
  specializations jsonb not null default '[]'::jsonb,
  biography text not null default '',
  photo_asset_id uuid,
  consent_confirmed_at timestamptz,
  consent_confirmed_by uuid,
  consent_withdrawn_at timestamptz,
  is_visible boolean not null default false,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_faculty_website_fk foreign key(institute_id,website_id) references public.institute_websites(institute_id,id) on delete cascade,
  constraint website_faculty_professor_fk foreign key(institute_id,professor_id) references public.institute_professors(institute_id,id) on delete restrict,
  constraint website_faculty_consent_actor_fk foreign key(institute_id,consent_confirmed_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint website_faculty_website_professor_unique unique(website_id,professor_id),
  constraint website_faculty_experience_nonnegative check(experience_years is null or experience_years>=0),
  constraint website_faculty_specializations_array check(jsonb_typeof(specializations)='array'),
  constraint website_faculty_order_nonnegative check(display_order>=0),
  constraint website_faculty_consent_pair check((consent_confirmed_at is null)=(consent_confirmed_by is null)),
  constraint website_faculty_withdrawal_requires_consent check(consent_withdrawn_at is null or consent_confirmed_at is not null),
  constraint website_faculty_visible_requires_consent check(not is_visible or (consent_confirmed_at is not null and consent_withdrawn_at is null))
);
create index website_faculty_institute_visible_order_idx on public.website_faculty(institute_id,is_visible,display_order);
create trigger trg_website_faculty_updated_at before update on public.website_faculty for each row execute function private.set_updated_at();

create table public.website_branches (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  website_id uuid not null,
  branch_id uuid not null,
  description text not null default '',
  public_phone text,
  public_email text,
  whatsapp_number text,
  opening_hours jsonb not null default '{}'::jsonb,
  maps_url text,
  cover_asset_id uuid,
  is_visible boolean not null default false,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_branches_website_fk foreign key(institute_id,website_id) references public.institute_websites(institute_id,id) on delete cascade,
  constraint website_branches_branch_fk foreign key(institute_id,branch_id) references public.institute_branches(institute_id,id) on delete restrict,
  constraint website_branches_website_branch_unique unique(website_id,branch_id),
  constraint website_branches_hours_object check(jsonb_typeof(opening_hours)='object'),
  constraint website_branches_order_nonnegative check(display_order>=0)
);
create index website_branches_institute_visible_order_idx on public.website_branches(institute_id,is_visible,display_order);
create trigger trg_website_branches_updated_at before update on public.website_branches for each row execute function private.set_updated_at();

create or replace function private.guard_website_faculty_consent()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_member uuid;
begin
  if tg_op='INSERT' then
    if new.consent_confirmed_at is not null or new.consent_confirmed_by is not null or new.consent_withdrawn_at is not null then
      raise exception 'CONSENT_METADATA_SERVER_MANAGED' using errcode='42501';
    end if;
    return new;
  end if;
  if new.consent_confirmed_at is distinct from old.consent_confirmed_at or new.consent_confirmed_by is distinct from old.consent_confirmed_by then
    if not private.has_institute_permission(new.institute_id,'website.consent.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
    if new.consent_confirmed_at is null then raise exception 'CONSENT_CONFIRMATION_CANNOT_BE_CLEARED' using errcode='23514'; end if;
    v_member:=private.current_institute_member_id(new.institute_id);
    new.consent_confirmed_at:=statement_timestamp();
    new.consent_confirmed_by:=v_member;
    new.consent_withdrawn_at:=null;
  elsif new.consent_withdrawn_at is distinct from old.consent_withdrawn_at then
    if not private.has_institute_permission(new.institute_id,'website.consent.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
    if new.consent_withdrawn_at is null or old.consent_confirmed_at is null then raise exception 'ACTIVE_CONSENT_REQUIRED' using errcode='23514'; end if;
    new.consent_withdrawn_at:=statement_timestamp();
    new.is_visible:=false;
  elsif old.consent_withdrawn_at is not null and new.is_visible then
    raise exception 'RENEWED_CONSENT_REQUIRED' using errcode='23514';
  end if;
  return new;
end $$;
create trigger trg_website_faculty_consent_guard before update on public.website_faculty for each row execute function private.guard_website_faculty_consent();

create or replace function public.remove_website_profile(p_website_id uuid,p_profile_type text,p_profile_id uuid,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_institute uuid; v_revision integer; v_config jsonb; v_member uuid; v_field text; v_found boolean:=false;
begin
  if p_profile_type not in ('course','faculty','branch') then raise exception 'PROFILE_TYPE_INVALID' using errcode='22023'; end if;
  select w.institute_id,w.draft_revision,w.draft_config into v_institute,v_revision,v_config
  from public.institute_websites w where w.id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_FOUND' using errcode='P0002'; end if;
  if not private.has_institute_permission(v_institute,'website.content.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  if v_revision<>p_expected_revision then raise exception 'WEBSITE_DRAFT_REVISION_CONFLICT' using errcode='40001'; end if;
  v_field:=case p_profile_type when 'course' then 'course_ids' when 'faculty' then 'faculty_ids' else 'branch_ids' end;
  select exists(select 1 from jsonb_array_elements(coalesce(v_config->'pages','[]'::jsonb)) page
    cross join lateral jsonb_array_elements(coalesce(page->'sections','[]'::jsonb)) section
    where jsonb_typeof(section->v_field)='array' and section->v_field @> jsonb_build_array(p_profile_id::text)) into v_found;
  if v_found then raise exception 'PROFILE_REFERENCED_BY_DRAFT' using errcode='23503'; end if;
  if p_profile_type='course' then delete from public.website_courses where website_id=p_website_id and id=p_profile_id;
  elsif p_profile_type='faculty' then delete from public.website_faculty where website_id=p_website_id and id=p_profile_id;
  else delete from public.website_branches where website_id=p_website_id and id=p_profile_id; end if;
  if not found then raise exception 'WEBSITE_PROFILE_NOT_FOUND' using errcode='P0002'; end if;
  v_member:=private.current_institute_member_id(v_institute);
  update public.institute_websites set draft_revision=draft_revision+1,updated_by=v_member where id=p_website_id;
  return jsonb_build_object('removed',true,'draft_revision',v_revision+1);
end $$;
revoke all on function public.remove_website_profile(uuid,text,uuid,integer) from public,anon;
grant execute on function public.remove_website_profile(uuid,text,uuid,integer) to authenticated;

alter table public.website_courses enable row level security;
alter table public.website_faculty enable row level security;
alter table public.website_branches enable row level security;
create policy website_courses_read on public.website_courses for select to authenticated using(private.has_institute_permission(institute_id,'website.content.read') or private.has_institute_permission(institute_id,'website.content.manage'));
create policy website_courses_write on public.website_courses for all to authenticated using(private.has_institute_permission(institute_id,'website.content.manage')) with check(private.has_institute_permission(institute_id,'website.content.manage'));
create policy website_faculty_read on public.website_faculty for select to authenticated using(private.has_institute_permission(institute_id,'website.content.read') or private.has_institute_permission(institute_id,'website.content.manage') or private.has_institute_permission(institute_id,'website.consent.manage'));
create policy website_faculty_write on public.website_faculty for all to authenticated using(private.has_institute_permission(institute_id,'website.content.manage') or private.has_institute_permission(institute_id,'website.consent.manage')) with check(private.has_institute_permission(institute_id,'website.content.manage') or private.has_institute_permission(institute_id,'website.consent.manage'));
create policy website_branches_read on public.website_branches for select to authenticated using(private.has_institute_permission(institute_id,'website.content.read') or private.has_institute_permission(institute_id,'website.content.manage'));
create policy website_branches_write on public.website_branches for all to authenticated using(private.has_institute_permission(institute_id,'website.content.manage')) with check(private.has_institute_permission(institute_id,'website.content.manage'));
grant select,insert,update,delete on public.website_courses,public.website_faculty,public.website_branches to authenticated;
