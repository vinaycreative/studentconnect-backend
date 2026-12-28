-- COM-BE-36 — subscription and operational in-app notices. No historical backfill.

create or replace function private.default_in_app_event_policy(p_event_type text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_event_type in (
      'enquiry.created',
      'enquiry.assigned',
      'website.publication_changed',
      'communication.purchase_confirmed',
      'subscription.trial_started',
      'subscription.expiring',
      'subscription.expired',
      'subscription.renewed',
      'communication.credits_low',
      'communication.credits_depleted',
      'communication.manual_credit_adjusted',
      'communication.provider_config_status_changed',
      'communication.delivery_terminal_failure'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('member'), 'channels', jsonb_build_array('in_app'))
    when p_event_type in (
      'academic.lecture_rescheduled',
      'academic.lecture_cancelled',
      'academic.holiday_changed'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('student', 'member'), 'channels', jsonb_build_array('in_app'))
    when p_event_type in (
      'student.admission_confirmed',
      'student.batch_assignment_changed',
      'fees.agreement_available',
      'fees.installment_due_date_changed',
      'fees.payment_confirmed',
      'fees.receipt_available',
      'fees.adjustment_applied',
      'fees.refund_processed',
      'attendance.absence_finalized',
      'attendance.corrected',
      'academic.material_published',
      'academic.assignment_published',
      'academic.assignment_deadline_changed',
      'academic.assignment_evaluated',
      'exam.scheduled',
      'exam.schedule_changed',
      'exam.cancelled',
      'exam.results_published',
      'exam.results_corrected',
      'ranking.published',
      'reward.status_changed'
    ) then jsonb_build_object('enabled', true, 'recipients', jsonb_build_array('student'), 'channels', jsonb_build_array('in_app'))
    else null
  end;
$$;

revoke all on function private.default_in_app_event_policy(text) from public, anon, authenticated;

-- Keep the canonical category accepted by persisted channel overrides and templates.
create or replace function private.is_valid_category_channels(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_value) = 'object'
    and (p_value - array['announcement','enquiry','student','fees','attendance','academic','exam','website','communication','subscription']) = '{}'::jsonb
    and not exists (
      select 1 from jsonb_each(p_value) as cat(k,v)
      where jsonb_typeof(v) <> 'object'
        or (v - array['in_app','email','sms','whatsapp']) <> '{}'::jsonb
        or exists (select 1 from jsonb_each(v) as ch(k,flag) where jsonb_typeof(flag) <> 'boolean')
    );
$$;
revoke all on function private.is_valid_category_channels(jsonb) from public, anon, authenticated;
grant execute on function private.is_valid_category_channels(jsonb) to service_role;

alter table public.communication_templates drop constraint chk_comm_templates_category;
alter table public.communication_templates add constraint chk_comm_templates_category check (
  category in ('announcement','enquiry','student','fees','attendance','academic','exam','website','communication','subscription','platform')
);

create or replace function private.default_reminder_policy(p_category text)
returns jsonb language sql immutable set search_path = '' as $$
  select case
    when p_category = 'enquiry_follow_up' then jsonb_build_object('enabled',true,'recipients',jsonb_build_array('member'),'channels',jsonb_build_array('in_app'),'at_due',true)
    when p_category = 'fee_upcoming' then jsonb_build_object('enabled',true,'recipients',jsonb_build_array('student'),'channels',jsonb_build_array('in_app'),'days_before',jsonb_build_array(3,0))
    when p_category = 'fee_overdue' then jsonb_build_object('enabled',true,'recipients',jsonb_build_array('student'),'channels',jsonb_build_array('in_app'),'days_after',jsonb_build_array(3,6,9,12,15))
    when p_category = 'assignment_deadline' then jsonb_build_object('enabled',true,'recipients',jsonb_build_array('student'),'channels',jsonb_build_array('in_app'),'hours_before',jsonb_build_array(24))
    when p_category = 'exam_schedule' then jsonb_build_object('enabled',true,'recipients',jsonb_build_array('student'),'channels',jsonb_build_array('in_app'),'hours_before',24)
    when p_category = 'subscription_expiry' then jsonb_build_object('enabled',true,'recipients',jsonb_build_array('member'),'channels',jsonb_build_array('in_app'),'days_before',jsonb_build_array(7,1))
    else null end;
$$;
revoke all on function private.default_reminder_policy(text) from public, anon, authenticated;

-- Owner-level subscription transitions fan out only to institutes owned by that account.
create function private.enqueue_subscription_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_event text; v_institute record;
begin
  if tg_op = 'INSERT' then
    if new.status = 'trial' and new.starts_at <= now() then v_event := 'subscription.trial_started';
    elsif new.previous_subscription_id is not null and new.status in ('active','scheduled') then v_event := 'subscription.renewed';
    end if;
  elsif old.status is distinct from new.status and new.status = 'expired'
        and old.status in ('trial','active','past_due') and new.ends_at <= now()
        and not exists (select 1 from public.platform_subscriptions successor
          where successor.owner_auth_id = new.owner_auth_id and successor.previous_subscription_id = new.id
            and successor.status in ('active','scheduled') and successor.ends_at > now()) then
    v_event := 'subscription.expired';
  end if;
  if v_event is null then return new; end if;
  for v_institute in
    select i.id from public.institutes i join public.institute_members m
      on m.institute_id=i.id and m.id=i.owner_member_id and m.auth_id=new.owner_auth_id
    where i.status='active'
  loop
    insert into public.shared_outbox_events(institute_id,event_type,aggregate_type,aggregate_id,event_version,payload,idempotency_key)
    values(v_institute.id,v_event,'platform_subscription',new.id,1,
      jsonb_build_object('source','system'),
      'subscription:'||v_event||':'||new.id::text||':'||v_institute.id::text)
    on conflict (idempotency_key) do nothing;
  end loop;
  return new;
end $$;
revoke all on function private.enqueue_subscription_notification() from public, anon, authenticated;
create trigger trg_com_be_36_subscription_notice after insert or update of status on public.platform_subscriptions
for each row execute function private.enqueue_subscription_notification();

-- A candidate is returned only while a reminder offset is due and unrecorded.
create function public.service_list_subscription_reminder_candidates(p_batch_size integer default 100)
returns table(institute_id uuid,subscription_id uuid,ends_at timestamptz,deadline_revision text)
language sql stable security definer set search_path = '' as $$
  select i.id,s.id,s.ends_at,(extract(epoch from s.ends_at)*1000)::bigint::text
  from public.platform_subscriptions s
  join public.institutes i on i.status='active'
  join public.institute_members owner on owner.institute_id=i.id and owner.id=i.owner_member_id
    and owner.auth_id=s.owner_auth_id and owner.status='active'
  where s.status in ('trial','active') and s.starts_at<=now() and s.ends_at>now()
    and not exists (select 1 from public.platform_subscriptions successor
      where successor.owner_auth_id=s.owner_auth_id and successor.previous_subscription_id=s.id
        and successor.status in ('active','scheduled') and successor.ends_at>now())
    and private.effective_category_channel_enabled(i.id,'subscription','in_app')
    and exists (
      select 1 from jsonb_array_elements_text(coalesce(private.effective_reminder_policy(i.id,'subscription_expiry')->'days_before','[]'::jsonb)) offset_days
      where (private.effective_reminder_policy(i.id,'subscription_expiry')->>'enabled')::boolean is true
        and offset_days.value ~ '^[0-9]+$'
        and s.ends_at - (offset_days.value::integer * interval '1 day') <= now()
        and s.ends_at - (offset_days.value::integer * interval '1 day') >= now() - interval '1 day'
        and not exists (select 1 from public.communication_reminder_occurrences o
          where o.institute_id=i.id and o.occurrence_key=
            'subscription_expiry:platform_subscription:'||s.id::text||':v'||(extract(epoch from s.ends_at)*1000)::bigint::text||':before_'||offset_days.value||'d'
          and o.status <> 'deferred')
    )
  order by s.ends_at,i.id limit least(greatest(p_batch_size,1),500);
$$;
revoke all on function public.service_list_subscription_reminder_candidates(integer) from public, anon, authenticated;
grant execute on function public.service_list_subscription_reminder_candidates(integer) to service_role;

create function private.subscription_reminder_reason(p_institute_id uuid,p_subscription_id uuid,p_revision text,p_interval text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_sub public.platform_subscriptions%rowtype; v_days integer; v_rule jsonb;
begin
  select * into v_sub from public.platform_subscriptions where id=p_subscription_id;
  if not found or v_sub.status not in ('trial','active') or v_sub.starts_at>now() or v_sub.ends_at<=now()
     or (extract(epoch from v_sub.ends_at)*1000)::bigint::text <> p_revision then return 'SUBSCRIPTION_OBSOLETE'; end if;
  if not exists(select 1 from public.institutes i join public.institute_members m
      on m.institute_id=i.id and m.id=i.owner_member_id and m.auth_id=v_sub.owner_auth_id
      where i.id=p_institute_id and i.status='active' and m.status='active') then return 'OWNER_INACTIVE'; end if;
  if exists(select 1 from public.platform_subscriptions successor where successor.owner_auth_id=v_sub.owner_auth_id
       and successor.previous_subscription_id=v_sub.id and successor.status in ('active','scheduled') and successor.ends_at>now()) then return 'SUBSCRIPTION_SUPERSEDED'; end if;
  if not private.effective_category_channel_enabled(p_institute_id,'subscription','in_app') then return 'CATEGORY_DISABLED'; end if;
  v_rule:=private.effective_reminder_policy(p_institute_id,'subscription_expiry');
  if coalesce((v_rule->>'enabled')::boolean,false) is not true or not (v_rule->'channels' ? 'in_app')
     or not (v_rule->'recipients' ? 'member') then return 'REMINDER_DISABLED'; end if;
  if p_interval !~ '^before_[0-9]+d$' then return 'INVALID_OFFSET'; end if;
  v_days:=substring(p_interval from 8 for length(p_interval)-8)::integer;
  if not exists(select 1 from jsonb_array_elements_text(v_rule->'days_before') d where d.value=v_days::text) then return 'OFFSET_DISABLED'; end if;
  if v_sub.ends_at - v_days*interval '1 day' > now() then return 'NOT_DUE'; end if;
  return null;
end $$;
revoke all on function private.subscription_reminder_reason(uuid,uuid,text,text) from public, anon, authenticated;

create function public.service_revalidate_subscription_reminder(p_institute_id uuid,p_subscription_id uuid,p_deadline_revision text,p_interval_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('relevant',private.subscription_reminder_reason(p_institute_id,p_subscription_id,p_deadline_revision,p_interval_key) is null,
    'reason_code',private.subscription_reminder_reason(p_institute_id,p_subscription_id,p_deadline_revision,p_interval_key));
$$;
revoke all on function public.service_revalidate_subscription_reminder(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.service_revalidate_subscription_reminder(uuid,uuid,text,text) to service_role;

create function public.service_record_subscription_reminder_occurrence(
  p_institute_id uuid,p_subscription_id uuid,p_deadline_revision text,p_interval_key text,p_occurrence_key text,p_scheduled_for timestamptz
) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_reason text; v_occurrence_id uuid;
begin
  v_reason:=private.subscription_reminder_reason(p_institute_id,p_subscription_id,p_deadline_revision,p_interval_key);
  if v_reason is not null then return false; end if;
  insert into public.communication_reminder_occurrences(institute_id,reminder_category,resource_type,resource_id,deadline_revision,interval_key,occurrence_key,scheduled_for,status,reason_code)
  values(p_institute_id,'subscription_expiry','platform_subscription',p_subscription_id,p_deadline_revision,p_interval_key,p_occurrence_key,p_scheduled_for,'queued','READY_FOR_DISPATCH')
  on conflict (institute_id,occurrence_key) do nothing returning id into v_occurrence_id;
  if v_occurrence_id is null then return false; end if;
  insert into public.shared_outbox_events(institute_id,event_type,aggregate_type,aggregate_id,event_version,payload,idempotency_key)
  values(p_institute_id,'subscription.expiring','reminder_occurrence',v_occurrence_id,1,jsonb_build_object('source','system'),
    'subscription:expiring:'||v_occurrence_id::text)
  on conflict (idempotency_key) do nothing;
  return true;
end $$;
revoke all on function public.service_record_subscription_reminder_occurrence(uuid,uuid,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.service_record_subscription_reminder_occurrence(uuid,uuid,text,text,text,timestamptz) to service_role;

-- Threshold is opt-in; existing institutes remain without a low-balance trigger.
alter table public.communication_settings add column low_credit_threshold_micro_paise bigint
  check (low_credit_threshold_micro_paise between 1 and 9007199254740991);

-- Credit events are based on ledger transitions, including reserved available balance.
-- Test ledger entries remain isolated from live operational notices.
create function private.enqueue_credit_operational_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_before numeric; v_after numeric; v_threshold bigint; v_type text;
begin
  if new.is_test then return new; end if;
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
  if v_before>0 and v_after<=0 then v_type:='communication.credits_depleted';
  elsif v_threshold is not null and v_before>v_threshold and v_after<=v_threshold and v_after>0 then v_type:='communication.credits_low';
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
create trigger trg_com_be_36_credit_notice after insert on public.communication_credit_ledger
for each row execute function private.enqueue_credit_operational_notice();

-- Only a transition from an operational provider to invalid is actionable.
create function private.enqueue_provider_status_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.ownership_model='institute' and new.status='invalid' and old.status in ('validated','verified','active') then
    insert into public.shared_outbox_events(institute_id,event_type,aggregate_type,aggregate_id,event_version,payload,idempotency_key)
    values(new.institute_id,'communication.provider_config_status_changed','communication_provider_config',new.id,1,
      jsonb_build_object('source','system'),'communication:provider-invalid:'||new.id::text||':'||new.version::text)
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.enqueue_provider_status_notice() from public, anon, authenticated;
create trigger trg_com_be_36_provider_notice after update of status on public.communication_provider_configs
for each row when (old.status is distinct from new.status)
execute function private.enqueue_provider_status_notice();

-- Terminal external delivery failures produce one actionable request summary.
create function private.enqueue_terminal_delivery_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status='failed' and old.status is distinct from new.status and new.request_id is not null
    and coalesce(new.last_error_code,'') not in
      ('INVALID_DESTINATION','CONSENT_REVOKED','CONSENT_MISSING','OPTED_OUT','UNSUPPORTED_CHANNEL',
       'EXTERNAL_POLICY_PENDING','CHANNEL_DISABLED','RECIPIENT_UNAVAILABLE','PREFERENCE_DISABLED')
    and not exists(select 1 from public.institute_notification_deliveries d
      where d.institute_id=new.institute_id and d.request_id=new.request_id and d.id<>new.id
        and d.status in ('queued','deferred','retry_scheduled','processing')) then
    insert into public.shared_outbox_events(institute_id,event_type,aggregate_type,aggregate_id,event_version,payload,idempotency_key)
    values(new.institute_id,'communication.delivery_terminal_failure','communication_request',new.request_id,1,
      jsonb_build_object('source','system'),'communication:request-failed:'||new.request_id::text)
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.enqueue_terminal_delivery_notice() from public, anon, authenticated;
create trigger trg_com_be_36_terminal_delivery_notice after update of status on public.institute_notification_deliveries
for each row when (old.status is distinct from new.status and new.status='failed')
execute function private.enqueue_terminal_delivery_notice();

-- The existing system template resolver is used for all supported in-app notices.
insert into public.communication_templates(
  ownership_model,institute_id,template_key,event_type,category,channel,language,
  name,subject,content,variable_schema,mandatory_variables,version_number,status,allow_customization,activated_at
) values
('system',null,'subscription.trial_started','subscription.trial_started','subscription','in_app','en','Trial Started','Trial started',
 '{"title":"Trial activated","message":"Your {{plan_name}} trial runs from {{start_date}} to {{due_date}}."}'::jsonb,'["plan_name","start_date","due_date"]'::jsonb,'["plan_name","due_date"]'::jsonb,1,'active',true,now()),
('system',null,'subscription.expiring','subscription.expiring','subscription','in_app','en','Subscription Expiring','Subscription expiring',
 '{"title":"Subscription expiring","message":"Your {{plan_name}} plan expires on {{due_date}}."}'::jsonb,'["plan_name","due_date"]'::jsonb,'["due_date"]'::jsonb,1,'active',true,now()),
('system',null,'subscription.expired','subscription.expired','subscription','in_app','en','Subscription Expired','Subscription expired',
 '{"title":"Subscription expired","message":"Your {{plan_name}} plan expired on {{due_date}}. Review your subscription."}'::jsonb,'["plan_name","due_date"]'::jsonb,'["due_date"]'::jsonb,1,'active',true,now()),
('system',null,'subscription.renewed','subscription.renewed','subscription','in_app','en','Subscription Renewed','Subscription renewed',
 '{"title":"Subscription renewed","message":"Your {{plan_name}} plan is set for {{start_date}} through {{due_date}}."}'::jsonb,'["plan_name","start_date","due_date"]'::jsonb,'["due_date"]'::jsonb,1,'active',true,now()),
('system',null,'communication.credits_depleted','communication.credits_depleted','communication','in_app','en','Credits Depleted','Credits depleted',
 '{"title":"Communication credits depleted","message":"Available communication credits are depleted. Add credits to continue paid delivery."}'::jsonb,'[]'::jsonb,'[]'::jsonb,1,'active',false,now()),
('system',null,'communication.manual_credit_adjusted','communication.manual_credit_adjusted','communication','in_app','en','Credit Adjustment','Credit adjustment',
 '{"title":"Communication credits adjusted","message":"A {{adjustment_direction}} of {{adjustment_amount}} was applied. Reference: {{adjustment_reference}}."}'::jsonb,'["adjustment_direction","adjustment_amount","adjustment_reference"]'::jsonb,'["adjustment_amount"]'::jsonb,1,'active',false,now()),
('system',null,'communication.provider_config_status_changed','communication.provider_config_status_changed','communication','in_app','en','Provider Configuration Issue','Provider configuration issue',
 '{"title":"Provider configuration needs attention","message":"Your {{channel_name}} provider configuration is invalid. Review communication settings."}'::jsonb,'["channel_name"]'::jsonb,'["channel_name"]'::jsonb,1,'active',false,now())
on conflict do nothing;
insert into public.communication_templates(
  ownership_model,institute_id,template_key,event_type,category,channel,language,
  name,subject,content,variable_schema,mandatory_variables,version_number,status,allow_customization,activated_at
) values
('system',null,'subscription.trial_expiring','subscription.expiring','subscription','in_app','en','Trial Expiring','Trial expiring',
 '{"title":"Trial expiring","message":"Your {{plan_name}} trial expires on {{due_date}}."}'::jsonb,'["plan_name","due_date"]'::jsonb,'["due_date"]'::jsonb,1,'active',true,now()),
('system',null,'subscription.trial_expired','subscription.expired','subscription','in_app','en','Trial Expired','Trial expired',
 '{"title":"Trial expired","message":"Your {{plan_name}} trial expired on {{due_date}}. Review your subscription."}'::jsonb,'["plan_name","due_date"]'::jsonb,'["due_date"]'::jsonb,1,'active',true,now())
on conflict do nothing;

-- Shared fenced consumer: business state and recipient eligibility are checked again
-- in the same transaction that writes the notification and completes the outbox event.
create function public.service_handle_com_be36_notification(p_event_id uuid,p_worker_id text,p_fencing_token bigint)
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
  v_owner_auth_id uuid;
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
    if v_sub.trial_ends_at is not null then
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
        'adjustment_reference',left(coalesce(v_ledger.evidence_reference,v_ledger.id::text),80));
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
