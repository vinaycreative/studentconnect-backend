grant execute on function private.can_access_student_enquiry(uuid, uuid)
  to authenticated, service_role;

grant execute on function private.can_manage_student_enquiry(uuid, uuid)
  to authenticated, service_role;