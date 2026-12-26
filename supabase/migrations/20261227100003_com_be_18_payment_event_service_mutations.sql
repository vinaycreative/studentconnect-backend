begin;
create or replace function public.service_mark_communication_credit_payment_event_processed(p_event_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$ declare v_count integer;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 update public.communication_credit_payment_events set processed_at=coalesce(processed_at,clock_timestamp()),processing_error=null where id=p_event_id;
 get diagnostics v_count=row_count; return v_count=1;
end; $$;
revoke all on function public.service_mark_communication_credit_payment_event_processed(uuid) from public,anon,authenticated;
grant execute on function public.service_mark_communication_credit_payment_event_processed(uuid) to service_role;

create or replace function public.service_record_communication_credit_purchase_exception(p_purchase_id uuid,p_payment_event_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$ declare v_purchase public.communication_credit_purchases%rowtype; v_event public.communication_credit_payment_events%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 select * into v_purchase from public.communication_credit_purchases where id=p_purchase_id for update;
 if not found then raise exception 'COMMUNICATION_PURCHASE_NOT_FOUND' using errcode='P0002'; end if;
 select * into v_event from public.communication_credit_payment_events where id=p_payment_event_id and purchase_id=p_purchase_id;
 if not found or (v_event.event_type not like 'refund.%' and v_event.event_type not like 'payment.dispute.%') then raise exception 'COMMUNICATION_PAYMENT_EXCEPTION_EVENT_INVALID' using errcode='22023'; end if;
 update public.communication_credit_purchases set refund_dispute_evidence=case when jsonb_array_length(refund_dispute_evidence)<100 then refund_dispute_evidence||jsonb_build_array(jsonb_build_object('event_id',v_event.gateway_event_id,'event_type',v_event.event_type,'payment_id',v_event.gateway_payment_id,'order_id',v_event.gateway_order_id,'safe_evidence',v_event.safe_evidence,'received_at',v_event.received_at)) else refund_dispute_evidence end,
   purchase_status='financial_exception',payment_status=case when v_event.event_type like 'refund.%' then 'refunded' else 'disputed' end,reconciliation_reason='REFUND_OR_DISPUTE_REQUIRES_AUTHORIZED_REVIEW'
 where id=p_purchase_id;
 return true;
end; $$;
revoke all on function public.service_record_communication_credit_purchase_exception(uuid,uuid) from public,anon,authenticated;
grant execute on function public.service_record_communication_credit_purchase_exception(uuid,uuid) to service_role;
commit;
