-- Milestone 02 / BE-04: student batch allocation, transfers and enrollment lifecycle.

insert into public.institute_permissions (key, module, description)
values
  ('student.batch_assignments.read', 'student', 'View batch participation and assignment history'),
  ('student.batch_assignments.manage', 'student', 'Assign and transfer enrolled students between batches'),
  ('student.enrollment_lifecycle.manage', 'student', 'Change enrollment lifecycle status')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key in ('administrator', 'receptionist', 'counselor')
  and p.key in ('student.batch_assignments.read', 'student.batch_assignments.manage', 'student.enrollment_lifecycle.manage')
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key in ('accountant', 'professor')
  and p.key = 'student.batch_assignments.read'
on conflict (role_id, permission_id) do nothing;

alter table public.student_batch_assignments
  add constraint ex_student_batch_assignments_enrollment_period
  exclude using gist (
    institute_id with =,
    enrollment_id with =,
    daterange(start_date, coalesce(end_date + 1, 'infinity'::date), '[)') with &&
  );

alter table public.student_batch_assignments
  add constraint ex_student_batch_assignments_roll_period
  exclude using gist (
    institute_id with =,
    batch_id with =,
    roll_number with =,
    daterange(start_date, coalesce(end_date + 1, 'infinity'::date), '[)') with &&
  ) where (roll_number is not null);

create index if not exists idx_student_batch_assignments_roll_period
  on public.student_batch_assignments(institute_id, batch_id, roll_number, start_date, end_date);

create or replace function private.can_access_student_batch_assignment(
  p_institute_id uuid,
  p_assignment_id uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.student_batch_assignments a
    join public.student_enrollments e
      on e.institute_id = a.institute_id and e.id = a.enrollment_id
    join public.academic_batches b
      on b.institute_id = a.institute_id and b.id = a.batch_id
    where a.institute_id = p_institute_id
      and a.id = p_assignment_id
      and (private.has_institute_permission(p_institute_id, 'student.batch_assignments.read')
        or private.has_institute_permission(p_institute_id, 'student.enrollments.read')
        or private.has_institute_permission(p_institute_id, 'student.enrollments.manage'))
      and (private.actor_has_all_branch_access(p_institute_id)
        or private.has_branch_access(p_institute_id, e.branch_id)
        or private.has_branch_access(p_institute_id, b.branch_id))
  );
$$;

