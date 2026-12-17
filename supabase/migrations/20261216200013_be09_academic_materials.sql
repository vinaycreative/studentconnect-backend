-- BE-09: Academic materials and course/batch audience targeting.
-- Binary upload/download is deliberately not introduced here: shared_files is
-- metadata-only and the repository has no approved object-storage adapter.

insert into public.institute_permissions (key, module, description)
values
  ('academic.materials.read', 'academic', 'View academic materials within authorized branch and teaching scope'),
  ('academic.materials.manage', 'academic', 'Create and manage academic materials within authorized branch and teaching scope')
on conflict (key) do nothing;

-- Keep the predefined professor role capable of managing materials while the
-- transaction RPCs constrain its writes to effective batch assignments.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
join public.institute_permissions p on p.key in ('academic.materials.read', 'academic.materials.manage')
where r.system_key = 'administrator'
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
join public.institute_permissions p on p.key = 'academic.materials.read'
where r.system_key in ('receptionist', 'accountant', 'counselor')
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
join public.institute_permissions p on p.key in ('academic.materials.read', 'academic.materials.manage')
where r.system_key = 'professor'
on conflict (role_id, permission_id) do nothing;

alter function private.initialize_institute_roles(uuid) rename to initialize_institute_roles_be09_base;
create or replace function private.initialize_institute_roles(p_institute_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result jsonb;
begin
  v_result := private.initialize_institute_roles_be09_base(p_institute_id);
  insert into public.institute_role_permissions (institute_id,role_id,permission_id)
  select p_institute_id,r.id,p.id from public.institute_roles r
  join public.institute_permissions p on
    (r.system_key in ('administrator','professor') and p.key in ('academic.materials.read','academic.materials.manage'))
    or (r.system_key in ('receptionist','accountant','counselor') and p.key='academic.materials.read')
  where r.institute_id=p_institute_id on conflict do nothing;
  return v_result;
end;
$$;
revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
revoke all on function private.initialize_institute_roles_be09_base(uuid) from public, anon, authenticated;

create table public.academic_materials (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  subject_id uuid,
  title text not null,
  description text,
  resource_type text not null,
  file_id uuid,
  external_url text,
  status text not null default 'draft',
  published_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fk_academic_materials_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_materials_subject foreign key (institute_id, subject_id) references public.academic_subjects(institute_id, id) on delete restrict,
  constraint fk_academic_materials_file foreign key (institute_id, file_id) references public.shared_files(institute_id, id) on delete restrict,
  constraint fk_academic_materials_created_by foreign key (institute_id, created_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_academic_materials_tenant_id unique (institute_id, id),
  constraint chk_academic_materials_title check (char_length(btrim(title)) between 1 and 200),
  constraint chk_academic_materials_type check (resource_type in ('document','image','external_link','video_link')),
  constraint chk_academic_materials_status check (status in ('draft','published','archived')),
  constraint chk_academic_materials_source check (num_nonnulls(file_id, external_url) = 1),
  constraint chk_academic_materials_source_type check (
    (resource_type in ('document','image') and file_id is not null and external_url is null)
    or (resource_type in ('external_link','video_link') and external_url is not null and file_id is null)
  ),
  constraint chk_academic_materials_url check (external_url is null or (external_url ~ '^https://[^[:space:]]+$' and char_length(external_url) <= 2048)),
  constraint chk_academic_materials_published check ((status = 'published') = (published_at is not null))
);

create table public.academic_material_targets (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  material_id uuid not null,
  course_id uuid,
  batch_id uuid,
  constraint fk_academic_material_targets_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_academic_material_targets_material foreign key (institute_id, material_id) references public.academic_materials(institute_id, id) on delete restrict,
  constraint fk_academic_material_targets_course foreign key (institute_id, course_id) references public.academic_courses(institute_id, id) on delete restrict,
  constraint fk_academic_material_targets_batch foreign key (institute_id, batch_id) references public.academic_batches(institute_id, id) on delete restrict,
  constraint uq_academic_material_targets_tenant_id unique (institute_id, id),
  constraint chk_academic_material_targets_kind check (num_nonnulls(course_id, batch_id) = 1)
);
create unique index uq_academic_material_targets_course on public.academic_material_targets(material_id, course_id) where course_id is not null;
create unique index uq_academic_material_targets_batch on public.academic_material_targets(material_id, batch_id) where batch_id is not null;
create index idx_academic_materials_institute_status_published on public.academic_materials(institute_id, status, published_at desc);
create index idx_academic_materials_institute_subject on public.academic_materials(institute_id, subject_id);
create index idx_academic_materials_institute_creator on public.academic_materials(institute_id, created_by);
create index idx_academic_materials_institute_file on public.academic_materials(institute_id, file_id);
create index idx_academic_material_targets_institute_material on public.academic_material_targets(institute_id, material_id);
create index idx_academic_material_targets_institute_course on public.academic_material_targets(institute_id, course_id) where course_id is not null;
create index idx_academic_material_targets_institute_batch on public.academic_material_targets(institute_id, batch_id) where batch_id is not null;
create trigger trg_academic_materials_updated_at before update on public.academic_materials for each row execute function private.set_updated_at();

create or replace function private.can_access_academic_material(p_institute_id uuid,p_material_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_member uuid; v_professor_id uuid; v_date date;
begin
  if p_institute_id not in (select private.user_institute_ids()) then return false; end if;
  v_member := private.current_institute_member_id(p_institute_id);
  if exists(select 1 from public.academic_materials m where m.institute_id=p_institute_id and m.id=p_material_id and m.status='draft' and m.created_by=v_member
    and (private.has_institute_permission(p_institute_id,'academic.materials.manage') or private.has_institute_permission(p_institute_id,'academic.materials.read'))) then return true; end if;
  if not (private.has_institute_permission(p_institute_id,'academic.materials.read') or private.has_institute_permission(p_institute_id,'academic.materials.manage')) then return false; end if;
  select (now() at time zone i.timezone)::date into v_date from public.institutes i where i.id=p_institute_id;
  select p.id into v_professor_id from public.institute_professors p where p.institute_id=p_institute_id and p.member_id=v_member and p.status='active';
  if v_professor_id is not null then
    return exists(select 1 from public.academic_materials m join public.academic_material_targets t on t.institute_id=m.institute_id and t.material_id=m.id
      join public.academic_professor_batch_assignments a on a.institute_id=t.institute_id and a.batch_id=t.batch_id and a.professor_id=v_professor_id
      where m.institute_id=p_institute_id and m.id=p_material_id and m.status='published' and t.batch_id is not null
        and a.status='active' and a.start_date<=v_date and (a.end_date is null or a.end_date>=v_date)
        and (m.subject_id is null or a.subject_id is null or a.subject_id=m.subject_id));
  end if;
  if private.actor_has_all_branch_access(p_institute_id) then
    return exists(select 1 from public.academic_materials m where m.institute_id=p_institute_id and m.id=p_material_id and (m.status='published' or private.has_institute_permission(p_institute_id,'academic.materials.manage')));
  end if;
  return exists(select 1 from public.academic_materials m join public.academic_material_targets t on t.institute_id=m.institute_id and t.material_id=m.id
    join public.academic_batches b on b.institute_id=t.institute_id and b.id=t.batch_id
    where m.institute_id=p_institute_id and m.id=p_material_id and (m.status='published' or private.has_institute_permission(p_institute_id,'academic.materials.manage'))
      and t.batch_id is not null and private.has_branch_access(p_institute_id,b.branch_id))
    or (private.actor_has_all_branch_access(p_institute_id) and exists(select 1 from public.academic_materials m join public.academic_material_targets t on t.institute_id=m.institute_id and t.material_id=m.id
      where m.institute_id=p_institute_id and m.id=p_material_id and (m.status='published' or private.has_institute_permission(p_institute_id,'academic.materials.manage')) and t.course_id is not null)
      or (exists(select 1 from public.academic_materials m join public.academic_material_targets t on t.institute_id=m.institute_id and t.material_id=m.id
      where m.institute_id=p_institute_id and m.id=p_material_id and (m.status='published' or private.has_institute_permission(p_institute_id,'academic.materials.manage')) and t.course_id is not null)
      and exists(select 1 from public.academic_materials m join public.academic_material_targets t on t.institute_id=m.institute_id and t.material_id=m.id join public.academic_course_branches cb on cb.institute_id=t.institute_id and cb.course_id=t.course_id where m.institute_id=p_institute_id and m.id=p_material_id and t.course_id is not null)
      and not exists(select 1 from public.academic_materials m join public.academic_material_targets t on t.institute_id=m.institute_id and t.material_id=m.id
        join public.academic_course_branches cb on cb.institute_id=t.institute_id and cb.course_id=t.course_id
        where m.institute_id=p_institute_id and m.id=p_material_id and t.course_id is not null and not private.has_branch_access(p_institute_id,cb.branch_id))));
end;
$$;
revoke all on function private.can_access_academic_material(uuid,uuid) from public,anon,authenticated;

alter table public.academic_materials enable row level security;
alter table public.academic_material_targets enable row level security;
create policy academic_materials_select_authorized on public.academic_materials for select to authenticated
using (private.can_access_academic_material(institute_id,id));
create policy academic_material_targets_select_authorized on public.academic_material_targets for select to authenticated
using (private.can_access_academic_material(institute_id,material_id));
grant select on public.academic_materials, public.academic_material_targets to authenticated;
grant select on public.academic_materials, public.academic_material_targets to service_role;
revoke insert, update, delete on public.academic_materials, public.academic_material_targets from authenticated;

create or replace function private.assert_academic_material_write_scope(p_institute_id uuid, p_subject_id uuid, p_targets jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_professor_id uuid; v_target jsonb; v_branch uuid; v_course uuid; v_batch uuid; v_date date;
begin
  v_member := private.current_institute_member_id(p_institute_id);
  select (now() at time zone i.timezone)::date into v_date from public.institutes i where i.id=p_institute_id;
  select p.id into v_professor_id from public.institute_professors p
  where p.institute_id = p_institute_id and p.member_id = v_member and p.status = 'active';
  for v_target in select value from jsonb_array_elements(coalesce(p_targets,'[]'::jsonb)) loop
    v_course := nullif(v_target->>'course_id','')::uuid;
    v_batch := nullif(v_target->>'batch_id','')::uuid;
    if num_nonnulls(v_course,v_batch) <> 1 then raise exception 'INVALID_MATERIAL_TARGET' using errcode='22023'; end if;
    if v_batch is not null then
      select b.branch_id,b.course_id into v_branch,v_course from public.academic_batches b
      where b.institute_id=p_institute_id and b.id=v_batch and b.status='active';
      if not found then raise exception 'BATCH_NOT_FOUND' using errcode='P0002'; end if;
      if not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
      if v_professor_id is not null and not exists (
        select 1 from public.academic_professor_batch_assignments a
        where a.institute_id=p_institute_id and a.professor_id=v_professor_id and a.batch_id=v_batch
          and a.status='active' and a.start_date <= v_date and (a.end_date is null or a.end_date >= v_date)
          and (a.subject_id is null or a.subject_id=p_subject_id)
      ) then raise exception 'PROFESSOR_ASSIGNMENT_REQUIRED' using errcode='42501'; end if;
    else
      if v_professor_id is not null then raise exception 'PROFESSOR_COURSE_TARGET_NOT_ALLOWED' using errcode='42501'; end if;
      if not exists(select 1 from public.academic_course_branches cb where cb.institute_id=p_institute_id and cb.course_id=v_course) then
        if not private.actor_has_all_branch_access(p_institute_id) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
      else
        for v_branch in select cb.branch_id from public.academic_course_branches cb where cb.institute_id=p_institute_id and cb.course_id=v_course loop
          if not private.has_branch_access(p_institute_id,v_branch) then raise exception 'BRANCH_ACCESS_DENIED' using errcode='42501'; end if;
        end loop;
      end if;
    end if;
    if p_subject_id is not null and not exists (
      select 1 from public.academic_course_subjects cs
      where cs.institute_id=p_institute_id and cs.course_id=v_course and cs.subject_id=p_subject_id
    ) then raise exception 'SUBJECT_TARGET_MISMATCH' using errcode='23514'; end if;
  end loop;
end;
$$;
revoke all on function private.assert_academic_material_write_scope(uuid,uuid,jsonb) from public,anon,authenticated;

create or replace function public.manage_academic_material(p_institute_id uuid, p_action text, p_material_id uuid default null, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_row public.academic_materials%rowtype; v_member uuid; v_targets jsonb; v_subject uuid; v_file uuid; v_type text; v_url text; v_item jsonb;
begin
  if p_institute_id not in (select private.user_institute_ids()) or not private.has_institute_permission(p_institute_id,'academic.materials.manage') then
    raise exception 'PERMISSION_DENIED' using errcode='42501';
  end if;
  perform private.assert_institute_subscription_active(p_institute_id);
  perform private.assert_institute_feature_enabled(p_institute_id,'academic.enabled');
  v_member := private.current_institute_member_id(p_institute_id);
  if p_action not in ('create','update','targets','publish','unpublish','archive') then raise exception 'INVALID_ACTION' using errcode='22023'; end if;
  if p_action = 'create' then
    if exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('title','description','resource_type','subject_id','file_id','external_url')) then raise exception 'INVALID_FIELDS' using errcode='22023'; end if;
    v_subject := nullif(p_payload->>'subject_id','')::uuid; v_file := nullif(p_payload->>'file_id','')::uuid;
    v_type := p_payload->>'resource_type'; v_url := nullif(p_payload->>'external_url','');
    if nullif(btrim(p_payload->>'title'),'') is null or v_type not in ('document','image','external_link','video_link') or num_nonnulls(v_file,v_url) <> 1 then raise exception 'INVALID_MATERIAL' using errcode='23514'; end if;
    if (v_type in ('document','image')) <> (v_file is not null) then raise exception 'INVALID_MATERIAL_SOURCE' using errcode='23514'; end if;
    if v_file is not null and not exists(select 1 from public.shared_files f where f.institute_id=p_institute_id and f.id=v_file and f.visibility='private' and f.status='available') then raise exception 'FILE_NOT_AVAILABLE' using errcode='23514'; end if;
    if v_url is not null and (v_url !~ '^https://[^[:space:]]+$' or length(v_url)>2048) then raise exception 'INVALID_EXTERNAL_URL' using errcode='22023'; end if;
    insert into public.academic_materials(institute_id,subject_id,title,description,resource_type,file_id,external_url,created_by)
    values(p_institute_id,v_subject,btrim(p_payload->>'title'),nullif(btrim(p_payload->>'description'),''),v_type,v_file,v_url,v_member) returning * into v_row;
  elsif p_action = 'update' then
    select * into v_row from public.academic_materials where institute_id=p_institute_id and id=p_material_id for update;
    if not found then raise exception 'MATERIAL_NOT_FOUND' using errcode='P0002'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('course_id',course_id,'batch_id',batch_id)),'[]'::jsonb) into v_targets from public.academic_material_targets where institute_id=p_institute_id and material_id=p_material_id;
    perform private.assert_academic_material_write_scope(p_institute_id,v_row.subject_id,v_targets);
    if v_row.status <> 'draft' then raise exception 'MATERIAL_MUST_BE_DRAFT' using errcode='23514'; end if;
    if exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('title','description','resource_type','subject_id','file_id','external_url')) or p_payload='{}'::jsonb then raise exception 'INVALID_FIELDS' using errcode='22023'; end if;
    v_subject := case when p_payload ? 'subject_id' then nullif(p_payload->>'subject_id','')::uuid else v_row.subject_id end;
    v_file := case when p_payload ? 'file_id' then nullif(p_payload->>'file_id','')::uuid else v_row.file_id end;
    v_url := case when p_payload ? 'external_url' then nullif(p_payload->>'external_url','') else v_row.external_url end;
    v_type := coalesce(p_payload->>'resource_type',v_row.resource_type);
    if nullif(btrim(coalesce(p_payload->>'title',v_row.title)),'') is null or v_type not in ('document','image','external_link','video_link') or num_nonnulls(v_file,v_url)<>1 then raise exception 'INVALID_MATERIAL' using errcode='23514'; end if;
    if (v_type in ('document','image')) <> (v_file is not null) then raise exception 'INVALID_MATERIAL_SOURCE' using errcode='23514'; end if;
    if v_file is not null and not exists(select 1 from public.shared_files f where f.institute_id=p_institute_id and f.id=v_file and f.visibility='private' and f.status='available') then raise exception 'FILE_NOT_AVAILABLE' using errcode='23514'; end if;
    if v_url is not null and (v_url !~ '^https://[^[:space:]]+$' or length(v_url)>2048) then raise exception 'INVALID_EXTERNAL_URL' using errcode='22023'; end if;
    update public.academic_materials set subject_id=v_subject,title=coalesce(nullif(btrim(p_payload->>'title'),''),title),
      description=case when p_payload ? 'description' then nullif(btrim(p_payload->>'description'),'') else description end,
      resource_type=v_type,file_id=v_file,external_url=v_url where institute_id=p_institute_id and id=p_material_id returning * into v_row;
  elsif p_action = 'targets' then
    select * into v_row from public.academic_materials where institute_id=p_institute_id and id=p_material_id for update;
    if not found then raise exception 'MATERIAL_NOT_FOUND' using errcode='P0002'; end if;
    if v_row.status <> 'draft' then raise exception 'MATERIAL_MUST_BE_DRAFT' using errcode='23514'; end if;
    if jsonb_typeof(p_payload->'targets') <> 'array' or exists(select 1 from jsonb_object_keys(p_payload) k where k <> 'targets') then raise exception 'INVALID_TARGETS' using errcode='22023'; end if;
    v_targets := p_payload->'targets';
    perform private.assert_academic_material_write_scope(p_institute_id,v_row.subject_id,v_targets);
    delete from public.academic_material_targets where institute_id=p_institute_id and material_id=p_material_id;
    for v_item in select value from jsonb_array_elements(v_targets) loop
      insert into public.academic_material_targets(institute_id,material_id,course_id,batch_id)
      values(p_institute_id,p_material_id,nullif(v_item->>'course_id','')::uuid,nullif(v_item->>'batch_id','')::uuid);
    end loop;
  elsif p_action = 'publish' then
    select * into v_row from public.academic_materials where institute_id=p_institute_id and id=p_material_id for update;
    if not found then raise exception 'MATERIAL_NOT_FOUND' using errcode='P0002'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('course_id',course_id,'batch_id',batch_id)),'[]'::jsonb) into v_targets from public.academic_material_targets where institute_id=p_institute_id and material_id=p_material_id;
    perform private.assert_academic_material_write_scope(p_institute_id,v_row.subject_id,v_targets);
    if v_row.status <> 'draft' or not exists(select 1 from public.academic_material_targets where institute_id=p_institute_id and material_id=p_material_id) then raise exception 'MATERIAL_NOT_PUBLISHABLE' using errcode='23514'; end if;
    if v_row.file_id is not null and not exists(select 1 from public.shared_files f where f.institute_id=p_institute_id and f.id=v_row.file_id and f.visibility='private' and f.status='available') then raise exception 'FILE_NOT_AVAILABLE' using errcode='23514'; end if;
    update public.academic_materials set status='published',published_at=now() where institute_id=p_institute_id and id=p_material_id returning * into v_row;
  else
    select * into v_row from public.academic_materials where institute_id=p_institute_id and id=p_material_id for update;
    if not found then raise exception 'MATERIAL_NOT_FOUND' using errcode='P0002'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('course_id',course_id,'batch_id',batch_id)),'[]'::jsonb) into v_targets from public.academic_material_targets where institute_id=p_institute_id and material_id=p_material_id;
    perform private.assert_academic_material_write_scope(p_institute_id,v_row.subject_id,v_targets);
    if p_action='unpublish' then
      if v_row.status <> 'published' then raise exception 'MATERIAL_NOT_PUBLISHED' using errcode='23514'; end if;
      update public.academic_materials set status='draft',published_at=null where institute_id=p_institute_id and id=p_material_id returning * into v_row;
    else
      if v_row.status='archived' then raise exception 'MATERIAL_ALREADY_ARCHIVED' using errcode='23514'; end if;
      update public.academic_materials set status='archived',published_at=null where institute_id=p_institute_id and id=p_material_id returning * into v_row;
    end if;
  end if;
  return jsonb_build_object('material',to_jsonb(v_row),'targets',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.academic_material_targets t where t.institute_id=p_institute_id and t.material_id=v_row.id),'[]'::jsonb));
