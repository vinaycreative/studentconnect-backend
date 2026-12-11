-- Milestone 02 / BE-08: institute operational expenses.
-- Expenses are independent from student finance and SaaS subscription billing.

insert into public.institute_permissions (key, module, description)
values
  ('finance.expenses.read', 'finance', 'View authorized institute and branch expenses'),
  ('finance.expenses.manage', 'finance', 'Record and correct authorized institute and branch expenses')
on conflict (key) do nothing;

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'administrator'
  and p.key in ('finance.expenses.read', 'finance.expenses.manage')
on conflict do nothing;

-- Future institutes create predefined roles through the shared initializer.
-- Grant expense access to accountant roles created after this migration.
create or replace function private.grant_expense_role_permissions()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.system_key = 'accountant' then
    insert into public.institute_role_permissions (institute_id, role_id, permission_id)
    select new.institute_id, new.id, p.id from public.institute_permissions p
    where p.key in ('finance.expenses.read', 'finance.expenses.manage')
    on conflict (role_id, permission_id) do nothing;
  end if;
  return new;
end; $$;
drop trigger if exists trg_grant_expense_role_permissions on public.institute_roles;
create trigger trg_grant_expense_role_permissions after insert on public.institute_roles for each row execute function private.grant_expense_role_permissions();

insert into public.institute_role_permissions (institute_id, role_id, permission_id)
select r.institute_id, r.id, p.id
from public.institute_roles r
cross join public.institute_permissions p
where r.system_key = 'accountant'
  and p.key in ('finance.expenses.read', 'finance.expenses.manage')
on conflict do nothing;

