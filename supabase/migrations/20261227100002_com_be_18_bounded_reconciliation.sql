begin;
alter table public.communication_credit_purchases add column reconciliation_attempt_count smallint not null default 0;
alter table public.communication_credit_purchases add constraint chk_communication_credit_purchase_reconciliation_attempts check (reconciliation_attempt_count between 0 and 5);
create or replace function public.service_claim_communication_credit_purchase_reconciliation(p_purchase_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$ declare v_count integer;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_PURCHASE_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
 update public.communication_credit_purchases set reconciliation_attempt_count=reconciliation_attempt_count+1
 where id=p_purchase_id and funding_status='not_funded' and reconciliation_attempt_count<5;
 get diagnostics v_count=row_count;
 if v_count=1 then return true; end if;
 update public.communication_credit_purchases set purchase_status='financial_exception',reconciliation_reason='RECONCILIATION_ATTEMPT_LIMIT_REACHED'
 where id=p_purchase_id and funding_status='not_funded' and reconciliation_attempt_count>=5;
 return false;
end; $$;
revoke all on function public.service_claim_communication_credit_purchase_reconciliation(uuid) from public,anon,authenticated;
grant execute on function public.service_claim_communication_credit_purchase_reconciliation(uuid) to service_role;
commit;
