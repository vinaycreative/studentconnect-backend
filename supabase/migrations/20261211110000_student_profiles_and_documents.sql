-- Milestone 02 / BE-02: Student profiles, private documents and shared file metadata.

insert into public.institute_permissions (key, module, description)
values
  ('student.profiles.read', 'student', 'View student profiles in authorized scope'),
  ('student.profiles.manage', 'student', 'Create and manage student profiles and lifecycle'),
  ('student.documents.read', 'student', 'View private student documents in authorized scope'),
  ('student.documents.manage', 'student', 'Upload and verify private student documents')
on conflict (key) do nothing;

create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_admin uuid; v_roles jsonb;
begin
  with inserted as (
    insert into public.institute_roles (institute_id, name, description, system_key, status)
    values
      (p_institute_id, 'Administrator', 'Full administrative access across the institute', 'administrator', 'active'),
      (p_institute_id, 'Receptionist', 'Front-desk enquiries, admissions, and visitor coordination', 'receptionist', 'active'),
      (p_institute_id, 'Accountant', 'Fee collection, receipts, and financial reporting', 'accountant', 'active'),
      (p_institute_id, 'Counselor', 'Lead management, student counseling, and follow-ups', 'counselor', 'active'),
      (p_institute_id, 'Professor', 'Academic instruction, attendance, and assessments', 'professor', 'active')
    returning *
  )
  select (select id from inserted where system_key = 'administrator'), coalesce(jsonb_agg(to_jsonb(inserted) order by name), '[]'::jsonb)
    into v_admin, v_roles from inserted;
  if v_admin is not null then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select p_institute_id, v_admin, id from public.institute_permissions on conflict do nothing;
  end if;
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id from public.institute_roles r cross join public.institute_permissions p
   where r.institute_id = p_institute_id and r.system_key in ('receptionist','counselor')
     and p.key in ('institute.read','branches.read','student.enquiries.read','student.enquiries.manage','student.profiles.read','student.profiles.manage','student.documents.read','student.documents.manage')
  on conflict do nothing;
  insert into public.institute_role_permissions (institute_id, role_id, permission_id)
  select p_institute_id, r.id, p.id from public.institute_roles r cross join public.institute_permissions p
   where r.institute_id = p_institute_id and r.system_key in ('accountant','professor')
     and p.key in ('institute.read','branches.read','student.enquiries.read','student.profiles.read','student.documents.read')
  on conflict do nothing;
  return v_roles;
end; $$;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id from public.institute_roles r cross join public.institute_permissions p
where r.system_key = 'administrator' and p.key in ('student.profiles.read','student.profiles.manage','student.documents.read','student.documents.manage') on conflict do nothing;
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id from public.institute_roles r cross join public.institute_permissions p
where r.system_key in ('receptionist','counselor') and p.key in ('student.profiles.read','student.profiles.manage','student.documents.read','student.documents.manage') on conflict do nothing;
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id from public.institute_roles r cross join public.institute_permissions p
where r.system_key in ('accountant','professor') and p.key in ('student.profiles.read','student.documents.read') on conflict do nothing;

create table public.shared_files (
  id uuid primary key default gen_random_uuid(), institute_id uuid references public.institutes(id) on delete restrict,
  storage_provider text not null, storage_key text not null, original_filename text not null, mime_type text not null,
  size_bytes bigint not null default 0, checksum text, visibility text not null default 'private', status text not null default 'pending',
  uploaded_by_member_id uuid, uploaded_by_student_id uuid, uploaded_by_platform_auth_id uuid, created_at timestamptz not null default now(), deleted_at timestamptz,
  constraint uq_shared_files_storage unique (storage_provider, storage_key), constraint uq_shared_files_tenant_id unique (institute_id, id),
  constraint chk_shared_files_size check (size_bytes >= 0), constraint chk_shared_files_visibility check (visibility in ('private','public')),
  constraint chk_shared_files_status check (status in ('pending','available','failed','deleted')),
  constraint chk_shared_files_actor check (num_nonnulls(uploaded_by_member_id, uploaded_by_student_id, uploaded_by_platform_auth_id) <= 1),
  constraint fk_shared_files_member foreign key (institute_id, uploaded_by_member_id) references public.institute_members(institute_id, id) on delete restrict
);
create index idx_shared_files_institute_status on public.shared_files(institute_id, status);

