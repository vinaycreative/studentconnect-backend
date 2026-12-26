-- Harden webhook event identity validation and reject conflicting replay of a provider event ID.
begin;
create or replace function public.service_ingest_communication_credit_payment_event(p_environment text,p_account_scope text,p_event_id text,p_event_type text,p_order_id text,p_payment_id text,p_safe_evidence jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_purchase public.communication_credit_purchases%rowtype; v_existing public.communication_credit_payment_events%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 if p_environment not in ('test','live') or p_account_scope !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$' or p_event_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$'
   or (p_order_id is not null and p_order_id !~ '^order_[A-Za-z0-9]+$') or (p_payment_id is not null and p_payment_id !~ '^pay_[A-Za-z0-9]+$')
   or p_event_type not in ('payment.authorized','payment.captured','payment.failed','order.paid','refund.created','refund.processed','refund.failed','payment.dispute.created','payment.dispute.won','payment.dispute.lost','payment.dispute.closed')
   or jsonb_typeof(p_safe_evidence)<>'object' or octet_length(p_safe_evidence::text)>8192 then
   raise exception 'COMMUNICATION_PAYMENT_EVENT_INVALID' using errcode='22023';
 end if;
 select * into v_purchase from public.communication_credit_purchases where gateway_account_scope=p_account_scope and gateway_environment=p_environment and (gateway_order_id=p_order_id or gateway_payment_id=p_payment_id) limit 1;
 insert into public.communication_credit_payment_events(gateway_environment,gateway_account_scope,gateway_event_id,event_type,gateway_order_id,gateway_payment_id,institute_id,purchase_id,safe_evidence)
 values(p_environment,p_account_scope,p_event_id,p_event_type,p_order_id,p_payment_id,v_purchase.institute_id,v_purchase.id,p_safe_evidence)
 on conflict(gateway_account_scope,gateway_environment,gateway_event_id) do nothing returning id into v_id;
 if v_id is null then
   select * into v_existing from public.communication_credit_payment_events where gateway_account_scope=p_account_scope and gateway_environment=p_environment and gateway_event_id=p_event_id;
   if not found then raise exception 'COMMUNICATION_PAYMENT_EVENT_RETRY' using errcode='40001'; end if;
   if v_existing.event_type is distinct from p_event_type or v_existing.gateway_order_id is distinct from p_order_id or v_existing.gateway_payment_id is distinct from p_payment_id or v_existing.safe_evidence is distinct from p_safe_evidence then
     raise exception 'COMMUNICATION_PAYMENT_EVENT_IDEMPOTENCY_CONFLICT' using errcode='P0001';
   end if;
   v_id:=v_existing.id;
 end if;
 perform private.enqueue_shared_outbox_event(null,'platform.communication.credit_payment_event_received','credit_payment_event',v_id,1,jsonb_build_object('source','system'),'razorpay-event:'||p_environment||':'||p_account_scope||':'||p_event_id,null);
 return v_id;
end; $$;
revoke all on function public.service_ingest_communication_credit_payment_event(text,text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.service_ingest_communication_credit_payment_event(text,text,text,text,text,text,jsonb) to service_role;
commit;
