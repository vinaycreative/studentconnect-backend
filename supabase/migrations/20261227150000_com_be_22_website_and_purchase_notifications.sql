-- COM-BE-22 — bridge supported website publication and verified purchase
-- transitions into existing, owner-scoped CRM in-app notifications.

create or replace function private.emit_website_publication_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'published' and new.published_revision is not null
     and (old.status is distinct from 'published'
       or old.published_revision is distinct from new.published_revision) then
    perform private.enqueue_shared_outbox_event(
      new.institute_id, 'website.publication_changed', 'institute_website', new.id, 1,
      jsonb_build_object('source','system','revision',new.published_revision),
      'website.publication_changed:'||new.id::text||':'||new.published_revision::text, new.published_at
    );
  end if;
  return new;
end $$;

revoke all on function private.emit_website_publication_event() from public, anon, authenticated;
create trigger trg_com_be22_website_publication_outbox
  after update of status, published_revision on public.institute_websites
  for each row execute function private.emit_website_publication_event();

create or replace function public.service_handle_com_be22_owner_notification(
  p_event_id uuid, p_worker_id text, p_fencing_token bigint
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_event public.shared_outbox_events%rowtype;
  v_institute_id uuid;
  v_owner_member_id uuid;
  v_title text;
  v_message text;
  v_event_key text;
  v_resource_type text;
  v_resource_id uuid;
  v_amount bigint;
  v_purchase_reference text;
begin
  select * into v_event from public.shared_outbox_events where id = p_event_id for update;
  if not found or v_event.status <> 'processing' or v_event.event_version <> 1
     or v_event.locked_by <> p_worker_id or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= clock_timestamp()
     or v_event.event_type not in ('website.publication_changed','communication.purchase_confirmed') then
    return false;
  end if;

  if v_event.event_type = 'website.publication_changed' then
    select w.institute_id, i.owner_member_id into v_institute_id, v_owner_member_id
      from public.institute_websites w join public.institutes i on i.id = w.institute_id
      join public.institute_members m on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
     where w.id = v_event.aggregate_id and w.institute_id = v_event.institute_id
       and w.status = 'published' and w.published_revision = (v_event.payload->>'revision')::integer;
    if v_owner_member_id is not null then
      v_title := 'Website published';
      v_message := 'Your institute website publication is live.';
      v_event_key := 'website_published:'||v_event.aggregate_id::text||':'||(v_event.payload->>'revision');
      v_resource_type := 'institute_website';
      v_resource_id := v_event.aggregate_id;
    end if;
  else
    select p.institute_id, i.owner_member_id, p.requested_credit_paise, p.purchase_reference
      into v_institute_id, v_owner_member_id, v_amount, v_purchase_reference
      from public.communication_credit_purchases p
      join public.institutes i on i.id = p.institute_id
      join public.institute_members m on m.institute_id = i.id and m.id = i.owner_member_id and m.status = 'active'
      join public.communication_credit_ledger l on l.institute_id = p.institute_id and l.id = p.ledger_entry_id
     where p.id = v_event.aggregate_id and p.institute_id = v_event.institute_id
       and p.purchase_status = 'paid' and p.payment_status = 'captured' and p.funding_status = 'funded'
       and l.credit_purchase_id = p.id and l.transaction_type in ('verified_funding','test_funding','verified_test_purchase');
    if v_owner_member_id is not null then
      v_title := 'Communication credits purchased';
      v_message := 'Purchase '||v_purchase_reference||' added INR '||(v_amount::numeric / 100)::text||' of communication credits.';
      v_event_key := 'communication_purchase_confirmed:'||v_event.aggregate_id::text;
      v_resource_type := 'communication_credit_purchase';
      v_resource_id := v_event.aggregate_id;
    end if;
  end if;

  if v_owner_member_id is not null then
    insert into public.institute_notifications(
      institute_id, member_id, notification_type, title, message, event_key, action_data
    ) values (
      v_institute_id, v_owner_member_id, v_event.event_type, v_title, v_message, v_event_key,
      jsonb_build_object('resource_type',v_resource_type,'resource_id',v_resource_id,'action','view')
    ) on conflict (institute_id, member_id, event_key) where member_id is not null do nothing;
  end if;

  update public.shared_outbox_events set status='processed', locked_by=null, locked_until=null,
    processed_at=clock_timestamp(), last_error=null
   where id=p_event_id and status='processing' and locked_by=p_worker_id
     and fencing_token=p_fencing_token and locked_until>clock_timestamp();
  return found;
end $$;

revoke all on function public.service_handle_com_be22_owner_notification(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.service_handle_com_be22_owner_notification(uuid,text,bigint) to service_role;
