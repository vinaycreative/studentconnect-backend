begin;

insert into public.institute_permissions (key, module, description)
values ('communication.credits.purchase','communication','Purchase prepaid communication credits'), ('communication.credits.read','communication','View prepaid communication credit purchases')
on conflict (key) do nothing;
insert into public.institute_role_permissions (institute_id,role_id,permission_id)
select r.institute_id,r.id,p.id from public.institute_roles r cross join public.institute_permissions p
where r.system_key='administrator' and p.key in ('communication.credits.purchase','communication.credits.read') on conflict do nothing;

create table public.communication_credit_purchases (
 id uuid primary key default gen_random_uuid(), institute_id uuid not null references public.institutes(id) on delete restrict,
 initiated_by_member_id uuid not null, purchase_reference text not null unique,
 requested_credit_micro_paise bigint not null, tax_micro_paise bigint not null default 0, fee_micro_paise bigint not null default 0, payable_micro_paise bigint not null,
 requested_credit_paise bigint not null, tax_paise bigint not null default 0, fee_paise bigint not null default 0, payable_paise bigint not null,
 currency text not null default 'INR', gateway text not null default 'razorpay', gateway_environment text not null check (gateway_environment in ('test','live')),
 gateway_account_scope text not null, gateway_order_id text, gateway_payment_id text,
 purchase_status text not null default 'initializing' check (purchase_status in ('initializing','order_creating','pending','reconciliation_required','paid','failed','financial_exception')),
 payment_status text not null default 'pending' check (payment_status in ('pending','authorized','captured','failed','refunded','disputed')),
 funding_status text not null default 'not_funded' check (funding_status in ('not_funded','funded')),
 idempotency_key text not null, request_fingerprint text not null, provider_receipt text not null unique,
 provider_order_created_at timestamptz, payment_verified_at timestamptz, credit_funded_at timestamptz, ledger_entry_id uuid,
 reconciliation_reason text, verification_metadata jsonb not null default '{}'::jsonb, refund_dispute_evidence jsonb not null default '[]'::jsonb,
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 constraint uq_communication_credit_purchase_tenant_id unique(institute_id,id),
 constraint fk_communication_credit_purchase_member foreign key(institute_id,initiated_by_member_id) references public.institute_members(institute_id,id) on delete restrict,
 constraint uq_communication_credit_purchase_idempotency unique(institute_id,gateway_environment,idempotency_key),
 constraint chk_communication_credit_purchase_amounts check (
  requested_credit_micro_paise>0 and tax_micro_paise>=0 and fee_micro_paise>=0 and payable_micro_paise=requested_credit_micro_paise+tax_micro_paise+fee_micro_paise
  and requested_credit_paise>0 and tax_paise>=0 and fee_paise>=0 and payable_paise=requested_credit_paise+tax_paise+fee_paise
  and requested_credit_micro_paise=requested_credit_paise*1000000 and tax_micro_paise=tax_paise*1000000
  and fee_micro_paise=fee_paise*1000000 and payable_micro_paise=payable_paise*1000000 and payable_paise<=9007199254740991),
 constraint chk_communication_credit_purchase_currency check(currency='INR'),
 constraint chk_communication_credit_purchase_scope check(gateway_account_scope ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
 constraint chk_communication_credit_purchase_idempotency check(idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'),
 constraint chk_communication_credit_purchase_receipt check(length(provider_receipt) between 1 and 40),
 constraint chk_communication_credit_purchase_provider_ids check((gateway_order_id is null or gateway_order_id ~ '^order_[A-Za-z0-9]+$') and (gateway_payment_id is null or gateway_payment_id ~ '^pay_[A-Za-z0-9]+$')),
 constraint chk_communication_credit_purchase_metadata check(jsonb_typeof(verification_metadata)='object' and octet_length(verification_metadata::text)<=8192 and jsonb_typeof(refund_dispute_evidence)='array' and octet_length(refund_dispute_evidence::text)<=32768),
 constraint fk_communication_credit_purchase_ledger foreign key(institute_id,ledger_entry_id) references public.communication_credit_ledger(institute_id,id) on delete restrict
);
create unique index uq_communication_credit_purchase_gateway_order on public.communication_credit_purchases(gateway_account_scope,gateway_environment,gateway_order_id) where gateway_order_id is not null;
create unique index uq_communication_credit_purchase_gateway_payment on public.communication_credit_purchases(gateway_account_scope,gateway_environment,gateway_payment_id) where gateway_payment_id is not null;
create index idx_communication_credit_purchase_history on public.communication_credit_purchases(institute_id,created_at desc,id desc);
create index idx_communication_credit_purchase_reconciliation on public.communication_credit_purchases(updated_at) where purchase_status='reconciliation_required';
create trigger trg_communication_credit_purchase_updated_at before update on public.communication_credit_purchases for each row execute function private.set_updated_at();

alter table public.communication_credit_ledger add column credit_purchase_id uuid;
alter table public.communication_credit_ledger drop constraint chk_communication_credit_ledger_type;
alter table public.communication_credit_ledger add constraint chk_communication_credit_ledger_type check(transaction_type in ('verified_funding','test_funding','verified_test_purchase','reservation','settlement','release','adjustment','compensating_adjustment'));
alter table public.communication_credit_ledger drop constraint chk_communication_credit_ledger_semantics;
alter table public.communication_credit_ledger add constraint chk_communication_credit_ledger_semantics check (
 (transaction_type in ('verified_funding','test_funding','verified_test_purchase') and amount_micro_paise>0 and available_balance_delta_micro_paise=amount_micro_paise and reserved_balance_delta_micro_paise=0 and ((transaction_type in ('test_funding','verified_test_purchase'))=is_test))
 or (transaction_type='reservation' and amount_micro_paise>0 and available_balance_delta_micro_paise=-amount_micro_paise and reserved_balance_delta_micro_paise=amount_micro_paise and reservation_id is not null)
 or (transaction_type='settlement' and amount_micro_paise>=0 and available_balance_delta_micro_paise>=0 and reserved_balance_delta_micro_paise<0 and available_balance_delta_micro_paise+reserved_balance_delta_micro_paise=-amount_micro_paise and reservation_id is not null)
 or (transaction_type='release' and amount_micro_paise=0 and available_balance_delta_micro_paise>0 and reserved_balance_delta_micro_paise<0 and available_balance_delta_micro_paise=-reserved_balance_delta_micro_paise and reservation_id is not null)
 or (transaction_type in ('adjustment','compensating_adjustment') and amount_micro_paise>0));
alter table public.communication_credit_ledger add constraint fk_communication_credit_ledger_purchase foreign key(institute_id,credit_purchase_id) references public.communication_credit_purchases(institute_id,id) on delete restrict;
create unique index uq_communication_credit_ledger_purchase on public.communication_credit_ledger(credit_purchase_id) where credit_purchase_id is not null;

create table public.communication_credit_payment_events (
 id uuid primary key default gen_random_uuid(), gateway text not null default 'razorpay', gateway_environment text not null check(gateway_environment in ('test','live')),
 gateway_account_scope text not null, gateway_event_id text not null, event_type text not null, gateway_order_id text, gateway_payment_id text,
 institute_id uuid, purchase_id uuid, safe_evidence jsonb not null, processed_at timestamptz, processing_error text, received_at timestamptz not null default clock_timestamp(),
 constraint uq_communication_credit_payment_event unique(gateway_account_scope,gateway_environment,gateway_event_id),
 constraint fk_communication_credit_payment_event_purchase foreign key(institute_id,purchase_id) references public.communication_credit_purchases(institute_id,id) on delete restrict,
 constraint chk_communication_credit_payment_event_type check(event_type in ('payment.authorized','payment.captured','payment.failed','order.paid','refund.created','refund.processed','refund.failed','payment.dispute.created','payment.dispute.won','payment.dispute.lost','payment.dispute.closed')),
 constraint chk_communication_credit_payment_event_evidence check(jsonb_typeof(safe_evidence)='object' and octet_length(safe_evidence::text)<=8192));
create index idx_communication_credit_payment_event_pending on public.communication_credit_payment_events(received_at) where processed_at is null;
create index idx_communication_credit_payment_event_purchase on public.communication_credit_payment_events(purchase_id,received_at desc) where purchase_id is not null;
alter table public.communication_credit_purchases enable row level security;
alter table public.communication_credit_payment_events enable row level security;
revoke all on public.communication_credit_purchases,public.communication_credit_payment_events from public,anon,authenticated,service_role;
grant select on public.communication_credit_purchases,public.communication_credit_payment_events to service_role;
grant insert,select on public.communication_credit_payment_events to service_role;

create or replace function public.service_create_communication_credit_purchase(p_institute_id uuid,p_member_id uuid,p_environment text,p_account_scope text,p_credit_micro_paise bigint,p_tax_micro_paise bigint,p_fee_micro_paise bigint,p_credit_paise bigint,p_tax_paise bigint,p_fee_paise bigint,p_idempotency_key text,p_fingerprint text,p_receipt text)
returns public.communication_credit_purchases language plpgsql security definer set search_path='' as $$
declare v public.communication_credit_purchases%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 if p_environment not in ('test','live') or p_account_scope !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$' or p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$' or p_fingerprint !~ '^[a-f0-9]{64}$' or p_receipt !~ '^sc[a-f0-9]{32}$' then raise exception 'COMMUNICATION_PURCHASE_INPUT_INVALID' using errcode='22023'; end if;
 if not exists(select 1 from public.institutes where id=p_institute_id and status='active') then raise exception 'INSTITUTE_UNAVAILABLE' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('communication-credit-purchase:'||p_institute_id::text||':'||p_environment||':'||p_idempotency_key,0));
 select * into v from public.communication_credit_purchases where institute_id=p_institute_id and gateway_environment=p_environment and idempotency_key=p_idempotency_key for update;
 if found then if v.request_fingerprint<>p_fingerprint then raise exception 'COMMUNICATION_PURCHASE_IDEMPOTENCY_CONFLICT' using errcode='P0001'; end if; return v; end if;
 insert into public.communication_credit_purchases(institute_id,initiated_by_member_id,purchase_reference,requested_credit_micro_paise,tax_micro_paise,fee_micro_paise,payable_micro_paise,requested_credit_paise,tax_paise,fee_paise,payable_paise,gateway_environment,gateway_account_scope,idempotency_key,request_fingerprint,provider_receipt)
 values(p_institute_id,p_member_id,'CC-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16)),p_credit_micro_paise,p_tax_micro_paise,p_fee_micro_paise,p_credit_micro_paise+p_tax_micro_paise+p_fee_micro_paise,p_credit_paise,p_tax_paise,p_fee_paise,p_credit_paise+p_tax_paise+p_fee_paise,p_environment,p_account_scope,p_idempotency_key,p_fingerprint,p_receipt) returning * into v;
 return v;
end; $$;
revoke all on function public.service_create_communication_credit_purchase(uuid,uuid,text,text,bigint,bigint,bigint,bigint,bigint,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.service_create_communication_credit_purchase(uuid,uuid,text,text,bigint,bigint,bigint,bigint,bigint,bigint,text,text,text) to service_role;

create or replace function public.service_attach_communication_credit_order(p_purchase_id uuid,p_order_id text)
returns public.communication_credit_purchases language plpgsql security definer set search_path='' as $$ declare v public.communication_credit_purchases%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 if p_order_id !~ '^order_[A-Za-z0-9]+$' then raise exception 'COMMUNICATION_PURCHASE_ORDER_INVALID' using errcode='22023'; end if;
 select * into v from public.communication_credit_purchases where id=p_purchase_id for update; if not found then raise exception 'COMMUNICATION_PURCHASE_NOT_FOUND' using errcode='P0002'; end if;
 if v.gateway_order_id is not null and v.gateway_order_id<>p_order_id then raise exception 'COMMUNICATION_PURCHASE_ORDER_CONFLICT' using errcode='P0001'; end if;
 update public.communication_credit_purchases set gateway_order_id=p_order_id,purchase_status='pending',provider_order_created_at=coalesce(provider_order_created_at,clock_timestamp()),reconciliation_reason=null where id=p_purchase_id returning * into v; return v;
end; $$;
revoke all on function public.service_attach_communication_credit_order(uuid,text) from public,anon,authenticated;
grant execute on function public.service_attach_communication_credit_order(uuid,text) to service_role;

create or replace function public.service_claim_communication_credit_order_creation(p_purchase_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$ declare v_count integer;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 update public.communication_credit_purchases set purchase_status='order_creating' where id=p_purchase_id and purchase_status='initializing' and gateway_order_id is null;
 get diagnostics v_count=row_count; return v_count=1;
end; $$;
revoke all on function public.service_claim_communication_credit_order_creation(uuid) from public,anon,authenticated;
grant execute on function public.service_claim_communication_credit_order_creation(uuid) to service_role;

create or replace function public.service_complete_communication_credit_purchase(p_purchase_id uuid,p_payment_id text,p_is_test boolean,p_verified_metadata jsonb)
returns public.communication_credit_purchases language plpgsql security definer set search_path='' as $$
declare v public.communication_credit_purchases%rowtype; l public.communication_credit_ledger%rowtype; v_type text;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 if p_payment_id !~ '^pay_[A-Za-z0-9]+$' or jsonb_typeof(p_verified_metadata)<>'object' or octet_length(p_verified_metadata::text)>8192 then raise exception 'COMMUNICATION_PURCHASE_VERIFICATION_INVALID' using errcode='22023'; end if;
 select * into v from public.communication_credit_purchases where id=p_purchase_id for update; if not found then raise exception 'COMMUNICATION_PURCHASE_NOT_FOUND' using errcode='P0002'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('communication-credit:'||v.institute_id::text||':'||p_is_test::text,0));
 if (v.gateway_environment='test')<>p_is_test or v.gateway_order_id is null then raise exception 'COMMUNICATION_PURCHASE_ENVIRONMENT_OR_ORDER_INVALID' using errcode='23514'; end if;
 if v.funding_status='funded' then if v.gateway_payment_id<>p_payment_id then raise exception 'COMMUNICATION_PURCHASE_PAYMENT_CONFLICT' using errcode='P0001'; end if; return v; end if;
 if v.payable_paise::numeric<>(p_verified_metadata->>'amount_paise')::numeric or v.currency<>(p_verified_metadata->>'currency') or p_verified_metadata->>'status'<>'captured' or p_verified_metadata->>'order_id'<>v.gateway_order_id then raise exception 'COMMUNICATION_PURCHASE_PAYMENT_MISMATCH' using errcode='23514'; end if;
 v_type:=case when p_is_test then 'verified_test_purchase' else 'verified_funding' end;
 insert into public.communication_credit_ledger(institute_id,transaction_type,amount_micro_paise,available_balance_delta_micro_paise,reserved_balance_delta_micro_paise,credit_purchase_id,idempotency_key,reason,evidence_reference,is_test)
 values(v.institute_id,v_type,v.requested_credit_micro_paise,v.requested_credit_micro_paise,0,v.id,'communication-purchase:'||v.id::text,'Razorpay communication credit purchase',left(p_payment_id,100),p_is_test) on conflict(credit_purchase_id) where credit_purchase_id is not null do nothing;
 select * into l from public.communication_credit_ledger where credit_purchase_id=v.id; if not found or l.amount_micro_paise<>v.requested_credit_micro_paise or l.is_test<>p_is_test then raise exception 'COMMUNICATION_PURCHASE_FUNDING_CONFLICT' using errcode='P0001'; end if;
 update public.communication_credit_purchases set gateway_payment_id=p_payment_id,purchase_status='paid',payment_status='captured',funding_status='funded',ledger_entry_id=l.id,payment_verified_at=clock_timestamp(),credit_funded_at=clock_timestamp(),verification_metadata=p_verified_metadata,reconciliation_reason=null where id=v.id returning * into v;
 perform private.enqueue_shared_outbox_event(v.institute_id,'communication.purchase_confirmed','credit_purchase',v.id,1,jsonb_build_object('source','system'),'communication.purchase-confirmed:'||v.id::text,null); return v;
end; $$;
revoke all on function public.service_complete_communication_credit_purchase(uuid,text,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.service_complete_communication_credit_purchase(uuid,text,boolean,jsonb) to service_role;

create or replace function public.service_mark_communication_credit_purchase(p_purchase_id uuid,p_purchase_status text,p_payment_status text,p_reason text)
returns public.communication_credit_purchases language plpgsql security definer set search_path='' as $$ declare v public.communication_credit_purchases%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 if p_purchase_status not in ('pending','reconciliation_required','failed','financial_exception') or p_payment_status not in ('pending','authorized','failed','refunded','disputed') or length(coalesce(p_reason,''))>300 then raise exception 'COMMUNICATION_PURCHASE_STATUS_INVALID' using errcode='22023'; end if;
 update public.communication_credit_purchases set purchase_status=p_purchase_status,payment_status=p_payment_status,reconciliation_reason=nullif(p_reason,'') where id=p_purchase_id and funding_status='not_funded' returning * into v;
 if not found then select * into v from public.communication_credit_purchases where id=p_purchase_id; if not found then raise exception 'COMMUNICATION_PURCHASE_NOT_FOUND' using errcode='P0002'; end if; end if; return v;
end; $$;
revoke all on function public.service_mark_communication_credit_purchase(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.service_mark_communication_credit_purchase(uuid,text,text,text) to service_role;

create or replace function public.service_ingest_communication_credit_payment_event(p_environment text,p_account_scope text,p_event_id text,p_event_type text,p_order_id text,p_payment_id text,p_safe_evidence jsonb)
returns uuid language plpgsql security definer set search_path='' as $$ declare v_id uuid; v_purchase public.communication_credit_purchases%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 if p_environment not in ('test','live') or p_event_type not in ('payment.authorized','payment.captured','payment.failed','order.paid','refund.created','refund.processed','refund.failed','payment.dispute.created','payment.dispute.won','payment.dispute.lost','payment.dispute.closed') or jsonb_typeof(p_safe_evidence)<>'object' or octet_length(p_safe_evidence::text)>8192 then raise exception 'COMMUNICATION_PAYMENT_EVENT_INVALID' using errcode='22023'; end if;
 select * into v_purchase from public.communication_credit_purchases where gateway_account_scope=p_account_scope and gateway_environment=p_environment and (gateway_order_id=p_order_id or gateway_payment_id=p_payment_id) limit 1;
 insert into public.communication_credit_payment_events(gateway_environment,gateway_account_scope,gateway_event_id,event_type,gateway_order_id,gateway_payment_id,institute_id,purchase_id,safe_evidence)
 values(p_environment,p_account_scope,p_event_id,p_event_type,p_order_id,p_payment_id,v_purchase.institute_id,v_purchase.id,p_safe_evidence) on conflict(gateway_account_scope,gateway_environment,gateway_event_id) do nothing returning id into v_id;
 if v_id is null then select id into v_id from public.communication_credit_payment_events where gateway_account_scope=p_account_scope and gateway_environment=p_environment and gateway_event_id=p_event_id; end if;
 perform private.enqueue_shared_outbox_event(null,'platform.communication.credit_payment_event_received','credit_payment_event',v_id,1,jsonb_build_object('source','system'),'razorpay-event:'||p_environment||':'||p_account_scope||':'||p_event_id,null); return v_id;
end; $$;
revoke all on function public.service_ingest_communication_credit_payment_event(text,text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.service_ingest_communication_credit_payment_event(text,text,text,text,text,text,jsonb) to service_role;

commit;
