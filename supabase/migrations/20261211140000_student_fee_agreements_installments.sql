-- Milestone 02 / BE-05: fee agreement and installment queries.
-- Agreement creation remains part of the atomic admission transaction. This
-- migration adds finance-specific authorization without introducing finance
-- tables outside the approved schema.

insert into public.institute_permissions (key, module, description)
values
  ('student.fees.read', 'student', 'View enrollment-specific fee agreements and installments'),
  ('student.fees.manage', 'student', 'Manage enrollment-specific fee agreements and installments')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in ('student.fees.read', 'student.fees.manage')
on conflict (role_id, permission_id) do nothing;

-- The role initializer is reused by future institute creation. Keep finance
-- access aligned for accountant roles created after this migration.
create or replace function private.grant_student_fee_role_permissions()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.system_key = 'accountant' then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select new.institute_id, new.id, p.id
    from public.institute_permissions p
    where p.key in ('student.fees.read', 'student.fees.manage')
    on conflict (role_id, permission_id) do nothing;
  elsif new.system_key in ('receptionist', 'counselor') then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select new.institute_id, new.id, p.id
    from public.institute_permissions p
    where p.key = 'student.fees.read'
    on conflict (role_id, permission_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_grant_student_fee_role_permissions on public.institute_roles;
create trigger trg_grant_student_fee_role_permissions
after insert on public.institute_roles
for each row execute function private.grant_student_fee_role_permissions();

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'accountant'
  and p.key in ('student.fees.read', 'student.fees.manage')
on conflict (role_id, permission_id) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key in ('receptionist', 'counselor')
  and p.key = 'student.fees.read'
on conflict (role_id, permission_id) do nothing;

create or replace function private.can_access_student_fee(
  p_institute_id uuid,
  p_enrollment_id uuid
)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.student_enrollments e
    where e.institute_id = p_institute_id
      and e.id = p_enrollment_id
      and (private.has_institute_permission(p_institute_id, 'student.fees.read')
        or private.has_institute_permission(p_institute_id, 'student.fees.manage'))
      and (private.actor_has_all_branch_access(p_institute_id)
        or private.has_branch_access(p_institute_id, e.branch_id))
  );
$$;

revoke all on function private.can_access_student_fee(uuid, uuid) from public, anon, authenticated;
grant execute on function private.can_access_student_fee(uuid, uuid) to authenticated, service_role;

drop policy if exists student_fee_agreements_select on public.student_fee_agreements;
create policy student_fee_agreements_select
on public.student_fee_agreements for select to authenticated
using (private.can_access_student_fee(institute_id, enrollment_id));

drop policy if exists student_fee_installments_select on public.student_fee_installments;
create policy student_fee_installments_select
on public.student_fee_installments for select to authenticated
using (
  exists (
    select 1
    from public.student_fee_agreements a
    where a.institute_id = student_fee_installments.institute_id
      and a.id = student_fee_installments.fee_agreement_id
      and private.can_access_student_fee(a.institute_id, a.enrollment_id)
  )
);

grant select on public.student_fee_agreements, public.student_fee_installments to authenticated;

-- Keep the historical agreement calculation enforceable even when a trusted
-- caller writes through a future server-side workflow.
create or replace function private.validate_student_fee_agreement()
returns trigger
language plpgsql set search_path = '' as $$
declare
  v_charge jsonb;
  v_charges numeric(14,2) := 0;
  v_expected numeric(14,2);
  v_amount numeric;
begin
  if new.discount_type = 'percentage' and new.discount_value > 100 then
    raise exception 'INVALID_DISCOUNT';
  end if;
  if new.discount_type = 'fixed' and new.discount_amount > new.base_amount then
    raise exception 'INVALID_DISCOUNT';
  end if;
  for v_charge in select value from jsonb_array_elements(new.additional_charges) loop
    if jsonb_typeof(v_charge) <> 'object'
      or nullif(btrim(v_charge->>'name'), '') is null
      or nullif(v_charge->>'amount', '') is null then
      raise exception 'INVALID_ADDITIONAL_CHARGE';
    end if;
    v_amount := (v_charge->>'amount')::numeric;
    if v_amount <= 0 or round(v_amount, 2) <> v_amount then
      raise exception 'INVALID_ADDITIONAL_CHARGE';
    end if;
    v_charges := v_charges + round(v_amount, 2);
  end loop;
  v_expected := round(new.base_amount - new.discount_amount - new.scholarship_amount + v_charges, 2);
  if v_expected < 0 or new.agreed_amount <> v_expected then
    raise exception 'AGREEMENT_CALCULATION_MISMATCH';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_student_fee_agreement on public.student_fee_agreements;
create trigger trg_validate_student_fee_agreement
before insert or update on public.student_fee_agreements
for each row execute function private.validate_student_fee_agreement();

create or replace function private.validate_student_fee_installment()
returns trigger
language plpgsql set search_path = '' as $$
declare
  v_admission_date date;
begin
  select e.admission_date into v_admission_date
  from public.student_fee_agreements a
  join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
  where a.institute_id = new.institute_id and a.id = new.fee_agreement_id;
  if v_admission_date is null or new.due_date < v_admission_date then
    raise exception 'INVALID_INSTALLMENT_DUE_DATE';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_student_fee_installment on public.student_fee_installments;
create trigger trg_validate_student_fee_installment
before insert or update on public.student_fee_installments
for each row execute function private.validate_student_fee_installment();
