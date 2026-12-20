-- A global student identity may have one institute-specific profile per institute.
create unique index if not exists uq_students_institute_auth_id
  on public.students(institute_id, auth_id)
  where auth_id is not null;
