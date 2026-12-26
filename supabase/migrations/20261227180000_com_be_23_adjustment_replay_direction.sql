create or replace function public.service_apply_communication_credit_adjustment(
  p_institute_id uuid,p_actor_platform_auth_id uuid,p_adjustment_type text,p_direction text,
  p_amount_micro_paise bigint,p_reason text,p_evidence_reference text,p_idempotency_key text,
  p_is_test boolean default false,p_related_entry_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_available numeric; v_reserved numeric; v_delta bigint; v_expected_delta bigint;
  v_related public.communication_credit_ledger%rowtype;
  v_existing public.communication_credit_ledger%rowtype; v_entry public.communication_credit_ledger%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'COMMUNICATION_ADJUSTMENT_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
  if not exists(select 1 from public.platform_auth a where a.id=p_actor_platform_auth_id and a.status='active') then raise exception 'PLATFORM_ACTOR_INVALID' using errcode='42501'; end if;
  if not exists(select 1 from public.institutes i where i.id=p_institute_id) then raise exception 'INSTITUTE_NOT_FOUND' using errcode='P0002'; end if;
  if p_adjustment_type not in ('promotional_credit_grant','goodwill_credit_grant','accounting_correction','authorized_credit_deduction','compensating_adjustment')
     or p_direction not in ('grant','deduction') or p_amount_micro_paise<=0 or p_amount_micro_paise>9007199254740991
     or length(btrim(coalesce(p_reason,''))) not between 10 and 500
     or length(btrim(coalesce(p_evidence_reference,''))) not between 1 and 500
     or p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$' then
    raise exception 'COMMUNICATION_ADJUSTMENT_INVALID' using errcode='22023';
  end if;
  if (p_adjustment_type in ('promotional_credit_grant','goodwill_credit_grant') and p_direction<>'grant')
     or (p_adjustment_type='authorized_credit_deduction' and p_direction<>'deduction') then
    raise exception 'COMMUNICATION_ADJUSTMENT_TYPE_DIRECTION_INVALID' using errcode='22023';
  end if;
  if (p_adjustment_type='compensating_adjustment') <> (p_related_entry_id is not null) then raise exception 'COMMUNICATION_ADJUSTMENT_REFERENCE_INVALID' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('communication-credit:'||p_institute_id::text||':'||p_is_test::text,0));
  select * into v_existing from public.communication_credit_ledger where institute_id=p_institute_id and is_test=p_is_test and idempotency_key=p_idempotency_key;
  if found then
    v_expected_delta:=case when p_direction='grant' then p_amount_micro_paise else -p_amount_micro_paise end;
    if v_existing.transaction_type not in ('adjustment','compensating_adjustment') or v_existing.amount_micro_paise<>p_amount_micro_paise
       or v_existing.available_balance_delta_micro_paise<>v_expected_delta
       or v_existing.reason<>p_adjustment_type||': '||btrim(p_reason) or v_existing.evidence_reference<>btrim(p_evidence_reference)
       or v_existing.actor_platform_auth_id<>p_actor_platform_auth_id or v_existing.related_entry_id is distinct from p_related_entry_id then
      raise exception 'COMMUNICATION_ADJUSTMENT_IDEMPOTENCY_CONFLICT' using errcode='P0001';
    end if;
    return jsonb_build_object('entry',to_jsonb(v_existing),'inserted',false);
  end if;
  if p_adjustment_type='compensating_adjustment' then
    select * into v_related from public.communication_credit_ledger where institute_id=p_institute_id and id=p_related_entry_id and is_test=p_is_test for update;
    if not found or v_related.transaction_type not in ('adjustment','compensating_adjustment')
       or p_amount_micro_paise<>abs(v_related.available_balance_delta_micro_paise)
       or (p_direction='grant' and v_related.available_balance_delta_micro_paise>=0)
       or (p_direction='deduction' and v_related.available_balance_delta_micro_paise<=0)
       or exists(select 1 from public.communication_credit_ledger l where l.institute_id=p_institute_id and l.is_test=p_is_test and l.related_entry_id=p_related_entry_id and l.transaction_type='compensating_adjustment') then
      raise exception 'COMMUNICATION_COMPENSATION_INVALID' using errcode='23514';
    end if;
  end if;
  select coalesce(sum(l.available_balance_delta_micro_paise),0),coalesce(sum(l.reserved_balance_delta_micro_paise),0)
    into v_available,v_reserved from public.communication_credit_ledger l where l.institute_id=p_institute_id and l.is_test=p_is_test;
  v_delta:=case when p_direction='grant' then p_amount_micro_paise else -p_amount_micro_paise end;
  if p_adjustment_type='compensating_adjustment' then v_delta:=-v_related.available_balance_delta_micro_paise; end if;
  if v_available+v_delta<0 then raise exception 'COMMUNICATION_CREDIT_BALANCE_INSUFFICIENT' using errcode='P0001'; end if;
  insert into public.communication_credit_ledger(
    institute_id,transaction_type,amount_micro_paise,available_balance_delta_micro_paise,reserved_balance_delta_micro_paise,
    related_entry_id,idempotency_key,reason,actor_platform_auth_id,evidence_reference,is_test
  ) values (
    p_institute_id,case when p_adjustment_type='compensating_adjustment' then 'compensating_adjustment' else 'adjustment' end,
    p_amount_micro_paise,v_delta,0,p_related_entry_id,p_idempotency_key,
    p_adjustment_type||': '||btrim(p_reason),p_actor_platform_auth_id,btrim(p_evidence_reference),p_is_test
  ) returning * into v_entry;
  return jsonb_build_object('entry',to_jsonb(v_entry),'inserted',true,'available_balance_micro_paise',(v_available+v_delta)::text,'reserved_balance_micro_paise',v_reserved::text);
end $$;

revoke all on function public.service_apply_communication_credit_adjustment(uuid,uuid,text,text,bigint,text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.service_apply_communication_credit_adjustment(uuid,uuid,text,text,bigint,text,text,text,boolean,uuid) to service_role;
