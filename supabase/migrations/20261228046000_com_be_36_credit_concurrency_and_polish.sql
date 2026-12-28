-- COM-BE-36 polish:
-- 1. Serialize credit balance-crossing checks per institute so concurrent ledger
--    inserts under READ COMMITTED cannot miss or double-emit threshold alerts.
-- 2. Only treat a subscription as a trial when status = 'trial' or it expired
--    directly on its trial end timestamp (avoids mislabeling paid renewals).
-- 3. Remove unused v_owner_auth_id variable from service_handle_com_be36_notification.

create or replace function private.enqueue_credit_operational_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_before numeric; v_after numeric; v_threshold bigint; v_type text;
begin
  if new.is_test then return new; end if;
  -- Serialize balance-crossing evaluation per institute within the transaction.
  perform pg_advisory_xact_lock(hashtextextended('com_be36_credit:' || new.institute_id::text, 0));

  if new.transaction_type in ('adjustment','compensating_adjustment') then
    insert into public.shared_outbox_events(institute_id,event_type,aggregate_type,aggregate_id,event_version,payload,idempotency_key)
    values(new.institute_id,'communication.manual_credit_adjusted','communication_credit_ledger',new.id,1,
      jsonb_build_object('source','platform'),'communication:adjustment:'||new.id::text)
    on conflict (idempotency_key) do nothing;
  end if;

  select coalesce(sum(l.available_balance_delta_micro_paise),0) into v_after
  from public.communication_credit_ledger l where l.institute_id=new.institute_id and l.is_test=false;
  v_before:=v_after-new.available_balance_delta_micro_paise;
  select low_credit_threshold_micro_paise into v_threshold from public.communication_settings where institute_id=new.institute_id;

  if v_before>0 and v_after<=0 then
    v_type:='communication.credits_depleted';
  elsif v_threshold is not null and v_before>v_threshold and v_after<=v_threshold and v_after>0 then
    v_type:='communication.credits_low';
  end if;

  if v_type is not null then
    insert into public.shared_outbox_events(institute_id,event_type,aggregate_type,aggregate_id,event_version,payload,idempotency_key)
    values(new.institute_id,v_type,'communication_credit_ledger',new.id,1,jsonb_build_object('source','system'),
      'communication:balance:'||v_type||':'||new.id::text)
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.enqueue_credit_operational_notice() from public, anon, authenticated;

