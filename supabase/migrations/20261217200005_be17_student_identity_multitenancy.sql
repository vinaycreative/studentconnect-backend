-- Student auth is global; each identity can link to a profile in multiple institutes.
drop index if exists public.uq_students_auth_id;
create unique index uq_students_institute_auth_id on public.students(institute_id,auth_id) where auth_id is not null;
