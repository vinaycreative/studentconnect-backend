-- Admissions RLS policies call these SECURITY DEFINER helper predicates.
-- The admissions migration revoked EXECUTE from authenticated but did not
-- restore it, causing enrollment reads and writes to fail with HTTP 500.
grant execute on function private.can_access_student_enrollment(uuid, uuid)
  to authenticated, service_role;

grant execute on function private.can_manage_student_enrollment(uuid, uuid)
  to authenticated, service_role;
