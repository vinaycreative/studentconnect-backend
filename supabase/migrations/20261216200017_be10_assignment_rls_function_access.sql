-- PostgreSQL evaluates RLS predicates as the requesting role. Grant the
-- authenticated role access to the SECURITY DEFINER predicate used by policy.
grant execute on function private.can_access_academic_assignment(uuid,uuid) to authenticated;
