-- Preserve RLS and filtered totals even when the requested page is empty.
-- A null id row carries metadata only and is discarded by repositories.
create or replace function public.list_filtered_institute_member_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_id uuid default null,
  p_role_id uuid default null,
  p_branch_access_type text default null,
  p_has_auth boolean default null,
  p_invitation_status text default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with latest_inv as (
    select distinct on (inv.member_id)
      inv.member_id,
      case
        when inv.status = 'pending' and inv.expires_at <= now() then 'expired'
        else inv.status
      end as effective_status
    from public.institute_member_invitations inv
    where inv.institute_id = p_institute_id
    order by inv.member_id, inv.created_at desc
  ),
  filtered as (
    select
      m.id,
      m.created_at,
      m.first_name
    from public.institute_members m
    left join latest_inv li on li.member_id = m.id
    where m.institute_id = p_institute_id
      and (
        (p_status is not null and m.status = p_status)
        or (p_status is null and (p_include_archived or m.status <> 'archived'))
      )
      and (p_branch_access_type is null or m.branch_access_type = p_branch_access_type)
      and (
        p_has_auth is null
        or (p_has_auth = true and m.auth_id is not null)
        or (p_has_auth = false and m.auth_id is null)
      )
      and (
        p_branch_id is null
        or m.branch_access_type = 'all'
        or exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and imb.branch_id = p_branch_id
        )
      )
      and (
        p_role_id is null
        or exists (
          select 1
          from public.institute_member_roles mr
          where mr.institute_id = p_institute_id
            and mr.member_id = m.id
            and mr.role_id = p_role_id
        )
      )
      and (
        p_invitation_status is null
        or (p_invitation_status = 'none' and li.member_id is null)
        or (p_invitation_status <> 'none' and li.effective_status = p_invitation_status)
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or m.first_name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.last_name, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.email, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.phone, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
, totals as (select count(*) as total_count from filtered),
  page as (select f.* from filtered f order by f.created_at desc, f.first_name asc, f.id asc limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, coalesce(p_offset, 0)))
  select f.id, totals.total_count
  from totals left join page f on true
  order by f.created_at desc, f.first_name asc, f.id asc;
$$;

create or replace function public.list_filtered_institute_employee_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_id uuid default null,
  p_employment_type text default null,
  p_member_id uuid default null,
  p_is_professor boolean default null,
  p_joining_date_from date default null,
  p_joining_date_to date default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    select
      e.id,
      e.created_at,
      e.employee_code
    from public.institute_employees e
    inner join public.institute_members m
      on m.institute_id = e.institute_id
     and m.id = e.member_id
    where e.institute_id = p_institute_id
      and (
        (p_status is not null and e.status = p_status)
        or (p_status is null and (p_include_archived or e.status <> 'archived'))
      )
      and (p_employment_type is null or e.employment_type = p_employment_type)
      and (p_member_id is null or e.member_id = p_member_id)
      and (p_joining_date_from is null or e.joining_date >= p_joining_date_from)
      and (p_joining_date_to is null or e.joining_date <= p_joining_date_to)
      and (
        p_branch_id is null
        or m.branch_access_type = 'all'
        or exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and imb.branch_id = p_branch_id
        )
      )
      and (
        p_is_professor is null
        or (
          p_is_professor = true and exists (
            select 1
            from public.institute_professors p
            where p.institute_id = p_institute_id
              and p.member_id = e.member_id
          )
        )
        or (
          p_is_professor = false and not exists (
            select 1
            from public.institute_professors p
            where p.institute_id = p_institute_id
              and p.member_id = e.member_id
          )
        )
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or e.employee_code ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or e.designation ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or m.first_name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.last_name, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.email, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.phone, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
, totals as (select count(*) as total_count from filtered),
  page as (select f.* from filtered f order by f.created_at desc, f.employee_code asc, f.id asc limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, coalesce(p_offset, 0)))
  select f.id, totals.total_count
  from totals left join page f on true
  order by f.created_at desc, f.employee_code asc, f.id asc;
$$;

create or replace function public.list_filtered_institute_professor_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_id uuid default null,
  p_member_id uuid default null,
  p_is_employee boolean default null,
  p_min_experience_months integer default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    select
      p.id,
      p.created_at,
      p.professor_code
    from public.institute_professors p
    inner join public.institute_members m
      on m.institute_id = p.institute_id
     and m.id = p.member_id
    where p.institute_id = p_institute_id
      and (
        (p_status is not null and p.status = p_status)
        or (p_status is null and (p_include_archived or p.status <> 'archived'))
      )
      and (p_member_id is null or p.member_id = p_member_id)
      and (p_min_experience_months is null or coalesce(p.teaching_experience_months, 0) >= p_min_experience_months)
      and (
        p_branch_id is null
        or m.branch_access_type = 'all'
        or exists (
          select 1
          from public.institute_member_branches imb
          where imb.institute_id = p_institute_id
            and imb.member_id = m.id
            and imb.branch_id = p_branch_id
        )
      )
      and (
        p_is_employee is null
        or (
          p_is_employee = true and exists (
            select 1
            from public.institute_employees e
            where e.institute_id = p_institute_id
              and e.member_id = p.member_id
          )
        )
        or (
          p_is_employee = false and not exists (
            select 1
            from public.institute_employees e
            where e.institute_id = p_institute_id
              and e.member_id = p.member_id
          )
        )
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or p.professor_code ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(p.qualifications, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(p.bio, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or m.first_name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.last_name, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.email, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(m.phone, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
, totals as (select count(*) as total_count from filtered),
  page as (select f.* from filtered f order by f.created_at desc, f.professor_code asc, f.id asc limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, coalesce(p_offset, 0)))
  select f.id, totals.total_count
  from totals left join page f on true
  order by f.created_at desc, f.professor_code asc, f.id asc;
$$;

create or replace function public.list_filtered_academic_course_ids(
  p_institute_id uuid,
  p_status text default null,
  p_include_archived boolean default false,
  p_branch_availability_type text default null,
  p_branch_id uuid default null,
  p_subject_id uuid default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (id uuid, total_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    select
      c.id,
      c.name,
      c.code
    from public.academic_courses c
    where c.institute_id = p_institute_id
      and (
        (p_status is not null and c.status = p_status)
        or (p_status is null and (p_include_archived or c.status <> 'archived'))
      )
      and (p_branch_availability_type is null or c.branch_availability_type = p_branch_availability_type)
      and (
        p_branch_id is null
        or c.branch_availability_type = 'all'
        or exists (
          select 1
          from public.academic_course_branches cb
          where cb.institute_id = p_institute_id
            and cb.course_id = c.id
            and cb.branch_id = p_branch_id
        )
      )
      and (
        p_subject_id is null
        or exists (
          select 1
          from public.academic_course_subjects cs
          where cs.institute_id = p_institute_id
            and cs.course_id = c.id
            and cs.subject_id = p_subject_id
        )
      )
      and (
        p_search is null
        or btrim(p_search) = ''
        or c.code ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or c.name ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
        or coalesce(c.description, '') ilike ('%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
      )
  )
, totals as (select count(*) as total_count from filtered),
  page as (select f.* from filtered f order by f.name asc, f.code asc, f.id asc limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, coalesce(p_offset, 0)))
  select f.id, totals.total_count
  from totals left join page f on true
  order by f.name asc, f.code asc, f.id asc;
$$;


