-- Receptionists complete front-desk admissions, including collecting the
-- initial payment and issuing the backend receipt in the same workflow.

create or replace function private.grant_student_fee_role_permissions()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.system_key in ('accountant', 'receptionist') then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select new.institute_id, new.id, p.id
    from public.institute_permissions p
    where p.key in ('student.fees.read', 'student.fees.manage')
    on conflict (role_id, permission_id) do nothing;
  elsif new.system_key = 'counselor' then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select new.institute_id, new.id, p.id
    from public.institute_permissions p
    where p.key = 'student.fees.read'
    on conflict (role_id, permission_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_grant_student_fee_role_permissions on public.institute_roles;
create trigger trg_grant_student_fee_role_permissions
after insert on public.institute_roles
for each row execute function private.grant_student_fee_role_permissions();

-- Backfill existing predefined Receptionist roles without touching custom roles
-- or changing counselor/accountant permissions.
insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'receptionist'
  and p.key in ('student.fees.read', 'student.fees.manage')
on conflict (role_id, permission_id) do nothing;