end;
$$;
revoke all on function public.manage_academic_material(uuid,text,uuid,jsonb) from public,anon;
grant execute on function public.manage_academic_material(uuid,text,uuid,jsonb) to authenticated;

create or replace function public.list_student_academic_materials(p_institute_id uuid,p_student_id uuid,p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_result jsonb; v_total bigint; v_date date;
begin
  if p_institute_id not in (select private.user_institute_ids()) or not private.has_institute_permission(p_institute_id,'academic.materials.read') and not private.has_institute_permission(p_institute_id,'academic.materials.manage') then raise exception 'PERMISSION_DENIED' using errcode='42501'; end if;
  if p_limit < 1 or p_limit > 100 or p_offset < 0 then raise exception 'INVALID_PAGINATION' using errcode='22023'; end if;
  if not exists(select 1 from public.students s where s.institute_id=p_institute_id and s.id=p_student_id and s.status='active') then raise exception 'STUDENT_NOT_FOUND' using errcode='P0002'; end if;
  select (now() at time zone i.timezone)::date into v_date from public.institutes i where i.id=p_institute_id;
  with eligible as (
    select m.id,m.published_at,jsonb_build_object('material',jsonb_build_object('id',m.id,'institute_id',m.institute_id,'subject_id',m.subject_id,'title',m.title,'description',m.description,'resource_type',m.resource_type,'file_id',m.file_id,'external_url',m.external_url,'status',m.status,'published_at',m.published_at,'created_at',m.created_at,'updated_at',m.updated_at),
      'targets',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.academic_material_targets t where t.institute_id=m.institute_id and t.material_id=m.id),'[]'::jsonb)) item
    from public.academic_materials m where m.institute_id=p_institute_id and m.status='published'
      and (
        exists(select 1 from public.student_enrollments e join public.academic_material_targets t on t.institute_id=e.institute_id and t.course_id=e.course_id
          where e.institute_id=p_institute_id and e.student_id=p_student_id and e.status='active' and coalesce(e.start_date,e.admission_date)<=v_date
            and t.material_id=m.id and private.can_access_student_enrollment(e.institute_id,e.branch_id))
        or exists(select 1 from public.student_enrollments e join public.student_batch_assignments a on a.institute_id=e.institute_id and a.enrollment_id=e.id
          join public.academic_material_targets t on t.institute_id=a.institute_id and t.batch_id=a.batch_id
          where e.institute_id=p_institute_id and e.student_id=p_student_id and e.status='active' and coalesce(e.start_date,e.admission_date)<=v_date
            and t.material_id=m.id and a.start_date<=v_date and (a.end_date is null or a.end_date>=v_date)
            and private.can_access_student_enrollment(e.institute_id,e.branch_id))
      ) group by m.id
  ) select count(*) into v_total from eligible;
  with eligible as (
    select m.id,m.published_at,jsonb_build_object('material',jsonb_build_object('id',m.id,'institute_id',m.institute_id,'subject_id',m.subject_id,'title',m.title,'description',m.description,'resource_type',m.resource_type,'file_id',m.file_id,'external_url',m.external_url,'status',m.status,'published_at',m.published_at,'created_at',m.created_at,'updated_at',m.updated_at),
      'targets',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.academic_material_targets t where t.institute_id=m.institute_id and t.material_id=m.id),'[]'::jsonb)) item
    from public.academic_materials m where m.institute_id=p_institute_id and m.status='published'
      and (exists(select 1 from public.student_enrollments e join public.academic_material_targets t on t.institute_id=e.institute_id and t.course_id=e.course_id where e.institute_id=p_institute_id and e.student_id=p_student_id and e.status='active' and coalesce(e.start_date,e.admission_date)<=v_date and t.material_id=m.id and private.can_access_student_enrollment(e.institute_id,e.branch_id))
        or exists(select 1 from public.student_enrollments e join public.student_batch_assignments a on a.institute_id=e.institute_id and a.enrollment_id=e.id join public.academic_material_targets t on t.institute_id=a.institute_id and t.batch_id=a.batch_id where e.institute_id=p_institute_id and e.student_id=p_student_id and e.status='active' and coalesce(e.start_date,e.admission_date)<=v_date and t.material_id=m.id and a.start_date<=v_date and (a.end_date is null or a.end_date>=v_date) and private.can_access_student_enrollment(e.institute_id,e.branch_id)))
    group by m.id
  ) select coalesce(jsonb_agg(x.item order by x.published_at desc,x.id), '[]'::jsonb) into v_result from (select * from eligible order by published_at desc,id limit p_limit offset p_offset) x;
  return jsonb_build_object('materials',coalesce(v_result,'[]'::jsonb),'total',v_total);
end;
$$;
revoke all on function public.list_student_academic_materials(uuid,uuid,integer,integer) from public,anon;
grant execute on function public.list_student_academic_materials(uuid,uuid,integer,integer) to authenticated;
