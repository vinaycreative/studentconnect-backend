-- Milestone 02 / BE-07: fee adjustments, rescheduling, refunds and corrections.
-- All operations append financial history. No confirmed transaction is deleted or rewritten.

create table public.student_fee_adjustments (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  fee_agreement_id uuid not null,
  adjustment_type text not null,
  direction text not null,
  amount numeric(14,2) not null,
  reason text not null,
  reverses_adjustment_id uuid,
  effective_date date not null default current_date,
  idempotency_key text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint fk_student_fee_adjustments_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_fee_adjustments_agreement foreign key (institute_id, fee_agreement_id) references public.student_fee_agreements(institute_id, id) on delete restrict,
  constraint fk_student_fee_adjustments_reversal foreign key (institute_id, reverses_adjustment_id) references public.student_fee_adjustments(institute_id, id) on delete restrict,
  constraint fk_student_fee_adjustments_created_by foreign key (institute_id, created_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_fee_adjustments_tenant_id unique (institute_id, id),
  constraint uq_student_fee_adjustments_idempotency unique (institute_id, idempotency_key),
  constraint chk_student_fee_adjustments_type check (adjustment_type in ('additional_charge','discount','scholarship','concession','correction','other')),
  constraint chk_student_fee_adjustments_direction check (direction in ('increase','decrease')),
  constraint chk_student_fee_adjustments_amount check (amount > 0 and round(amount,2) = amount),
  constraint chk_student_fee_adjustments_reason check (nullif(btrim(reason),'') is not null)
);

create table public.student_fee_refunds (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  fee_agreement_id uuid not null,
  payment_id uuid not null,
  branch_id uuid not null,
  refund_code text not null,
  amount numeric(14,2) not null,
  refund_method text not null,
  transaction_reference text,
  refund_date date not null default current_date,
  reason text not null,
  idempotency_key text not null,
  recorded_by uuid not null,
  created_at timestamptz not null default now(),
  constraint fk_student_fee_refunds_institute foreign key (institute_id) references public.institutes(id) on delete restrict,
  constraint fk_student_fee_refunds_agreement foreign key (institute_id, fee_agreement_id) references public.student_fee_agreements(institute_id, id) on delete restrict,
  constraint fk_student_fee_refunds_payment foreign key (institute_id, payment_id) references public.student_fee_payments(institute_id, id) on delete restrict,
  constraint fk_student_fee_refunds_branch foreign key (institute_id, branch_id) references public.institute_branches(institute_id, id) on delete restrict,
  constraint fk_student_fee_refunds_recorded_by foreign key (institute_id, recorded_by) references public.institute_members(institute_id, id) on delete restrict,
  constraint uq_student_fee_refunds_tenant_id unique (institute_id, id),
  constraint uq_student_fee_refunds_code unique (institute_id, refund_code),
  constraint uq_student_fee_refunds_idempotency unique (institute_id, idempotency_key),
  constraint chk_student_fee_refunds_amount check (amount > 0 and round(amount,2) = amount),
  constraint chk_student_fee_refunds_method check (refund_method in ('cash','upi','bank_transfer','cheque','card','other')),
  constraint chk_student_fee_refunds_reason check (nullif(btrim(reason),'') is not null)
);

alter table public.student_fee_payment_allocations add column refund_id uuid;
alter table public.student_fee_payment_allocations add constraint fk_student_fee_payment_allocations_refund
  foreign key (institute_id, refund_id) references public.student_fee_refunds(institute_id, id) on delete restrict;

create index idx_student_fee_adjustments_agreement_date on public.student_fee_adjustments(institute_id, fee_agreement_id, effective_date);
create index idx_student_fee_adjustments_reversal on public.student_fee_adjustments(institute_id, reverses_adjustment_id);
create index idx_student_fee_refunds_payment on public.student_fee_refunds(institute_id, payment_id);
create index idx_student_fee_refunds_agreement_date on public.student_fee_refunds(institute_id, fee_agreement_id, refund_date);
create index idx_student_fee_refunds_branch_date on public.student_fee_refunds(institute_id, branch_id, refund_date);
create index idx_student_fee_payment_allocations_refund on public.student_fee_payment_allocations(institute_id, refund_id);

create or replace function private.prevent_student_fee_adjustment_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'ADJUSTMENT_HISTORY_IMMUTABLE';
end; $$;
create trigger trg_prevent_student_fee_adjustment_mutation before update or delete on public.student_fee_adjustments for each row execute function private.prevent_student_fee_adjustment_mutation();

create or replace function private.prevent_student_fee_refund_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'REFUND_HISTORY_IMMUTABLE';
end; $$;
create trigger trg_prevent_student_fee_refund_mutation before update or delete on public.student_fee_refunds for each row execute function private.prevent_student_fee_refund_mutation();

create or replace function private.can_access_student_fee_finance(p_institute_id uuid, p_agreement_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.student_fee_agreements a
    join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
    where a.institute_id=p_institute_id and a.id=p_agreement_id
      and (private.has_institute_permission(p_institute_id,'student.fees.read') or private.has_institute_permission(p_institute_id,'student.fees.manage'))
      and (private.actor_has_all_branch_access(p_institute_id) or private.has_branch_access(p_institute_id,e.branch_id)
           or exists (select 1 from public.student_fee_refunds r where r.institute_id=p_institute_id and r.fee_agreement_id=p_agreement_id and private.has_branch_access(p_institute_id,r.branch_id)))
  );
$$;
revoke all on function private.can_access_student_fee_finance(uuid,uuid) from public, anon, authenticated;
grant execute on function private.can_access_student_fee_finance(uuid,uuid) to authenticated, service_role;

alter table public.student_fee_adjustments enable row level security;
alter table public.student_fee_refunds enable row level security;
create policy student_fee_adjustments_select on public.student_fee_adjustments for select to authenticated using (private.can_access_student_fee_finance(institute_id, fee_agreement_id));
create policy student_fee_refunds_select on public.student_fee_refunds for select to authenticated using (private.can_access_student_fee_finance(institute_id, fee_agreement_id));
grant select on public.student_fee_adjustments, public.student_fee_refunds to authenticated;
revoke insert, update, delete on public.student_fee_adjustments, public.student_fee_refunds from authenticated;

create or replace function private.assert_manage_student_fee_finance(p_institute_id uuid, p_agreement_id uuid, p_branch_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_branch uuid;
begin
  v_member := private.current_institute_member_id(p_institute_id);
  if not private.has_institute_permission(p_institute_id,'student.fees.manage') then raise exception 'STUDENT_ACCESS_DENIED'; end if;
  select e.branch_id into v_branch
    from public.student_fee_agreements a join public.student_enrollments e on e.institute_id=a.institute_id and e.id=a.enrollment_id
    where a.institute_id=p_institute_id and a.id=p_agreement_id for update;
  if not found then raise exception 'FEE_AGREEMENT_NOT_FOUND'; end if;
  if not private.actor_has_all_branch_access(p_institute_id) and (not private.has_branch_access(p_institute_id,v_branch) or (p_branch_id is not null and not private.has_branch_access(p_institute_id,p_branch_id))) then raise exception 'BRANCH_ACCESS_DENIED'; end if;
  if p_branch_id is not null and not exists(select 1 from public.institute_branches where institute_id=p_institute_id and id=p_branch_id and status='active') then raise exception 'BRANCH_NOT_ACTIVE'; end if;
  return v_member;
end; $$;
revoke all on function private.assert_manage_student_fee_finance(uuid,uuid,uuid) from public, anon, authenticated;

-- Replace an effective schedule while retaining the old rows and re-homing effective
-- allocations through append-only reversal/allocation entries.
create or replace function private.rebuild_student_fee_schedule(p_institute_id uuid, p_agreement_id uuid, p_schedule jsonb, p_member_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_item jsonb; v_old record; v_new record; v_num integer:=0; v_insert_num integer:=0; v_sum numeric(14,2):=0; v_total numeric(14,2):=0; v_move numeric(14,2); v_take numeric(14,2); v_replacement uuid; v_first uuid;
begin
  if jsonb_typeof(p_schedule) <> 'array' then raise exception 'INVALID_INSTALLMENT_SCHEDULE'; end if;
  for v_item in select value from jsonb_array_elements(p_schedule) loop
    v_num:=v_num+1; v_sum:=v_sum+round((v_item->>'amount')::numeric,2);
    if coalesce((v_item->>'amount')::numeric,0)<=0 or round((v_item->>'amount')::numeric,2)<>(v_item->>'amount')::numeric or nullif(v_item->>'due_date','') is null then raise exception 'INVALID_INSTALLMENT'; end if;
  end loop;
  select round(a.agreed_amount + coalesce((select sum(case when x.direction='increase' then x.amount else -x.amount end) from public.student_fee_adjustments x where x.institute_id=p_institute_id and x.fee_agreement_id=p_agreement_id),0),2) into v_total from public.student_fee_agreements a where a.institute_id=p_institute_id and a.id=p_agreement_id;
  if round(v_sum,2)<>round(v_total,2) then raise exception 'INSTALLMENTS_DO_NOT_RECONCILE'; end if;
  for v_old in select * from public.student_fee_installments where institute_id=p_institute_id and fee_agreement_id=p_agreement_id and superseded_at is null order by installment_number for update loop
    update public.student_fee_installments set superseded_at=now(), reschedule_reason=p_reason where institute_id=p_institute_id and id=v_old.id;
  end loop;
  for v_item in select value from jsonb_array_elements(p_schedule) loop
    v_insert_num:=v_insert_num+1;
    insert into public.student_fee_installments(institute_id,fee_agreement_id,installment_number,name,amount,due_date,created_by,reschedule_reason)
      values(p_institute_id,p_agreement_id,v_insert_num,nullif(v_item->>'name',''),round((v_item->>'amount')::numeric,2),(v_item->>'due_date')::date,p_member_id,p_reason) returning id into v_replacement;
    if v_first is null then v_first:=v_replacement; end if;
  end loop;
  -- Reverse each effective allocation from the superseded schedule, then allocate
  -- the same payment amount against the replacement schedule where capacity remains.
  for v_old in
    select x.id,x.payment_id,x.installment_id,x.amount-coalesce((select sum(r.amount) from public.student_fee_payment_allocations r where r.institute_id=p_institute_id and r.reverses_allocation_id=x.id),0) net_amount
    from public.student_fee_payment_allocations x join public.student_fee_installments i on i.institute_id=x.institute_id and i.id=x.installment_id
    where x.institute_id=p_institute_id and x.entry_type='allocation' and i.fee_agreement_id=p_agreement_id and i.superseded_at is not null and x.amount-coalesce((select sum(r.amount) from public.student_fee_payment_allocations r where r.institute_id=p_institute_id and r.reverses_allocation_id=x.id),0)>0
    order by x.created_at,x.id for update loop
    insert into public.student_fee_payment_allocations(institute_id,fee_agreement_id,payment_id,installment_id,amount,entry_type,reverses_allocation_id,reason,allocated_by)
      values(p_institute_id,p_agreement_id,v_old.payment_id,v_old.installment_id,v_old.net_amount,'reversal',v_old.id,p_reason,p_member_id);
    v_move:=v_old.net_amount;
    for v_new in select i.id,i.amount-coalesce((select sum(case when x.entry_type='allocation' then x.amount else -x.amount end) from public.student_fee_payment_allocations x where x.institute_id=p_institute_id and x.installment_id=i.id),0) remaining from public.student_fee_installments i where i.institute_id=p_institute_id and i.fee_agreement_id=p_agreement_id and i.superseded_at is null order by i.installment_number for update loop
      exit when v_move<=0; v_take:=least(v_move,greatest(v_new.remaining,0)); if v_take>0 then insert into public.student_fee_payment_allocations(institute_id,fee_agreement_id,payment_id,installment_id,amount,reason,allocated_by) values(p_institute_id,p_agreement_id,v_old.payment_id,v_new.id,v_take,p_reason,p_member_id); v_move:=v_move-v_take; end if;
    end loop;
  end loop;
  return jsonb_build_object('fee_agreement_id',p_agreement_id,'installment_count',v_num,'amount',v_sum);
end; $$;

create or replace function public.record_student_fee_adjustment(p_institute_id uuid,p_fee_agreement_id uuid,p_adjustment_type text,p_direction text,p_amount numeric,p_reason text,p_effective_date date default current_date,p_idempotency_key text default null,p_reverses_adjustment_id uuid default null,p_installments jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_existing public.student_fee_adjustments%rowtype; v_row public.student_fee_adjustments%rowtype; v_total numeric(14,2); v_schedule jsonb:=coalesce(p_installments,'[]'::jsonb); v_old_total numeric(14,2); v_idx integer:=0; v_count integer; v_sum numeric(14,2):=0; v_item jsonb; v_out jsonb:='[]'::jsonb; v_amount numeric(14,2);
begin
  v_member:=private.assert_manage_student_fee_finance(p_institute_id,p_fee_agreement_id);
  if p_idempotency_key is null or btrim(p_idempotency_key)='' then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;
  if p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount then raise exception 'INVALID_ADJUSTMENT_AMOUNT'; end if;
  if p_adjustment_type not in ('additional_charge','discount','scholarship','concession','correction','other') or p_direction not in ('increase','decrease') or nullif(btrim(p_reason),'') is null then raise exception 'INVALID_ADJUSTMENT'; end if;
  select * into v_existing from public.student_fee_adjustments where institute_id=p_institute_id and idempotency_key=btrim(p_idempotency_key) for update;
  if found then if v_existing.fee_agreement_id<>p_fee_agreement_id or v_existing.amount<>p_amount or v_existing.direction<>p_direction then raise exception 'IDEMPOTENCY_KEY_REUSE'; end if; return jsonb_build_object('adjustment',to_jsonb(v_existing),'replayed',true); end if;
  if p_reverses_adjustment_id is not null then
    perform 1 from public.student_fee_adjustments where institute_id=p_institute_id and id=p_reverses_adjustment_id and fee_agreement_id=p_fee_agreement_id and direction<>p_direction for update;
    if not found then raise exception 'INVALID_ADJUSTMENT_REVERSAL'; end if;
    if p_amount > (select amount-coalesce((select sum(r.amount) from public.student_fee_adjustments r where r.institute_id=p_institute_id and r.reverses_adjustment_id=p_reverses_adjustment_id),0) from public.student_fee_adjustments where institute_id=p_institute_id and id=p_reverses_adjustment_id) then raise exception 'ADJUSTMENT_REVERSAL_EXCEEDS_ORIGINAL'; end if;
  end if;
  select round(a.agreed_amount+coalesce((select sum(case when x.direction='increase' then x.amount else -x.amount end) from public.student_fee_adjustments x where x.institute_id=p_institute_id and x.fee_agreement_id=p_fee_agreement_id),0)+case when p_direction='increase' then p_amount else -p_amount end,2) into v_total from public.student_fee_agreements a where a.institute_id=p_institute_id and a.id=p_fee_agreement_id;
  if v_total<0 then raise exception 'NEGATIVE_EFFECTIVE_FEE'; end if;
  insert into public.student_fee_adjustments(institute_id,fee_agreement_id,adjustment_type,direction,amount,reason,reverses_adjustment_id,effective_date,idempotency_key,created_by) values(p_institute_id,p_fee_agreement_id,p_adjustment_type,p_direction,round(p_amount,2),btrim(p_reason),p_reverses_adjustment_id,p_effective_date,btrim(p_idempotency_key),v_member) returning * into v_row;
  if p_installments is null then
    select coalesce(sum(amount),0) into v_old_total from public.student_fee_installments where institute_id=p_institute_id and fee_agreement_id=p_fee_agreement_id and superseded_at is null;
    select count(*) into v_count from public.student_fee_installments where institute_id=p_institute_id and fee_agreement_id=p_fee_agreement_id and superseded_at is null;
    if v_total>0 and v_count=0 then v_schedule:=jsonb_build_array(jsonb_build_object('amount',v_total,'due_date',current_date,'name','Adjusted fee obligation'));
    elsif v_total=0 then v_schedule:='[]'::jsonb;
    else
      for v_item in select jsonb_build_object('amount',amount,'due_date',due_date,'name',name) from public.student_fee_installments where institute_id=p_institute_id and fee_agreement_id=p_fee_agreement_id and superseded_at is null order by installment_number loop v_idx:=v_idx+1; v_amount:=case when v_idx=v_count then v_total-v_sum else round((v_item->>'amount')::numeric/v_old_total*v_total,2) end; if v_amount>0 then v_out:=v_out||jsonb_build_array(jsonb_build_object('amount',v_amount,'due_date',v_item->>'due_date','name',v_item->>'name')); v_sum:=v_sum+v_amount; end if; end loop; v_schedule:=v_out;
    end if;
  end if;
  return jsonb_build_object('adjustment',to_jsonb(v_row),'schedule',private.rebuild_student_fee_schedule(p_institute_id,p_fee_agreement_id,v_schedule,v_member,'Fee adjustment: '||btrim(p_reason)),'replayed',false);
end; $$;

create or replace function public.reschedule_student_fee_installments(p_institute_id uuid,p_fee_agreement_id uuid,p_installments jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_member uuid;
begin
  v_member:=private.assert_manage_student_fee_finance(p_institute_id,p_fee_agreement_id);
  if jsonb_typeof(p_installments)<>'array' or jsonb_array_length(p_installments)=0 or nullif(btrim(p_reason),'') is null then raise exception 'INVALID_INSTALLMENT_SCHEDULE'; end if;
  return private.rebuild_student_fee_schedule(p_institute_id,p_fee_agreement_id,p_installments,v_member,btrim(p_reason));
end; $$;

create or replace function public.record_student_fee_refund(p_institute_id uuid,p_payment_id uuid,p_branch_id uuid,p_amount numeric,p_refund_method text,p_refund_date date default current_date,p_transaction_reference text default null,p_reason text default null,p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_payment public.student_fee_payments%rowtype; v_refund public.student_fee_refunds%rowtype; v_existing public.student_fee_refunds%rowtype; v_member uuid; v_remaining numeric(14,2); v_move numeric(14,2); v_alloc record; v_take numeric(14,2);
begin
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  v_member:=private.assert_manage_student_fee_finance(p_institute_id,v_payment.fee_agreement_id,p_branch_id);
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id for update;
  if p_idempotency_key is null or btrim(p_idempotency_key)='' then raise exception 'IDEMPOTENCY_KEY_REQUIRED'; end if;
  if p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount or p_refund_method not in ('cash','upi','bank_transfer','cheque','card','other') or nullif(btrim(p_reason),'') is null then raise exception 'INVALID_REFUND'; end if;
  if v_payment.status<>'recorded' then raise exception 'PAYMENT_NOT_REFUNDABLE'; end if;
  select * into v_existing from public.student_fee_refunds where institute_id=p_institute_id and idempotency_key=btrim(p_idempotency_key) for update;
  if found then if v_existing.payment_id<>p_payment_id or v_existing.amount<>p_amount then raise exception 'IDEMPOTENCY_KEY_REUSE'; end if; return jsonb_build_object('refund',to_jsonb(v_existing),'replayed',true); end if;
  select v_payment.amount-coalesce(sum(amount),0) into v_remaining from public.student_fee_refunds where institute_id=p_institute_id and payment_id=p_payment_id;
  if p_amount>v_remaining then raise exception 'REFUND_EXCEEDS_REMAINING'; end if;
  insert into public.student_fee_refunds(institute_id,fee_agreement_id,payment_id,branch_id,refund_code,amount,refund_method,transaction_reference,refund_date,reason,idempotency_key,recorded_by) values(p_institute_id,v_payment.fee_agreement_id,p_payment_id,p_branch_id,'REF-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),round(p_amount,2),p_refund_method,nullif(btrim(p_transaction_reference),''),p_refund_date,btrim(p_reason),btrim(p_idempotency_key),v_member) returning * into v_refund;
  v_move:=p_amount;
  for v_alloc in select x.id,x.installment_id,x.amount-coalesce((select sum(r.amount) from public.student_fee_payment_allocations r where r.institute_id=p_institute_id and r.reverses_allocation_id=x.id),0) net_amount from public.student_fee_payment_allocations x where x.institute_id=p_institute_id and x.payment_id=p_payment_id and x.entry_type='allocation' and x.amount-coalesce((select sum(r.amount) from public.student_fee_payment_allocations r where r.institute_id=p_institute_id and r.reverses_allocation_id=x.id),0)>0 order by x.created_at,x.id for update loop
    exit when v_move<=0; v_take:=least(v_move,v_alloc.net_amount); insert into public.student_fee_payment_allocations(institute_id,fee_agreement_id,payment_id,installment_id,amount,entry_type,reverses_allocation_id,refund_id,reason,allocated_by) values(p_institute_id,v_payment.fee_agreement_id,p_payment_id,v_alloc.installment_id,v_take,'reversal',v_alloc.id,v_refund.id,'Refund '||v_refund.refund_code,v_member); v_move:=v_move-v_take;
  end loop;
  return jsonb_build_object('refund',to_jsonb(v_refund),'reversed_allocations',p_amount-v_move,'replayed',false);
end; $$;

create or replace function public.void_student_fee_payment(p_institute_id uuid,p_payment_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_payment public.student_fee_payments%rowtype; v_member uuid; v_alloc record;
begin
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  v_member:=private.assert_manage_student_fee_finance(p_institute_id,v_payment.fee_agreement_id,v_payment.branch_id);
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=p_payment_id for update;
  if nullif(btrim(p_reason),'') is null then raise exception 'VOID_REASON_REQUIRED'; end if;
  if v_payment.status='voided' then return jsonb_build_object('payment',to_jsonb(v_payment),'replayed',true); end if;
  if v_payment.status not in ('pending','recorded') then raise exception 'PAYMENT_NOT_VOIDABLE'; end if;
  if exists(select 1 from public.student_fee_refunds where institute_id=p_institute_id and payment_id=p_payment_id) then raise exception 'PAYMENT_HAS_REFUNDS'; end if;
  for v_alloc in select x.id,x.installment_id,x.amount-coalesce((select sum(r.amount) from public.student_fee_payment_allocations r where r.institute_id=p_institute_id and r.reverses_allocation_id=x.id),0) net_amount from public.student_fee_payment_allocations x where x.institute_id=p_institute_id and x.payment_id=p_payment_id and x.entry_type='allocation' and x.amount-coalesce((select sum(r.amount) from public.student_fee_payment_allocations r where r.institute_id=p_institute_id and r.reverses_allocation_id=x.id),0)>0 for update loop
    insert into public.student_fee_payment_allocations(institute_id,fee_agreement_id,payment_id,installment_id,amount,entry_type,reverses_allocation_id,reason,allocated_by) values(p_institute_id,v_payment.fee_agreement_id,p_payment_id,v_alloc.installment_id,v_alloc.net_amount,'reversal',v_alloc.id,btrim(p_reason),v_member);
  end loop;
  update public.student_fee_payments set status='voided',voided_by=v_member,voided_at=now(),void_reason=btrim(p_reason) where institute_id=p_institute_id and id=p_payment_id returning * into v_payment;
  update public.student_fee_receipts set voided_at=now(),void_reason=btrim(p_reason) where institute_id=p_institute_id and payment_id=p_payment_id and voided_at is null;
  return jsonb_build_object('payment',to_jsonb(v_payment),'replayed',false);
end; $$;

create or replace function public.reverse_student_fee_allocation(p_institute_id uuid,p_allocation_id uuid,p_amount numeric,p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_alloc public.student_fee_payment_allocations%rowtype; v_payment public.student_fee_payments%rowtype; v_member uuid; v_remaining numeric(14,2);
begin
  select * into v_alloc from public.student_fee_payment_allocations where institute_id=p_institute_id and id=p_allocation_id and entry_type='allocation';
  if not found then raise exception 'ALLOCATION_NOT_FOUND'; end if;
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=v_alloc.payment_id;
  v_member:=private.assert_manage_student_fee_finance(p_institute_id,v_alloc.fee_agreement_id,v_payment.branch_id);
  select * into v_alloc from public.student_fee_payment_allocations where institute_id=p_institute_id and id=p_allocation_id and entry_type='allocation' for update;
  select * into v_payment from public.student_fee_payments where institute_id=p_institute_id and id=v_alloc.payment_id for update;
  if v_payment.status<>'recorded' or p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount or nullif(btrim(p_reason),'') is null then raise exception 'INVALID_ALLOCATION_REVERSAL'; end if;
  select v_alloc.amount-coalesce(sum(amount),0) into v_remaining from public.student_fee_payment_allocations where institute_id=p_institute_id and reverses_allocation_id=p_allocation_id;
  if p_amount>v_remaining then raise exception 'ALLOCATION_REVERSAL_EXCEEDS_ORIGINAL'; end if;
  insert into public.student_fee_payment_allocations(institute_id,fee_agreement_id,payment_id,installment_id,amount,entry_type,reverses_allocation_id,reason,allocated_by) values(p_institute_id,v_alloc.fee_agreement_id,v_alloc.payment_id,v_alloc.installment_id,p_amount,'reversal',v_alloc.id,btrim(p_reason),v_member);
  return jsonb_build_object('allocation_id',p_allocation_id,'reversed_amount',p_amount);
end; $$;

revoke all on function public.record_student_fee_adjustment(uuid,uuid,text,text,numeric,text,date,text,uuid,jsonb) from public, anon;
revoke all on function public.reschedule_student_fee_installments(uuid,uuid,jsonb,text) from public, anon;
revoke all on function public.record_student_fee_refund(uuid,uuid,uuid,numeric,text,date,text,text,text) from public, anon;
revoke all on function public.void_student_fee_payment(uuid,uuid,text) from public, anon;
revoke all on function public.reverse_student_fee_allocation(uuid,uuid,numeric,text) from public, anon;
grant execute on function public.record_student_fee_adjustment(uuid,uuid,text,text,numeric,text,date,text,uuid,jsonb) to authenticated;
grant execute on function public.reschedule_student_fee_installments(uuid,uuid,jsonb,text) to authenticated;
grant execute on function public.record_student_fee_refund(uuid,uuid,uuid,numeric,text,date,text,text,text) to authenticated;
grant execute on function public.void_student_fee_payment(uuid,uuid,text) to authenticated;
grant execute on function public.reverse_student_fee_allocation(uuid,uuid,numeric,text) to authenticated;
