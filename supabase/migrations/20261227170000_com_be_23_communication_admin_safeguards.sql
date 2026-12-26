-- COM-BE-23 follow-up: bounded reporting indexes, exact metric projections,
-- and credit adjustment role semantics.

insert into public.platform_role_permissions(role_id,permission_id)
select r.id,p.id from public.platform_roles r cross join public.platform_permissions p
where r.system_key='finance' and p.key='communication.credits.adjust'
on conflict do nothing;

create index if not exists idx_platform_communication_deliveries_created
  on public.institute_notification_deliveries(created_at desc,id desc);
create index if not exists idx_platform_communication_requests_created
  on public.communication_requests(created_at desc,id desc);
create index if not exists idx_platform_communication_purchases_created
  on public.communication_credit_purchases(created_at desc,id desc);

create or replace function public.service_platform_communication_overview(p_from timestamptz,p_to timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'PLATFORM_COMMUNICATION_SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to<=p_from or p_to-p_from>interval '366 days' then raise exception 'PLATFORM_COMMUNICATION_RANGE_INVALID' using errcode='22023'; end if;
  select jsonb_build_object(
    'period',jsonb_build_object('from',p_from,'to',p_to),
    'logical_requests',(select count(*) from public.communication_requests r where r.created_at>=p_from and r.created_at<p_to),
    'logical_deliveries',(select count(*) from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and not d.is_simulated),
    'deliveries_by_status',coalesce((select jsonb_object_agg(x.status,x.total) from (select d.status,count(*) total from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and not d.is_simulated group by d.status) x),'{}'::jsonb),
    'deliveries_by_channel',coalesce((select jsonb_object_agg(x.channel,x.total) from (select d.channel,count(*) total from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and not d.is_simulated group by d.channel) x),'{}'::jsonb),
    'deliveries_by_provider',coalesce((select jsonb_object_agg(x.provider,x.total) from (select coalesce(d.provider,'in_app') provider,count(*) total from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and not d.is_simulated group by coalesce(d.provider,'in_app')) x),'{}'::jsonb),
    'deliveries_by_ownership',coalesce((select jsonb_object_agg(x.provider_ownership_model,x.total) from (select coalesce(d.provider_ownership_model,'none') provider_ownership_model,count(*) total from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and not d.is_simulated group by coalesce(d.provider_ownership_model,'none')) x),'{}'::jsonb),
    'active_institutes_using_communication',(select count(distinct d.institute_id) from public.institute_notification_deliveries d join public.institutes i on i.id=d.institute_id and i.status='active' where d.created_at>=p_from and d.created_at<p_to and not d.is_simulated),
    'allowance_units_consumed',(select coalesce(sum(u.consumed_units),0) from public.communication_usage_periods u where u.is_test=false and u.period_start>=p_from and u.period_start<p_to),
    'prepaid_credit_settled_micro_paise',(select coalesce(sum(l.amount_micro_paise),0)::text from public.communication_credit_ledger l where l.is_test=false and l.transaction_type='settlement' and l.created_at>=p_from and l.created_at<p_to),
    'verified_purchases',(select count(*) from public.communication_credit_purchases p where p.funding_status='funded' and p.credit_funded_at>=p_from and p.credit_funded_at<p_to),
    'outstanding_reconciliation',jsonb_build_object(
      'uncertain_deliveries',(select count(*) from public.institute_notification_deliveries d where d.status='uncertain' and not d.is_simulated),
      'purchase_exceptions',(select count(*) from public.communication_credit_purchases p where p.purchase_status in ('reconciliation_required','financial_exception')),
      'unmatched_provider_events',(select count(*) from public.communication_provider_events e where e.processing_status in ('unmatched','failed'))
    ),
    'delivery_success_rate',case
      when (select count(*) from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and d.status in ('provider_accepted','delivered','failed','uncertain') and not d.is_simulated)=0 then null
      else round(100.0*(select count(*) from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and d.status='delivered' and not d.is_simulated)::numeric/
        (select count(*) from public.institute_notification_deliveries d where d.created_at>=p_from and d.created_at<p_to and d.status in ('provider_accepted','delivered','failed','uncertain') and not d.is_simulated),2)
    end,
    'delivery_success_denominator','provider_accepted + delivered + failed + uncertain logical deliveries; delivered is numerator; queued, deferred, retry_scheduled, suppressed and cancelled excluded',
    'allowance_period_selection','complete usage periods whose period_start falls inside the reporting interval'
  ) into v_result;
  return v_result;
end $$;
revoke all on function public.service_platform_communication_overview(timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.service_platform_communication_overview(timestamptz,timestamptz) to service_role;

create or replace function public.service_apply_communication_credit_adjustment(
  p_institute_id uuid,p_actor_platform_auth_id uuid,p_adjustment_type text,p_direction text,
  p_amount_micro_paise bigint,p_reason text,p_evidence_reference text,p_idempotency_key text,
  p_is_test boolean default false,p_related_entry_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_available numeric; v_reserved numeric; v_delta bigint; v_related public.communication_credit_ledger%rowtype;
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
    if v_existing.transaction_type not in ('adjustment','compensating_adjustment') or v_existing.amount_micro_paise<>p_amount_micro_paise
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
