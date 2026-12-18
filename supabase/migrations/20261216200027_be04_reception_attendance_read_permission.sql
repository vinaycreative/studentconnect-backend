-- Give current and future professor/receptionist system roles read-only
-- academic attendance access; scanner mutations still use institute attendance RBAC.
insert into public.institute_role_permissions(institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
join public.institute_permissions p on p.key = 'academic.attendance.read'
where r.system_key in ('professor', 'receptionist')
on conflict do nothing;
