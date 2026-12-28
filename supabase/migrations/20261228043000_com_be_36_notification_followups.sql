-- COM-BE-36: recipient-aware reminder queueing and terminal failure completion.

create or replace function private.subscription_reminder_reason(p_institute_id uuid,p_subscription_id uuid,p_revision text,p_interval text)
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
  if not private.is_in_app_recipient_eligible(p_institute_id,'subscription.expiring','subscription','member',
    (select m.notification_preferences from public.institutes i join public.institute_members m
      on m.institute_id=i.id and m.id=i.owner_member_id where i.id=p_institute_id)) then return 'PREFERENCE_DISABLED'; end if;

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

-- A later successful delivery can complete the request after an earlier terminal
-- failure; emit the summary when all deliveries are terminal.
create or replace function private.enqueue_terminal_delivery_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.request_id is not null and new.status in ('failed','delivered','read','provider_accepted','suppressed','cancelled')
    and old.status is distinct from new.status
    and exists(select 1 from public.institute_notification_deliveries d
      where d.institute_id=new.institute_id and d.request_id=new.request_id and d.status='failed'
        and coalesce(d.last_error_code,'') not in
          ('INVALID_DESTINATION','CONSENT_REVOKED','CONSENT_MISSING','OPTED_OUT','UNSUPPORTED_CHANNEL',
           'EXTERNAL_POLICY_PENDING','CHANNEL_DISABLED','RECIPIENT_UNAVAILABLE','PREFERENCE_DISABLED'))
    and not exists(select 1 from public.institute_notification_deliveries d
      where d.institute_id=new.institute_id and d.request_id=new.request_id
        and d.status in ('queued','deferred','retry_scheduled','processing')) then
    insert into public.shared_outbox_events(institute_id,event_type,aggregate_type,aggregate_id,event_version,payload,idempotency_key)
    values(new.institute_id,'communication.delivery_terminal_failure','communication_request',new.request_id,1,
      jsonb_build_object('source','system'),'communication:request-failed:'||new.request_id::text)
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.enqueue_terminal_delivery_notice() from public, anon, authenticated;
drop trigger trg_com_be_36_terminal_delivery_notice on public.institute_notification_deliveries;
create trigger trg_com_be_36_terminal_delivery_notice after update of status on public.institute_notification_deliveries
for each row when (old.status is distinct from new.status)
execute function private.enqueue_terminal_delivery_notice();

-- Consent validation uses the same canonical category list as settings.
alter table public.communication_consent_events drop constraint communication_consent_events_category_check;
alter table public.communication_consent_events add constraint communication_consent_events_category_check
  check (category in ('announcement','enquiry','student','fees','attendance','academic','exam','website','communication','subscription'));
