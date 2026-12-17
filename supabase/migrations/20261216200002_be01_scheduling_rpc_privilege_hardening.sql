-- BE-01 sequential follow-up: keep internal role initialization inaccessible to API users.
revoke all on function private.initialize_institute_roles(uuid) from public, anon, authenticated;
grant execute on function private.initialize_institute_roles(uuid) to service_role;
