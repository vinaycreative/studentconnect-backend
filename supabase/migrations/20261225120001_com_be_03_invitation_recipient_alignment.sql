create or replace function public.service_handle_member_invitation_notification(
  p_event_id uuid, p_worker_id text, p_fencing_token bigint
) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_event public.shared_outbox_events%rowtype; v_inv public.institute_member_invitations%rowtype;
begin
  select * into v_event from public.shared_outbox_events where id=p_event_id for update;
  if not found or v_event.status <> 'processing' or v_event.event_type <> 'auth.member_invitation_issued'
     or v_event.event_version <> 1 or v_event.aggregate_type <> 'member_invitation'
     or v_event.locked_by <> p_worker_id or v_event.fencing_token <> p_fencing_token
     or v_event.locked_until <= clock_timestamp() then return false; end if;
  select * into v_inv from public.institute_member_invitations
    where institute_id=v_event.institute_id and id=v_event.aggregate_id;
  if not found then raise exception 'INVITATION_EVENT_AGGREGATE_NOT_FOUND' using errcode='P0002'; end if;
  insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data)
  values (v_inv.institute_id,v_inv.member_id,'member_invitation_issued','Institute invitation',
    'You have been invited to join an institute.','member_invitation_issued:'||v_inv.id::text,
    jsonb_build_object('resource_type','institute_member_invitation','resource_id',v_inv.id,'action','view'))
  on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,
    processed_at=clock_timestamp(),last_error=null
   where id=p_event_id and status='processing' and locked_by=p_worker_id and fencing_token=p_fencing_token
     and locked_until>clock_timestamp();
  return found;
end $$;

revoke all on function public.service_handle_member_invitation_notification(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.service_handle_member_invitation_notification(uuid,text,bigint) to service_role;