create or replace function public.service_handle_com_be36_notification(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_sub public.platform_subscriptions%rowtype;
  v_occ public.communication_reminder_occurrences%rowtype;
  v_ledger public.communication_credit_ledger%rowtype;
  v_provider public.communication_provider_configs%rowtype;
  v_request public.communication_requests%rowtype;
  v_institute public.institutes%rowtype;
  v_plan_name text;
  v_event_key text;
  v_category text;
  v_template_key text;
  v_variables jsonb := '{}'::jsonb;
  v_title text;
  v_message text;
  v_rendered jsonb;
  v_resource_type text;
  v_resource_id uuid;
  v_reason text;
  v_recipient record;
  v_amount numeric;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.event_version<>1
     or v_event.locked_by<>p_worker_id or v_event.fencing_token<>p_fencing_token
     or v_event.locked_until<=clock_timestamp() or v_event.event_type not in (
       'subscription.trial_started','subscription.expiring','subscription.expired','subscription.renewed',
       'communication.credits_low','communication.credits_depleted','communication.manual_credit_adjusted',
       'communication.provider_config_status_changed','communication.delivery_terminal_failure') then return false; end if;
  <<work>>
  begin
  select * into v_institute from public.institutes where id=v_event.institute_id;
  v_category:=split_part(v_event.event_type,'.',1);
  v_template_key:=v_event.event_type;
  v_event_key:=v_event.idempotency_key;
  v_resource_type:=v_event.aggregate_type;
  v_resource_id:=v_event.aggregate_id;
  if v_institute.id is null or v_institute.status<>'active' then exit work; end if;

  if v_category='subscription' then
    if v_event.event_type='subscription.expiring' then
      select * into v_occ from public.communication_reminder_occurrences
      where id=v_event.aggregate_id and institute_id=v_event.institute_id and reminder_category='subscription_expiry' for update;
      if not found or v_occ.status<>'queued' then exit work; end if;
      select * into v_sub from public.platform_subscriptions where id=v_occ.resource_id;
      v_reason:=private.subscription_reminder_reason(v_occ.institute_id,v_occ.resource_id,v_occ.deadline_revision,v_occ.interval_key);
      if v_reason is not null then
        update public.communication_reminder_occurrences set status='suppressed',reason_code=v_reason where id=v_occ.id;
        exit work;
      end if;
      v_resource_type:='platform_subscription'; v_resource_id:=v_sub.id;
    else
      select * into v_sub from public.platform_subscriptions where id=v_event.aggregate_id;
      if not found then exit work; end if;
      if v_event.event_type='subscription.trial_started' and (v_sub.status<>'trial' or v_sub.ends_at<=now()) then exit work; end if;
      if v_event.event_type='subscription.renewed' and (v_sub.status not in ('active','scheduled') or v_sub.ends_at<=now()) then exit work; end if;
      if v_event.event_type='subscription.expired' and (v_sub.status<>'expired' or v_sub.ends_at>now()
        or exists(select 1 from public.platform_subscriptions successor where successor.owner_auth_id=v_sub.owner_auth_id
          and successor.previous_subscription_id=v_sub.id and successor.status in ('active','scheduled') and successor.ends_at>now())) then exit work; end if;
    end if;
    if not exists(select 1 from public.institute_members m where m.institute_id=v_institute.id
      and m.id=v_institute.owner_member_id and m.auth_id=v_sub.owner_auth_id and m.status='active') then exit work; end if;
    select p.name into v_plan_name from public.platform_plan_versions pv join public.platform_plans p on p.id=pv.plan_id where pv.id=v_sub.plan_version_id;
    v_variables:=jsonb_build_object('plan_name',coalesce(v_plan_name,'Subscription'),
      'start_date',to_char(v_sub.starts_at at time zone v_institute.timezone,'YYYY-MM-DD'),
      'due_date',to_char(v_sub.ends_at at time zone v_institute.timezone,'YYYY-MM-DD'));
    if v_sub.status='trial' or (v_sub.status='expired' and v_sub.trial_ends_at is not null and v_sub.trial_ends_at>=v_sub.ends_at) then
      if v_event.event_type='subscription.expiring' then v_template_key:='subscription.trial_expiring'; end if;
      if v_event.event_type='subscription.expired' then v_template_key:='subscription.trial_expired'; end if;
    end if;
    v_title:='Subscription update'; v_message:='Review your subscription.';
  elsif v_event.event_type in ('communication.credits_low','communication.credits_depleted','communication.manual_credit_adjusted') then
    select * into v_ledger from public.communication_credit_ledger where id=v_event.aggregate_id and institute_id=v_event.institute_id;
    if not found or v_ledger.is_test then exit work; end if;
    if v_event.event_type='communication.manual_credit_adjusted' then
      if v_ledger.transaction_type not in ('adjustment','compensating_adjustment') then exit work; end if;
      v_variables:=jsonb_build_object('adjustment_direction',case when v_ledger.available_balance_delta_micro_paise>0 then 'credit' else 'deduction' end,
        'adjustment_amount','INR '||trim(to_char(abs(v_ledger.available_balance_delta_micro_paise)::numeric / 100000000,'FM99999999999990.00')),
        'adjustment_reference',v_ledger.id::text);
    else
      select coalesce(sum(l.available_balance_delta_micro_paise),0) into v_amount from public.communication_credit_ledger l
        where l.institute_id=v_event.institute_id and l.is_test=false;
      if v_event.event_type='communication.credits_low' and (v_amount<=0 or not exists(
        select 1 from public.communication_settings s where s.institute_id=v_event.institute_id
        and s.low_credit_threshold_micro_paise is not null and v_amount<=s.low_credit_threshold_micro_paise)) then exit work; end if;
      if v_event.event_type='communication.credits_depleted' and v_amount>0 then exit work; end if;
      v_variables:=jsonb_build_object('institute_name',v_institute.name,
        'balance_amount','INR '||trim(to_char(greatest(v_amount,0)/100000000,'FM99999999999990.00')));
    end if;
    v_title:='Communication credits'; v_message:='Review your communication credit balance.';
  elsif v_event.event_type='communication.provider_config_status_changed' then
    select * into v_provider from public.communication_provider_configs where id=v_event.aggregate_id and institute_id=v_event.institute_id;
    if not found or v_provider.status<>'invalid' or v_provider.ownership_model<>'institute' then exit work; end if;
    v_variables:=jsonb_build_object('channel_name',v_provider.channel);
    v_title:='Provider configuration needs attention'; v_message:='Review your communication provider configuration.';
  else
    select * into v_request from public.communication_requests where id=v_event.aggregate_id and institute_id=v_event.institute_id;
    if not found or not exists(select 1 from public.institute_notification_deliveries d
      where d.institute_id=v_event.institute_id and d.request_id=v_request.id and d.status='failed'
      and coalesce(d.last_error_code,'') not in ('INVALID_DESTINATION','CONSENT_REVOKED','CONSENT_MISSING','OPTED_OUT','UNSUPPORTED_CHANNEL','EXTERNAL_POLICY_PENDING','CHANNEL_DISABLED','RECIPIENT_UNAVAILABLE','PREFERENCE_DISABLED')) then exit work; end if;
    v_variables:=jsonb_build_object('error_summary','Review delivery history');
    v_title:='Communication delivery failed'; v_message:='One or more deliveries failed. Review delivery history.';
  end if;

  v_rendered:=private.resolve_and_render_in_app_template(v_event.institute_id,v_template_key,v_variables,v_title,v_message);
  for v_recipient in
    select m.id,m.notification_preferences from public.institute_members m
    where m.institute_id=v_institute.id and m.status='active'
      and (m.id=v_institute.owner_member_id or (
        v_event.event_type='communication.provider_config_status_changed' and exists(
          select 1 from public.institute_member_roles mr join public.institute_role_permissions rp
            on rp.institute_id=mr.institute_id and rp.role_id=mr.role_id
            join public.institute_permissions perm on perm.id=rp.permission_id
          where mr.institute_id=m.institute_id and mr.member_id=m.id and perm.key='communication.settings.manage')))
  loop
    if private.is_in_app_recipient_eligible(v_event.institute_id,v_event.event_type,v_category,'member',v_recipient.notification_preferences) then
      insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
      values(v_event.institute_id,v_recipient.id,v_event.event_type,v_rendered->>'title',v_rendered->>'message',v_event_key,
        jsonb_build_object('resource_type',v_resource_type,'resource_id',v_resource_id,'action','view'))
      on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
    end if;
  end loop;
  if v_occ.id is not null then
    update public.communication_reminder_occurrences set status='dispatched',reason_code=null where id=v_occ.id;
  end if;
  end work;
  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,
    processed_at=clock_timestamp(),last_error=null
  where id=p_event_id and status='processing' and locked_by=p_worker_id
    and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end $$;
revoke all on function public.service_handle_com_be36_notification(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.service_handle_com_be36_notification(uuid,text,bigint) to service_role;
