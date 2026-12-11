-- Milestone 02 / BE-06: externally collected payments, allocations and receipts.
-- Refunds, adjustments, rescheduling and correction history remain BE-07.

create table public.student_fee_payments (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  fee_agreement_id uuid not null,
  branch_id uuid not null,
  payment_code text not null,
  amount numeric(14,2) not null,
  payment_method text not null,
  transaction_reference text,
  payment_date date not null,
  payment_details jsonb not null default '{}'::jsonb,
  notes text,
  status text not null default 'recorded',
  idempotency_key text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  voided_by uuid,
  voided_at timestamptz,
  void_reason text,
  constraint fk_student_fee_payments_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_fee_payments_agreement foreign key (institute_id, fee_agreement_id) references public.student_fee_agreements(institute_id, id) on delete restrict,
  constraint fk_student_fee_payments_branch foreign key (institute_id, branch_id) references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_student_fee_payments_recorded_by foreign key (institute_id, recorded_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_student_fee_payments_voided_by foreign key (institute_id, voided_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_fee_payments_tenant_id unique (institute_id, id),
  constraint uq_student_fee_payments_code unique (institute_id, payment_code),
  constraint uq_student_fee_payments_idempotency unique (institute_id, idempotency_key),
  constraint chk_student_fee_payments_amount check (amount > 0 and round(amount, 2) = amount),
  constraint chk_student_fee_payments_method check (payment_method in ('cash','upi','bank_transfer','cheque','card','other')),
  constraint chk_student_fee_payments_status check (status in ('pending','recorded','failed','voided')),
  constraint chk_student_fee_payments_voided check (status <> 'voided' or (voided_by is not null and voided_at is not null and nullif(btrim(void_reason),'') is not null)),
  constraint chk_student_fee_payments_details check (jsonb_typeof(payment_details) = 'object')
);

create table public.student_fee_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  fee_agreement_id uuid not null,
  payment_id uuid not null,
  installment_id uuid not null,
  amount numeric(14,2) not null,
  entry_type text not null default 'allocation',
  reverses_allocation_id uuid,
  reason text,
  allocated_by uuid not null,
  created_at timestamptz not null default now(),
  constraint fk_student_fee_payment_allocations_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_fee_payment_allocations_agreement foreign key (institute_id, fee_agreement_id) references public.student_fee_agreements(institute_id, id) on delete restrict,
  constraint fk_student_fee_payment_allocations_payment foreign key (institute_id, payment_id) references public.student_fee_payments(institute_id, id) on delete restrict,
  constraint fk_student_fee_payment_allocations_installment foreign key (institute_id, installment_id) references public.student_fee_installments(institute_id, id) on delete restrict,
  constraint fk_student_fee_payment_allocations_allocated_by foreign key (institute_id, allocated_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_student_fee_payment_allocations_reversal foreign key (institute_id, reverses_allocation_id) references public.student_fee_payment_allocations(institute_id, id) on delete restrict,
  constraint uq_student_fee_payment_allocations_tenant_id unique (institute_id, id),
  constraint chk_student_fee_payment_allocations_amount check (amount > 0 and round(amount, 2) = amount),
  constraint chk_student_fee_payment_allocations_entry check ((entry_type = 'allocation' and reverses_allocation_id is null) or (entry_type = 'reversal' and reverses_allocation_id is not null))
);

create table public.student_fee_receipts (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  payment_id uuid not null,
  receipt_number text not null,
  receipt_data jsonb not null,
  file_id uuid,
  issued_by uuid not null,
  issued_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  constraint fk_student_fee_receipts_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_fee_receipts_payment foreign key (institute_id, payment_id) references public.student_fee_payments(institute_id, id) on delete restrict,
  constraint fk_student_fee_receipts_issued_by foreign key (institute_id, issued_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint fk_student_fee_receipts_file foreign key (institute_id, file_id) references public.shared_files(institute_id, id) on delete restrict,
  constraint uq_student_fee_receipts_tenant_id unique (institute_id, id),
  constraint uq_student_fee_receipts_number unique (institute_id, receipt_number),
  constraint chk_student_fee_receipts_snapshot check (jsonb_typeof(receipt_data) = 'object'),
  constraint chk_student_fee_receipts_voided check (voided_at is null or nullif(btrim(void_reason),'') is not null)
);

create index idx_student_fee_payments_agreement_date on public.student_fee_payments(institute_id, fee_agreement_id, payment_date);
create index idx_student_fee_payments_branch_date on public.student_fee_payments(institute_id, branch_id, payment_date);
create index idx_student_fee_payments_status_date on public.student_fee_payments(institute_id, status, payment_date);
create index idx_student_fee_payments_recorded_at on public.student_fee_payments(institute_id, recorded_at);
create index idx_student_fee_payment_allocations_agreement on public.student_fee_payment_allocations(institute_id, fee_agreement_id);
create index idx_student_fee_payment_allocations_payment on public.student_fee_payment_allocations(institute_id, payment_id);
create index idx_student_fee_payment_allocations_installment on public.student_fee_payment_allocations(institute_id, installment_id);
create index idx_student_fee_payment_allocations_reversal on public.student_fee_payment_allocations(institute_id, reverses_allocation_id);
create index idx_student_fee_receipts_payment on public.student_fee_receipts(institute_id, payment_id);
create index idx_student_fee_receipts_issued_at on public.student_fee_receipts(institute_id, issued_at);
create unique index uq_student_fee_receipts_effective_payment on public.student_fee_receipts(payment_id) where voided_at is null;

create or replace function private.prevent_student_fee_payment_history_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'PAYMENT_HISTORY_IMMUTABLE'; end if;
  if new.institute_id is distinct from old.institute_id or new.fee_agreement_id is distinct from old.fee_agreement_id or new.branch_id is distinct from old.branch_id or new.payment_code is distinct from old.payment_code or new.amount is distinct from old.amount or new.payment_method is distinct from old.payment_method or new.transaction_reference is distinct from old.transaction_reference or new.payment_date is distinct from old.payment_date or new.payment_details is distinct from old.payment_details or new.idempotency_key is distinct from old.idempotency_key or new.recorded_by is distinct from old.recorded_by or new.recorded_at is distinct from old.recorded_at then raise exception 'PAYMENT_HISTORY_IMMUTABLE'; end if;
  return new;
end; $$;
create trigger trg_prevent_student_fee_payment_history_mutation before update or delete on public.student_fee_payments for each row execute function private.prevent_student_fee_payment_history_mutation();

create or replace function private.prevent_student_fee_allocation_mutation()
returns trigger language plpgsql set search_path = '' as $$ begin raise exception 'ALLOCATION_HISTORY_IMMUTABLE'; end; $$;
create trigger trg_prevent_student_fee_allocation_mutation before update or delete on public.student_fee_payment_allocations for each row execute function private.prevent_student_fee_allocation_mutation();

create or replace function private.prevent_student_fee_receipt_snapshot_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'RECEIPT_HISTORY_IMMUTABLE'; end if;
  if new.institute_id is distinct from old.institute_id or new.payment_id is distinct from old.payment_id or new.receipt_number is distinct from old.receipt_number or new.receipt_data is distinct from old.receipt_data or new.issued_by is distinct from old.issued_by or new.issued_at is distinct from old.issued_at then raise exception 'RECEIPT_HISTORY_IMMUTABLE'; end if;
  return new;
end; $$;
create trigger trg_prevent_student_fee_receipt_snapshot_mutation before update or delete on public.student_fee_receipts for each row execute function private.prevent_student_fee_receipt_snapshot_mutation();

create or replace function private.can_access_student_fee_payment(p_institute_id uuid, p_agreement_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.student_fee_agreements a
    join public.student_enrollments e on e.institute_id = a.institute_id and e.id = a.enrollment_id
    where a.institute_id = p_institute_id and a.id = p_agreement_id
      and (private.has_institute_permission(p_institute_id,'student.fees.read') or private.has_institute_permission(p_institute_id,'student.fees.manage'))
      and (private.actor_has_all_branch_access(p_institute_id) or private.has_branch_access(p_institute_id,e.branch_id)
           or exists (select 1 from public.student_fee_payments p where p.institute_id=p_institute_id and p.fee_agreement_id=p_agreement_id and private.has_branch_access(p_institute_id,p.branch_id)))
  );
$$;
revoke all on function private.can_access_student_fee_payment(uuid,uuid) from public, anon, authenticated;
grant execute on function private.can_access_student_fee_payment(uuid,uuid) to authenticated, service_role;

alter table public.student_fee_payments enable row level security;
alter table public.student_fee_payment_allocations enable row level security;
alter table public.student_fee_receipts enable row level security;

create policy student_fee_payments_select on public.student_fee_payments for select to authenticated
using (private.can_access_student_fee_payment(institute_id, fee_agreement_id));
create policy student_fee_payment_allocations_select on public.student_fee_payment_allocations for select to authenticated
using (private.can_access_student_fee_payment(institute_id, fee_agreement_id));
create policy student_fee_receipts_select on public.student_fee_receipts for select to authenticated
using (private.can_access_student_fee_payment(institute_id, (select p.fee_agreement_id from public.student_fee_payments p where p.institute_id=student_fee_receipts.institute_id and p.id=student_fee_receipts.payment_id)));
grant select on public.student_fee_payments, public.student_fee_payment_allocations, public.student_fee_receipts to authenticated;
revoke insert, update, delete on public.student_fee_payments, public.student_fee_payment_allocations, public.student_fee_receipts from authenticated;

create or replace function private.assert_manage_student_fee_payment(p_institute_id uuid, p_agreement_id uuid, p_branch_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_enrollment public.student_enrollments%rowtype;
begin
  v_member := private.current_institute_member_id(p_institute_id);
  if not private.has_institute_permission(p_institute_id,'student.fees.manage') then raise exception 'STUDENT_ACCESS_DENIED'; end if;
  select e.* into v_enrollment from public.student_fee_agreements a join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
   where a.institute_id=p_institute_id and a.id=p_agreement_id for update;
  if not found then raise exception 'FEE_AGREEMENT_NOT_FOUND'; end if;
  if not private.actor_has_all_branch_access(p_institute_id) and (not private.has_branch_access(p_institute_id,v_enrollment.branch_id) or not private.has_branch_access(p_institute_id,p_branch_id)) then raise exception 'BRANCH_ACCESS_DENIED'; end if;
  if not exists(select 1 from public.institute_branches b where b.institute_id=p_institute_id and b.id=p_branch_id and b.status='active') then raise exception 'BRANCH_NOT_ACTIVE'; end if;
  return v_member;
end; $$;
revoke all on function private.assert_manage_student_fee_payment(uuid,uuid,uuid) from public, anon, authenticated;

create or replace function private.issue_student_fee_receipt(p_institute_id uuid, p_payment_id uuid, p_issued_by uuid)
returns public.student_fee_receipts language plpgsql security definer set search_path = '' as $$
declare v_payment public.student_fee_payments%rowtype; v_existing public.student_fee_receipts%rowtype; v_number text; v_seq integer; v_institute public.institutes%rowtype; v_branch public.institute_branches%rowtype; v_student public.students%rowtype; v_enrollment public.student_enrollments%rowtype; v_course public.academic_courses%rowtype; v_receipt public.student_fee_receipts%rowtype;
begin
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id for update;
  if not found or v_payment.status <> 'recorded' then raise exception 'PAYMENT_NOT_CONFIRMED'; end if;
  select * into v_existing from public.student_fee_receipts where institute_id=p_institute_id and payment_id=p_payment_id and voided_at is null limit 1;
  if found then return v_existing; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_institute_id::text, 0));
  select coalesce(max(substring(receipt_number from '[0-9]+$')::integer),0)+1 into v_seq from public.student_fee_receipts where institute_id=p_institute_id and receipt_number like 'RCP-'||to_char(current_date,'YYYY')||'-%';
  v_number := 'RCP-'||to_char(current_date,'YYYY')||'-'||lpad(v_seq::text,6,'0');
  select * into v_institute from public.institutes where id=p_institute_id;
  select e.* into v_enrollment from public.student_enrollments e join public.student_fee_agreements a on a.institute_id=e.institute_id and a.enrollment_id=e.id where a.institute_id=p_institute_id and a.id=v_payment.fee_agreement_id;
  select * into v_branch from public.institute_branches where institute_id=p_institute_id and id=v_payment.branch_id;
  select * into v_student from public.students where institute_id=p_institute_id and id=v_enrollment.student_id;
  select * into v_course from public.academic_courses where institute_id=p_institute_id and id=v_enrollment.course_id;
  insert into public.student_fee_receipts(institute_id,payment_id,receipt_number,receipt_data,issued_by)
  values(p_institute_id,p_payment_id,v_number,jsonb_build_object('institute',jsonb_build_object('id',v_institute.id,'name',v_institute.name,'code',v_institute.code,'branding',v_institute.branding),'branch',jsonb_build_object('id',v_branch.id,'name',v_branch.name,'code',v_branch.code),'student',jsonb_build_object('id',v_student.id,'code',v_student.student_code,'name',concat_ws(' ',v_student.first_name,v_student.last_name)),'enrollment',jsonb_build_object('id',v_enrollment.id,'code',v_enrollment.enrollment_code,'course_id',v_course.id,'course_name',v_course.name),'payment',jsonb_build_object('id',v_payment.id,'code',v_payment.payment_code,'amount',v_payment.amount,'method',v_payment.payment_method,'transaction_reference',v_payment.transaction_reference,'payment_date',v_payment.payment_date,'currency',v_institute.currency)),p_issued_by) returning * into v_receipt;
  return v_receipt;
end; $$;

create or replace function private.allocate_student_fee_payment(p_institute_id uuid, p_payment_id uuid, p_member_id uuid)
returns numeric language plpgsql security definer set search_path = '' as $$
declare v_payment public.student_fee_payments%rowtype; v_item record; v_remaining numeric(14,2); v_due numeric(14,2); v_take numeric(14,2); v_allocated numeric(14,2):=0;
begin
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id for update;
  if not found or v_payment.status <> 'recorded' then raise exception 'PAYMENT_NOT_CONFIRMED'; end if;
  select v_payment.amount - coalesce(sum(case when entry_type='allocation' then amount else -amount end),0) into v_remaining from public.student_fee_payment_allocations where institute_id=p_institute_id and payment_id=p_payment_id;
  for v_item in select i.id,i.amount,coalesce((select sum(case when x.entry_type='allocation' then x.amount else -x.amount end) from public.student_fee_payment_allocations x where x.institute_id=p_institute_id and x.installment_id=i.id),0) allocated from public.student_fee_installments i where i.institute_id=p_institute_id and i.fee_agreement_id=v_payment.fee_agreement_id and i.superseded_at is null order by i.due_date,i.installment_number,i.id for update loop
    v_due := v_item.amount-v_item.allocated; if v_due > 0 and v_remaining > 0 then v_take := least(v_due,v_remaining); insert into public.student_fee_payment_allocations(institute_id,fee_agreement_id,payment_id,installment_id,amount,allocated_by) values(p_institute_id,v_payment.fee_agreement_id,p_payment_id,v_item.id,v_take,p_member_id); v_remaining:=v_remaining-v_take; v_allocated:=v_allocated+v_take; end if;
  end loop;
  return v_allocated;
end; $$;

create or replace function public.record_student_fee_payment(p_institute_id uuid,p_fee_agreement_id uuid,p_branch_id uuid,p_amount numeric,p_payment_method text,p_payment_date date default current_date,p_transaction_reference text default null,p_payment_details jsonb default '{}'::jsonb,p_notes text default null,p_idempotency_key text default null,p_status text default 'recorded')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_existing public.student_fee_payments%rowtype; v_payment public.student_fee_payments%rowtype; v_allocated numeric; v_receipt public.student_fee_receipts%rowtype;
begin
  v_member:=private.assert_manage_student_fee_payment(p_institute_id,p_fee_agreement_id,p_branch_id);
  if p_idempotency_key is null or btrim(p_idempotency_key)='' then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;
  if p_amount is null or p_amount <= 0 or round(p_amount,2)<>p_amount then raise exception 'INVALID_PAYMENT_AMOUNT'; end if;
  if p_status not in ('pending','recorded') then raise exception 'INVALID_PAYMENT_STATUS'; end if;
  select * into v_existing from public.student_fee_payments where institute_id=p_institute_id and idempotency_key=btrim(p_idempotency_key) for update;
  if found then
    if v_existing.fee_agreement_id<>p_fee_agreement_id or v_existing.amount<>round(p_amount,2) or v_existing.payment_method<>p_payment_method then raise exception 'IDEMPOTENCY_KEY_REUSE'; end if;
    return jsonb_build_object('payment',to_jsonb(v_existing),'replayed',true,'allocated_amount',coalesce((select sum(case when entry_type='allocation' then amount else -amount end) from public.student_fee_payment_allocations where institute_id=p_institute_id and payment_id=v_existing.id),0),'receipt', (select to_jsonb(r) from public.student_fee_receipts r where r.institute_id=p_institute_id and r.payment_id=v_existing.id and r.voided_at is null limit 1));
  end if;
  insert into public.student_fee_payments(institute_id,fee_agreement_id,branch_id,payment_code,amount,payment_method,transaction_reference,payment_date,payment_details,notes,status,idempotency_key,recorded_by)
  values(p_institute_id,p_fee_agreement_id,p_branch_id,'PAY-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),round(p_amount,2),p_payment_method,nullif(btrim(p_transaction_reference),''),p_payment_date,coalesce(p_payment_details,'{}'::jsonb),nullif(btrim(p_notes),''),p_status,btrim(p_idempotency_key),v_member) returning * into v_payment;
  if v_payment.status='recorded' then v_allocated:=private.allocate_student_fee_payment(p_institute_id,v_payment.id,v_member); v_receipt:=private.issue_student_fee_receipt(p_institute_id,v_payment.id,v_member); end if;
  return jsonb_build_object('payment',to_jsonb(v_payment),'replayed',false,'allocated_amount',coalesce(v_allocated,0),'receipt',case when v_receipt.id is null then null else to_jsonb(v_receipt) end);
exception when unique_violation then
  select * into v_existing from public.student_fee_payments where institute_id=p_institute_id and idempotency_key=btrim(p_idempotency_key); if found then return jsonb_build_object('payment',to_jsonb(v_existing),'replayed',true); end if; raise;
end; $$;

create or replace function public.confirm_student_fee_payment(p_institute_id uuid,p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_payment public.student_fee_payments%rowtype; v_member uuid; v_allocated numeric; v_receipt public.student_fee_receipts%rowtype;
begin
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id for update;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  v_member:=private.assert_manage_student_fee_payment(p_institute_id,v_payment.fee_agreement_id,v_payment.branch_id);
  if v_payment.status='failed' or v_payment.status='voided' then raise exception 'PAYMENT_NOT_CONFIRMABLE'; end if;
  if v_payment.status='pending' then update public.student_fee_payments set status='recorded' where institute_id=p_institute_id and id=p_payment_id returning * into v_payment; v_allocated:=private.allocate_student_fee_payment(p_institute_id,p_payment_id,v_member); end if;
  v_receipt:=private.issue_student_fee_receipt(p_institute_id,p_payment_id,v_member);
  return jsonb_build_object('payment',to_jsonb(v_payment),'allocated_amount',coalesce(v_allocated,0),'receipt',to_jsonb(v_receipt));
end; $$;

create or replace function public.allocate_student_fee_payment(p_institute_id uuid,p_payment_id uuid,p_allocations jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_payment public.student_fee_payments%rowtype; v_member uuid; v_item jsonb; v_installment public.student_fee_installments%rowtype; v_total numeric(14,2):=0; v_existing numeric(14,2); v_available numeric(14,2); v_allocated numeric(14,2):=0;
begin
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id for update; if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  v_member:=private.assert_manage_student_fee_payment(p_institute_id,v_payment.fee_agreement_id,v_payment.branch_id);
  if v_payment.status<>'recorded' or jsonb_typeof(p_allocations)<>'array' then raise exception 'PAYMENT_NOT_CONFIRMED'; end if;
  select v_payment.amount-coalesce(sum(case when entry_type='allocation' then amount else -amount end),0) into v_available from public.student_fee_payment_allocations where institute_id=p_institute_id and payment_id=p_payment_id;
  for v_item in select * from jsonb_array_elements(p_allocations) loop
    select * into v_installment from public.student_fee_installments where institute_id=p_institute_id and id=(v_item->>'installment_id')::uuid and fee_agreement_id=v_payment.fee_agreement_id and superseded_at is null for update;
    if not found then raise exception 'INSTALLMENT_NOT_FOUND'; end if;
    if coalesce((v_item->>'amount')::numeric,0)<=0 or round((v_item->>'amount')::numeric,2)<>(v_item->>'amount')::numeric then raise exception 'INVALID_ALLOCATION_AMOUNT'; end if;
    select coalesce(sum(case when entry_type='allocation' then amount else -amount end),0) into v_existing from public.student_fee_payment_allocations where institute_id=p_institute_id and installment_id=v_installment.id;
    if v_existing+(v_item->>'amount')::numeric>v_installment.amount then raise exception 'INSTALLMENT_OVERALLOCATED'; end if;
    v_total:=v_total+(v_item->>'amount')::numeric;
    insert into public.student_fee_payment_allocations(institute_id,fee_agreement_id,payment_id,installment_id,amount,allocated_by,reason) values(p_institute_id,v_payment.fee_agreement_id,p_payment_id,v_installment.id,(v_item->>'amount')::numeric,v_member,nullif(v_item->>'reason',''));
  end loop;
  if v_total>v_available then raise exception 'PAYMENT_OVERALLOCATED'; end if;
  v_allocated:=v_total;
  return jsonb_build_object('payment_id',p_payment_id,'allocated_amount',v_allocated,'unallocated_amount',v_available-v_total);
end; $$;

revoke all on function public.record_student_fee_payment(uuid,uuid,uuid,numeric,text,date,text,jsonb,text,text,text) from public, anon;
revoke all on function public.confirm_student_fee_payment(uuid,uuid) from public, anon;
revoke all on function public.allocate_student_fee_payment(uuid,uuid,jsonb) from public, anon;
grant execute on function public.record_student_fee_payment(uuid,uuid,uuid,numeric,text,date,text,jsonb,text,text,text) to authenticated;
grant execute on function public.confirm_student_fee_payment(uuid,uuid) to authenticated;
grant execute on function public.allocate_student_fee_payment(uuid,uuid,jsonb) to authenticated;