create table public.students (
  id uuid primary key default gen_random_uuid(), institute_id uuid not null, auth_id uuid, student_code text not null,
  first_name text not null, last_name text, date_of_birth date, gender text, email text, phone text, photo_url text,
  blood_group text, address text, city text, state text, postal_code text, guardian_details jsonb not null default '[]'::jsonb,
  education_details jsonb not null default '{}'::jsonb, notification_preferences jsonb not null default '{}'::jsonb, notes text,
  status text not null default 'active', created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint fk_students_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_students_created_by foreign key (institute_id, created_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_students_tenant_id unique (institute_id, id), constraint uq_students_code unique (institute_id, student_code),
  constraint uq_students_auth unique (institute_id, auth_id), constraint chk_students_status check (status in ('active','inactive','archived')),
  constraint chk_students_dob check (date_of_birth is null or date_of_birth <= current_date),
  constraint chk_students_gender check (gender is null or gender in ('male','female','other','unspecified')),
  constraint chk_students_guardians check (jsonb_typeof(guardian_details) = 'array'),
  constraint chk_students_education check (jsonb_typeof(education_details) = 'object'),
  constraint chk_students_notifications check (jsonb_typeof(notification_preferences) = 'object')
);
alter table public.student_enquiries add constraint fk_student_enquiries_student foreign key (institute_id, student_id) references public.students(institute_id, id) on delete restrict;
alter table public.shared_files add constraint fk_shared_files_student foreign key (institute_id, uploaded_by_student_id) references public.students(institute_id, id) on delete restrict;
alter table public.shared_files add constraint fk_shared_files_platform_auth foreign key (uploaded_by_platform_auth_id) references public.platform_auth(id) on delete restrict;
create index idx_students_auth on public.students(auth_id); create index idx_students_status on public.students(institute_id,status);
create index idx_students_phone on public.students(institute_id,phone); create index idx_students_email on public.students(institute_id,email); create index idx_students_created on public.students(institute_id,created_at desc);

create table public.student_documents (
  id uuid primary key default gen_random_uuid(), institute_id uuid not null, student_id uuid not null, file_id uuid not null,
  document_type text not null, name text not null, description text, verification_status text not null default 'pending',
  verified_by uuid, verified_at timestamptz, uploaded_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint fk_student_documents_student foreign key (institute_id, student_id) references public.students(institute_id,id) on delete restrict,
  constraint fk_student_documents_file foreign key (institute_id, file_id) references public.shared_files(institute_id,id) on delete restrict,
  constraint fk_student_documents_verified_by foreign key (institute_id, verified_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint fk_student_documents_uploaded_by foreign key (institute_id, uploaded_by) references public.institute_members(institute_id,id) on delete restrict,
  constraint uq_student_documents_tenant_id unique (institute_id,id), constraint chk_student_documents_status check (verification_status in ('pending','verified','rejected')),
  constraint chk_student_documents_verification check ((verification_status = 'pending' and verified_by is null and verified_at is null) or (verification_status <> 'pending' and verified_by is not null and verified_at is not null))
);
create index idx_student_documents_student on public.student_documents(institute_id,student_id); create index idx_student_documents_type on public.student_documents(institute_id,student_id,document_type); create index idx_student_documents_status on public.student_documents(institute_id,verification_status);

create trigger trg_students_updated_at before update on public.students for each row execute function private.set_updated_at();
create trigger trg_student_documents_updated_at before update on public.student_documents for each row execute function private.set_updated_at();

create or replace function private.can_access_student_profile(p_institute_id uuid) returns boolean language sql stable security definer set search_path = '' as $$ select private.has_institute_permission(p_institute_id,'student.profiles.read') or private.has_institute_permission(p_institute_id,'student.profiles.manage'); $$;
create or replace function private.can_manage_student_profile(p_institute_id uuid) returns boolean language sql stable security definer set search_path = '' as $$ select private.has_institute_permission(p_institute_id,'student.profiles.manage'); $$;
create or replace function private.can_access_student_document(p_institute_id uuid) returns boolean language sql stable security definer set search_path = '' as $$ select private.has_institute_permission(p_institute_id,'student.documents.read') or private.has_institute_permission(p_institute_id,'student.documents.manage'); $$;
create or replace function private.can_manage_student_document(p_institute_id uuid) returns boolean language sql stable security definer set search_path = '' as $$ select private.has_institute_permission(p_institute_id,'student.documents.manage'); $$;

alter table public.shared_files enable row level security; alter table public.students enable row level security; alter table public.student_documents enable row level security;
create policy shared_files_student_select on public.shared_files for select to authenticated using (institute_id is not null and private.can_access_student_document(institute_id));
create policy students_select on public.students for select to authenticated using (private.can_access_student_profile(institute_id));
create policy students_insert on public.students for insert to authenticated with check (private.can_manage_student_profile(institute_id) and (created_by is null or created_by = private.current_institute_member_id(institute_id)));
create policy students_update on public.students for update to authenticated using (private.can_manage_student_profile(institute_id)) with check (private.can_manage_student_profile(institute_id));
create policy student_documents_select on public.student_documents for select to authenticated using (private.can_access_student_document(institute_id));
create policy student_documents_insert on public.student_documents for insert to authenticated with check (private.can_manage_student_document(institute_id) and uploaded_by = private.current_institute_member_id(institute_id));
create policy student_documents_update on public.student_documents for update to authenticated using (private.can_manage_student_document(institute_id)) with check (private.can_manage_student_document(institute_id));
grant select on public.students, public.student_documents, public.shared_files to authenticated;
revoke insert, update, delete on public.students, public.student_documents, public.shared_files from authenticated;

create or replace function public.create_student_profile(p_institute_id uuid, p_first_name text, p_last_name text default null, p_date_of_birth date default null, p_gender text default null, p_email text default null, p_phone text default null, p_photo_url text default null, p_blood_group text default null, p_address text default null, p_city text default null, p_state text default null, p_postal_code text default null, p_guardian_details jsonb default '[]'::jsonb, p_education_details jsonb default '{}'::jsonb, p_notification_preferences jsonb default '{}'::jsonb, p_notes text default null)
returns public.students language plpgsql security definer set search_path = '' as $$
declare v_row public.students; v_dup boolean;
begin
  if not private.can_manage_student_profile(p_institute_id) then raise exception 'STUDENT_ACCESS_DENIED'; end if;
  if jsonb_typeof(coalesce(p_guardian_details,'[]'::jsonb)) <> 'array' then raise exception 'INVALID_GUARDIANS'; end if;
  if (select count(*) from jsonb_array_elements(coalesce(p_guardian_details,'[]'::jsonb)) g where coalesce((g->>'is_primary')::boolean,false)) > 1 then raise exception 'MULTIPLE_PRIMARY_GUARDIANS'; end if;
  select exists(select 1 from public.students s where s.institute_id=p_institute_id and s.status <> 'archived' and lower(s.first_name)=lower(btrim(p_first_name)) and (p_last_name is null or lower(coalesce(s.last_name,''))=lower(btrim(p_last_name))) and (p_date_of_birth is not null and s.date_of_birth=p_date_of_birth) and ((p_phone is not null and s.phone=btrim(p_phone)) or (p_email is not null and lower(s.email)=lower(btrim(p_email))))) into v_dup;
  if v_dup then raise exception 'STUDENT_DUPLICATE_SUSPECTED'; end if;
  insert into public.students(institute_id,student_code,first_name,last_name,date_of_birth,gender,email,phone,photo_url,blood_group,address,city,state,postal_code,guardian_details,education_details,notification_preferences,notes,created_by)
  values(p_institute_id,'STU-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),btrim(p_first_name),nullif(btrim(p_last_name),''),p_date_of_birth,nullif(btrim(p_gender),''),nullif(lower(btrim(p_email)),''),nullif(btrim(p_phone),''),nullif(btrim(p_photo_url),''),nullif(btrim(p_blood_group),''),nullif(btrim(p_address),''),nullif(btrim(p_city),''),nullif(btrim(p_state),''),nullif(btrim(p_postal_code),''),coalesce(p_guardian_details,'[]'::jsonb),coalesce(p_education_details,'{}'::jsonb),coalesce(p_notification_preferences,'{}'::jsonb),nullif(btrim(p_notes),''),private.current_institute_member_id(p_institute_id)) returning * into v_row;
  return v_row;
end; $$;

create or replace function public.update_student_profile(p_institute_id uuid,p_student_id uuid,p_first_name text default null,p_last_name text default null,p_date_of_birth date default null,p_gender text default null,p_email text default null,p_phone text default null,p_photo_url text default null,p_blood_group text default null,p_address text default null,p_city text default null,p_state text default null,p_postal_code text default null,p_guardian_details jsonb default null,p_education_details jsonb default null,p_notification_preferences jsonb default null,p_notes text default null,p_status text default null)
returns public.students language plpgsql security definer set search_path = '' as $$ declare v_row public.students; begin
 if not private.can_manage_student_profile(p_institute_id) then raise exception 'STUDENT_ACCESS_DENIED'; end if;
 if p_guardian_details is not null and (jsonb_typeof(p_guardian_details)<>'array' or (select count(*) from jsonb_array_elements(p_guardian_details) g where coalesce((g->>'is_primary')::boolean,false))>1) then raise exception 'INVALID_GUARDIANS'; end if;
 update public.students set first_name=coalesce(nullif(btrim(p_first_name),''),first_name),last_name=case when p_last_name is null then last_name else nullif(btrim(p_last_name),'') end,date_of_birth=coalesce(p_date_of_birth,date_of_birth),gender=coalesce(nullif(btrim(p_gender),''),gender),email=case when p_email is null then email else nullif(lower(btrim(p_email)),'') end,phone=case when p_phone is null then phone else nullif(btrim(p_phone),'') end,photo_url=case when p_photo_url is null then photo_url else nullif(btrim(p_photo_url),'') end,blood_group=case when p_blood_group is null then blood_group else nullif(btrim(p_blood_group),'') end,address=case when p_address is null then address else nullif(btrim(p_address),'') end,city=case when p_city is null then city else nullif(btrim(p_city),'') end,state=case when p_state is null then state else nullif(btrim(p_state),'') end,postal_code=case when p_postal_code is null then postal_code else nullif(btrim(p_postal_code),'') end,guardian_details=coalesce(p_guardian_details,guardian_details),education_details=coalesce(p_education_details,education_details),notification_preferences=coalesce(p_notification_preferences,notification_preferences),notes=case when p_notes is null then notes else nullif(btrim(p_notes),'') end,status=coalesce(p_status,status) where institute_id=p_institute_id and id=p_student_id returning * into v_row;
 if not found then raise exception 'STUDENT_NOT_FOUND'; end if; return v_row;
end; $$;
revoke all on function public.create_student_profile(uuid,text,text,date,text,text,text,text,text,text,text,text,text,jsonb,jsonb,jsonb,text) from public,anon; revoke all on function public.update_student_profile(uuid,uuid,text,text,date,text,text,text,text,text,text,text,text,text,jsonb,jsonb,jsonb,text,text) from public,anon;
grant execute on function public.create_student_profile(uuid,text,text,date,text,text,text,text,text,text,text,text,text,jsonb,jsonb,jsonb,text) to authenticated; grant execute on function public.update_student_profile(uuid,uuid,text,text,date,text,text,text,text,text,text,text,text,text,jsonb,jsonb,jsonb,text,text) to authenticated;

create or replace function public.create_student_document(p_institute_id uuid,p_student_id uuid,p_storage_provider text,p_storage_key text,p_original_filename text,p_mime_type text,p_size_bytes bigint,p_checksum text,p_document_type text,p_name text,p_description text default null)
returns public.student_documents language plpgsql security definer set search_path = '' as $$ declare v_file uuid; v_row public.student_documents; v_member uuid; begin
 if not private.can_manage_student_document(p_institute_id) then raise exception 'STUDENT_ACCESS_DENIED'; end if;
 v_member := private.current_institute_member_id(p_institute_id);
 if not exists(select 1 from public.students where institute_id=p_institute_id and id=p_student_id) then raise exception 'STUDENT_NOT_FOUND'; end if;
 insert into public.shared_files(institute_id,storage_provider,storage_key,original_filename,mime_type,size_bytes,checksum,visibility,status,uploaded_by_member_id) values(p_institute_id,p_storage_provider,p_storage_key,p_original_filename,p_mime_type,p_size_bytes,p_checksum,'private','available',v_member) returning id into v_file;
 insert into public.student_documents(institute_id,student_id,file_id,document_type,name,description,uploaded_by) values(p_institute_id,p_student_id,v_file,p_document_type,btrim(p_name),nullif(btrim(p_description),''),v_member) returning * into v_row; return v_row;
end; $$;
create or replace function public.verify_student_document(p_institute_id uuid,p_student_id uuid,p_document_id uuid,p_verification_status text)
returns public.student_documents language plpgsql security definer set search_path = '' as $$ declare v_row public.student_documents; begin
 if not private.can_manage_student_document(p_institute_id) then raise exception 'STUDENT_ACCESS_DENIED'; end if;
 update public.student_documents set verification_status=p_verification_status,verified_by=private.current_institute_member_id(p_institute_id),verified_at=now() where institute_id=p_institute_id and student_id=p_student_id and id=p_document_id returning * into v_row;
 if not found then raise exception 'DOCUMENT_NOT_FOUND'; end if; return v_row;
end; $$;
revoke all on function public.create_student_document(uuid,uuid,text,text,text,text,bigint,text,text,text,text) from public,anon; revoke all on function public.verify_student_document(uuid,uuid,uuid,text) from public,anon;
grant execute on function public.create_student_document(uuid,uuid,text,text,text,text,bigint,text,text,text,text) to authenticated; grant execute on function public.verify_student_document(uuid,uuid,uuid,text) to authenticated;
