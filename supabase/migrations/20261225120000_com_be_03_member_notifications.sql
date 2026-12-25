create index idx_notification_member_created
  on public.institute_notifications(institute_id, member_id, created_at desc, id desc)
  where member_id is not null;

create index idx_notification_member_unread
  on public.institute_notifications(institute_id, member_id, created_at desc, id desc)
  where member_id is not null and read_at is null;

create policy member_own_notifications_read on public.institute_notifications
  for select to authenticated
  using (
    student_id is null
    and member_id = private.current_institute_member_id(institute_id)
  );

create policy member_own_notifications_update on public.institute_notifications
  for update to authenticated
  using (
    student_id is null
    and member_id = private.current_institute_member_id(institute_id)
  )
  with check (
    student_id is null
    and member_id = private.current_institute_member_id(institute_id)
  );

create or replace function public.service_create_member_notifications(
  p_institute_id uuid,
  p_member_ids uuid[],
  p_notification_type text,
  p_title text,
  p_message text,
  p_event_key text,
  p_action_data jsonb default '{}'::jsonb,
  p_expires_at timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_created integer;
begin
  if p_institute_id is null or p_member_ids is null or cardinality(p_member_ids) = 0
     or p_notification_type !~ '^[a-z][a-z0-9_]{0,79}$'
     or length(btrim(p_title)) not between 1 and 200
     or length(btrim(p_message)) not between 1 and 2000
     or p_event_key !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'
     or jsonb_typeof(p_action_data) <> 'object' then
    raise exception 'INVALID_NOTIFICATION' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x), '{}'::uuid[]) into v_ids from unnest(p_member_ids) x;
  if exists (
    select 1 from unnest(v_ids) x
    left join public.institute_members m on m.institute_id = p_institute_id and m.id = x
    where m.id is null
  ) then raise exception 'INVALID_NOTIFICATION_RECIPIENT' using errcode = '23503'; end if;
  insert into public.institute_notifications(institute_id,member_id,notification_type,title,message,event_key,action_data,expires_at)
  select p_institute_id, x, p_notification_type, btrim(p_title), btrim(p_message), p_event_key, p_action_data, p_expires_at
    from unnest(v_ids) x on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
  get diagnostics v_created = row_count;
  return jsonb_build_object('created_count',v_created,'recipient_count',cardinality(v_ids));
end $$;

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
  values (v_inv.institute_id,v_inv.invited_by_member_id,'member_invitation_issued','Invitation sent',
    'The institute member invitation was sent.','member_invitation_issued:'||v_inv.id::text,
    jsonb_build_object('resource_type','institute_member_invitation','resource_id',v_inv.id,'action','view'))
  on conflict (institute_id,member_id,event_key) where member_id is not null do nothing;
  update public.shared_outbox_events set status='processed',locked_by=null,locked_until=null,
    processed_at=clock_timestamp(),last_error=null
   where id=p_event_id and status='processing' and locked_by=p_worker_id and fencing_token=p_fencing_token
     and locked_until>clock_timestamp();
  return found;
end $$;

revoke all on function public.service_create_member_notifications(uuid,uuid[],text,text,text,text,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function public.service_handle_member_invitation_notification(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.service_create_member_notifications(uuid,uuid[],text,text,text,text,jsonb,timestamptz) to service_role;
grant execute on function public.service_handle_member_invitation_notification(uuid,text,bigint) to service_role;
