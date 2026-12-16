-- Batch-assignment RLS policies call these SECURITY DEFINER helper predicates.
-- Restore EXECUTE for authenticated users after the batch-allocation migration
-- revoked it, otherwise enrollment detail reads return HTTP 403.
grant execute on function private.can_access_student_batch_assignment(uuid, uuid)
  to authenticated, service_role;

grant execute on function private.can_manage_student_batch_assignment(uuid, uuid)
  to authenticated, service_role;