create or replace function private.can_manage_student_batch_assignment(
  p_institute_id uuid,
  p_branch_id uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_institute_permission(p_institute_id, 'student.batch_assignments.manage')
    and (private.actor_has_all_branch_access(p_institute_id)
      or private.has_branch_access(p_institute_id, p_branch_id));
$$;

revoke all on function private.can_access_student_batch_assignment(uuid, uuid) from public, anon, authenticated;
revoke all on function private.can_manage_student_batch_assignment(uuid, uuid) from public, anon, authenticated;

drop policy if exists student_batch_assignments_select on public.student_batch_assignments;
create policy student_batch_assignments_select on public.student_batch_assignments
  for select to authenticated using (
    private.can_access_student_batch_assignment(institute_id, id)
  );

create or replace function public.assign_student_to_batch(
  p_institute_id uuid,
  p_enrollment_id uuid,
  p_batch_id uuid,
  p_start_date date default current_date,
  p_roll_number text default null,
  p_change_reason text default null,
  p_branch_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_institute_member_id(p_institute_id);
  v_enrollment public.student_enrollments%rowtype;
  v_batch public.academic_batches%rowtype;
  v_assignment public.student_batch_assignments%rowtype;
  v_roll text := nullif(btrim(p_roll_number), '');
  v_candidate integer := 1;
  v_target_branch uuid;
begin
  select * into v_enrollment from public.student_enrollments
  where institute_id = p_institute_id and id = p_enrollment_id for update;
  if not found then raise exception 'ENROLLMENT_NOT_FOUND'; end if;
  v_target_branch := coalesce(p_branch_id, v_enrollment.branch_id);
  if v_enrollment.status not in ('active', 'on_hold') then raise exception 'ENROLLMENT_NOT_ASSIGNABLE'; end if;
  if not private.can_manage_student_batch_assignment(p_institute_id, v_enrollment.branch_id)
     or not private.can_manage_student_batch_assignment(p_institute_id, v_target_branch) then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;

  select * into v_batch from public.academic_batches
  where institute_id = p_institute_id and id = p_batch_id for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  if v_batch.course_id <> v_enrollment.course_id then raise exception 'BATCH_INCOMPATIBLE'; end if;
  if v_batch.branch_id <> v_target_branch then raise exception 'BATCH_BRANCH_MISMATCH'; end if;
  if v_target_branch <> v_enrollment.branch_id and not exists (
    select 1 from public.academic_course_branches cb
    where cb.institute_id = p_institute_id and cb.course_id = v_enrollment.course_id and cb.branch_id = v_target_branch
  ) and (select branch_availability_type from public.academic_courses where institute_id = p_institute_id and id = v_enrollment.course_id) = 'selected' then
    raise exception 'COURSE_NOT_AVAILABLE_AT_BRANCH';
  end if;
  if v_target_branch <> v_enrollment.branch_id and not exists (
    select 1 from public.institute_branches br where br.institute_id = p_institute_id and br.id = v_target_branch and br.status = 'active'
  ) then raise exception 'BRANCH_NOT_ACTIVE'; end if;
  if v_batch.session_id is not null and v_batch.session_id is distinct from v_enrollment.session_id then raise exception 'BATCH_SESSION_MISMATCH'; end if;
  if v_batch.status not in ('upcoming', 'active') then raise exception 'BATCH_NOT_ASSIGNABLE'; end if;

  -- Close the assignment effective at the transfer boundary. The exclusion
  -- constraints below provide the final race-safe overlap guarantee.
  update public.student_batch_assignments
     set end_date = p_start_date - 1
   where institute_id = p_institute_id and enrollment_id = p_enrollment_id
     and start_date <= p_start_date and (end_date is null or end_date >= p_start_date);

  perform private.assert_academic_batch_accepts_assignment(p_institute_id, p_batch_id, 1, p_start_date);

  if v_roll is null then
    loop
      v_roll := v_candidate::text;
      exit when not exists (
        select 1 from public.student_batch_assignments a
        where a.institute_id = p_institute_id and a.batch_id = p_batch_id
          and a.roll_number = v_roll and a.start_date <= p_start_date
          and (a.end_date is null or a.end_date >= p_start_date)
      );
      v_candidate := v_candidate + 1;
    end loop;
  end if;

  insert into public.student_batch_assignments(
    institute_id, enrollment_id, batch_id, roll_number, start_date, change_reason, assigned_by
  ) values (
    p_institute_id, p_enrollment_id, p_batch_id, v_roll, p_start_date,
    nullif(btrim(p_change_reason), ''), v_member
  ) returning * into v_assignment;

  if v_target_branch <> v_enrollment.branch_id then
    update public.student_enrollments set branch_id = v_target_branch
    where institute_id = p_institute_id and id = p_enrollment_id;
  end if;

  return jsonb_build_object('assignment', to_jsonb(v_assignment), 'enrollment_id', p_enrollment_id);
exception when exclusion_violation then
  if sqlerrm like '%roll_period%' then raise exception 'BATCH_ROLL_NUMBER_CONFLICT'; end if;
  raise exception 'BATCH_ASSIGNMENT_OVERLAP';
end;
$$;

create or replace function public.update_student_enrollment_status(
  p_institute_id uuid,
  p_enrollment_id uuid,
  p_status text,
  p_effective_date date default current_date,
  p_cancellation_reason text default null
) returns public.student_enrollments
language plpgsql security definer set search_path = '' as $$
declare
  v_enrollment public.student_enrollments%rowtype;
begin
  select * into v_enrollment from public.student_enrollments
  where institute_id = p_institute_id and id = p_enrollment_id for update;
  if not found then raise exception 'ENROLLMENT_NOT_FOUND'; end if;
  if not private.has_institute_permission(p_institute_id, 'student.enrollment_lifecycle.manage')
     or (not private.actor_has_all_branch_access(p_institute_id) and not private.has_branch_access(p_institute_id, v_enrollment.branch_id)) then
    raise exception 'STUDENT_ACCESS_DENIED';
  end if;
  if p_status not in ('active','on_hold','completed','cancelled') then raise exception 'INVALID_ENROLLMENT_STATUS'; end if;
  if v_enrollment.status in ('completed','cancelled') and p_status <> v_enrollment.status then raise exception 'ENROLLMENT_STATUS_TERMINAL'; end if;
  if p_status = 'cancelled' and nullif(btrim(p_cancellation_reason), '') is null then raise exception 'CANCELLATION_REASON_REQUIRED'; end if;

  update public.student_enrollments set
    status = p_status,
    completed_at = case when p_status = 'completed' then coalesce(completed_at, now()) else completed_at end,
    cancelled_at = case when p_status = 'cancelled' then coalesce(cancelled_at, now()) else cancelled_at end,
    cancellation_reason = case when p_status = 'cancelled' then nullif(btrim(p_cancellation_reason), '') else cancellation_reason end
  where institute_id = p_institute_id and id = p_enrollment_id
  returning * into v_enrollment;

  if p_status in ('completed','cancelled','on_hold') then
    update public.student_batch_assignments
       set end_date = greatest(start_date, p_effective_date - 1)
     where institute_id = p_institute_id and enrollment_id = p_enrollment_id
       and start_date <= p_effective_date and (end_date is null or end_date >= p_effective_date);
  end if;
  return v_enrollment;
end;
$$;

revoke all on function public.assign_student_to_batch(uuid,uuid,uuid,date,text,text,uuid) from public, anon;
revoke all on function public.update_student_enrollment_status(uuid,uuid,text,date,text) from public, anon;
grant execute on function public.assign_student_to_batch(uuid,uuid,uuid,date,text,text,uuid) to authenticated;
grant execute on function public.update_student_enrollment_status(uuid,uuid,text,date,text) to authenticated;

-- The role initializer predates these permissions. This small trigger keeps
-- newly-created standard roles aligned without changing the initializer's API.
create or replace function private.grant_student_batch_role_permissions()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.system_key in ('receptionist','counselor','administrator') then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select new.institute_id, new.id, p.id from public.institute_permissions p
    where p.key in ('student.batch_assignments.read','student.batch_assignments.manage','student.enrollment_lifecycle.manage')
    on conflict (role_id, permission_id) do nothing;
  elsif new.system_key in ('accountant','professor') then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select new.institute_id, new.id, p.id from public.institute_permissions p
    where p.key = 'student.batch_assignments.read'
    on conflict (role_id, permission_id) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_grant_student_batch_role_permissions on public.institute_roles;
create trigger trg_grant_student_batch_role_permissions after insert on public.institute_roles
for each row execute function private.grant_student_batch_role_permissions();
