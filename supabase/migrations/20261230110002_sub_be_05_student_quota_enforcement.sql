-- Enforce the existing students.limit entitlement for every active student row.
-- The institute lock serializes profile creation, admissions and reactivation.
create or replace function private.enforce_student_entitlement_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'active' then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status = 'active'
     and old.institute_id = new.institute_id then
    return new;
  end if;

  perform private.lock_and_assert_institute_limit(new.institute_id, 'students.limit', 1);
  return new;
end;
$$;

revoke all on function private.enforce_student_entitlement_limit() from public, anon, authenticated;

create trigger trg_students_enforce_entitlement_limit
  before insert or update of status, institute_id on public.students
  for each row
  execute function private.enforce_student_entitlement_limit();