create table public.institute_expenses (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  branch_id uuid,
  expense_code text not null,
  category text not null,
  title text not null,
  description text,
  amount numeric(14,2) not null,
  expense_date date not null,
  payment_method text not null,
  paid_to text,
  transaction_reference text,
  file_id uuid,
  idempotency_key text not null,
  recorded_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  constraint uq_institute_expenses_tenant_id unique (institute_id, id),
  constraint uq_institute_expenses_code unique (institute_id, expense_code),
  constraint uq_institute_expenses_idempotency unique (institute_id, idempotency_key),
  constraint fk_institute_expenses_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_institute_expenses_branch foreign key (institute_id, branch_id) references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_institute_expenses_file foreign key (institute_id, file_id) references public.shared_files(institute_id, id) on delete restrict,
  constraint fk_institute_expenses_recorded_by foreign key (institute_id, recorded_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_institute_expenses_voided_by foreign key (institute_id, voided_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint chk_institute_expenses_category check (category in ('rent','utilities','salary','maintenance','office_supplies','marketing','academic_materials','other')),
  constraint chk_institute_expenses_payment_method check (payment_method in ('cash','upi','bank_transfer','cheque','card','other')),
  constraint chk_institute_expenses_amount check (amount > 0 and amount = round(amount, 2)),
  constraint chk_institute_expenses_title check (btrim(title) <> ''),
  constraint chk_institute_expenses_void check ((voided_at is null and voided_by is null and void_reason is null) or (voided_at is not null and voided_by is not null and void_reason is not null and btrim(void_reason) <> ''))
);

create index idx_institute_expenses_date on public.institute_expenses(institute_id, expense_date desc);
create index idx_institute_expenses_branch_date on public.institute_expenses(institute_id, branch_id, expense_date desc);
create index idx_institute_expenses_category_date on public.institute_expenses(institute_id, category, expense_date desc);
create index idx_institute_expenses_file on public.institute_expenses(institute_id, file_id);
create trigger trg_institute_expenses_updated_at before update on public.institute_expenses for each row execute function private.set_updated_at();

create or replace function private.can_access_institute_expense(p_institute_id uuid, p_branch_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_institute_permission(p_institute_id, 'finance.expenses.read')
    and (p_branch_id is null and private.actor_has_all_branch_access(p_institute_id)
      or p_branch_id is not null and private.has_branch_access(p_institute_id, p_branch_id));
$$;

create or replace function private.can_manage_institute_expense(p_institute_id uuid, p_branch_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_institute_permission(p_institute_id, 'finance.expenses.manage')
    and (p_branch_id is null and private.actor_has_all_branch_access(p_institute_id)
      or p_branch_id is not null and private.has_branch_access(p_institute_id, p_branch_id));
$$;

alter table public.institute_expenses enable row level security;
create policy institute_expenses_select on public.institute_expenses for select to authenticated
  using (private.can_access_institute_expense(institute_id, branch_id));
create policy institute_expenses_update on public.institute_expenses for update to authenticated
  using (private.can_manage_institute_expense(institute_id, branch_id))
  with check (private.can_manage_institute_expense(institute_id, branch_id));
grant select on public.institute_expenses to authenticated;
revoke insert, update, delete on public.institute_expenses from authenticated;

create or replace function public.record_institute_expense(
  p_institute_id uuid, p_branch_id uuid, p_category text, p_title text,
  p_description text, p_amount numeric, p_expense_date date, p_payment_method text,
  p_paid_to text, p_transaction_reference text, p_file_id uuid, p_idempotency_key text
) returns public.institute_expenses
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.institute_expenses;
  v_existing public.institute_expenses;
  v_member uuid;
  v_code text;
  v_year text := to_char(coalesce(p_expense_date, current_date), 'YYYY');
  v_next integer;
begin
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'INVALID_EXPENSE_AMOUNT'; end if;
  if p_category not in ('rent','utilities','salary','maintenance','office_supplies','marketing','academic_materials','other') then raise exception 'INVALID_EXPENSE_CATEGORY'; end if;
  if p_payment_method not in ('cash','upi','bank_transfer','cheque','card','other') then raise exception 'INVALID_EXPENSE_PAYMENT_METHOD'; end if;
  if nullif(btrim(coalesce(p_title,'')), '') is null then raise exception 'INVALID_EXPENSE_TITLE'; end if;
  if nullif(btrim(coalesce(p_idempotency_key,'')), '') is null then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;
  if not private.can_manage_institute_expense(p_institute_id, p_branch_id) then raise exception 'EXPENSE_ACCESS_DENIED'; end if;
  if p_branch_id is not null and not exists (select 1 from public.institute_branches b where b.institute_id = p_institute_id and b.id = p_branch_id and b.status = 'active') then raise exception 'BRANCH_NOT_ACTIVE'; end if;
  if p_file_id is not null and not exists (select 1 from public.shared_files f where f.institute_id = p_institute_id and f.id = p_file_id and f.visibility = 'private' and f.status = 'available' and f.deleted_at is null) then raise exception 'FILE_NOT_FOUND'; end if;
  select * into v_existing from public.institute_expenses where institute_id = p_institute_id and idempotency_key = btrim(p_idempotency_key) for update;
  if found then
    if v_existing.branch_id is distinct from p_branch_id or v_existing.category <> p_category or v_existing.title <> btrim(p_title) or v_existing.amount <> p_amount or v_existing.expense_date <> coalesce(p_expense_date, current_date) or v_existing.payment_method <> p_payment_method or v_existing.file_id is distinct from p_file_id then raise exception 'IDEMPOTENCY_KEY_REUSE'; end if;
    return v_existing;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
  select coalesce(max((substring(expense_code from 10))::integer), 0) + 1 into v_next from public.institute_expenses where institute_id = p_institute_id and expense_code like 'EXP-' || v_year || '-%';
  v_code := 'EXP-' || v_year || '-' || lpad(v_next::text, 6, '0');
  v_member := private.current_institute_member_id(p_institute_id);
  insert into public.institute_expenses(institute_id, branch_id, expense_code, category, title, description, amount, expense_date, payment_method, paid_to, transaction_reference, file_id, idempotency_key, recorded_by)
  values (p_institute_id, p_branch_id, v_code, p_category, btrim(p_title), nullif(btrim(p_description), ''), p_amount, coalesce(p_expense_date, current_date), p_payment_method, nullif(btrim(p_paid_to), ''), nullif(btrim(p_transaction_reference), ''), p_file_id, btrim(p_idempotency_key), v_member)
  returning * into v_row;
  return v_row;
end; $$;

create or replace function public.void_institute_expense(p_institute_id uuid, p_expense_id uuid, p_reason text)
returns public.institute_expenses
language plpgsql security definer set search_path = '' as $$
declare v_row public.institute_expenses; v_member uuid;
begin
  if nullif(btrim(coalesce(p_reason,'')), '') is null then raise exception 'VOID_REASON_REQUIRED'; end if;
  select * into v_row from public.institute_expenses where institute_id = p_institute_id and id = p_expense_id for update;
  if not found then raise exception 'EXPENSE_NOT_FOUND'; end if;
  if not private.can_manage_institute_expense(p_institute_id, v_row.branch_id) then raise exception 'EXPENSE_ACCESS_DENIED'; end if;
  if v_row.voided_at is not null then return v_row; end if;
  v_member := private.current_institute_member_id(p_institute_id);
  update public.institute_expenses set voided_at = now(), voided_by = v_member, void_reason = btrim(p_reason) where institute_id = p_institute_id and id = p_expense_id returning * into v_row;
  return v_row;
end; $$;

revoke all on function public.record_institute_expense(uuid,uuid,text,text,text,numeric,date,text,text,text,uuid,text) from public, anon;
revoke all on function public.void_institute_expense(uuid,uuid,text) from public, anon;
grant execute on function public.record_institute_expense(uuid,uuid,text,text,text,numeric,date,text,text,text,uuid,text) to authenticated;
grant execute on function public.void_institute_expense(uuid,uuid,text) to authenticated;
