-- RLS evaluates this SECURITY DEFINER predicate for authenticated table reads.
grant execute on function private.can_access_academic_material(uuid, uuid) to authenticated;
