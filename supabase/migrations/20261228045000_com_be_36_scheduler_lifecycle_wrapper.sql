-- COM-BE-36: the communication scheduler is a service-role caller, while the
-- platform-facing sync RPC checks an authenticated platform actor. Reuse the
-- authoritative private lifecycle under a bounded service-only entry point.
create function public.service_sync_due_subscription_lifecycles(p_batch_size integer default 100)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_result jsonb; v_expired integer:=0; v_activated integer:=0;
begin
  if auth.role()<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501'; end if;
  for v_owner in
    select a.id from public.institute_auth a
    where exists(select 1 from public.platform_subscriptions s where s.owner_auth_id=a.id
      and ((s.status in ('active','trial','past_due') and s.ends_at<=now())
        or (s.status='scheduled' and s.starts_at<=now())))
    order by a.id limit least(greatest(p_batch_size,1),500)
    for update skip locked
  loop
    v_result:=private.sync_owner_subscription_lifecycle(v_owner);
    v_expired:=v_expired+coalesce((v_result->>'expired_count')::integer,0);
    v_activated:=v_activated+coalesce((v_result->>'activated_count')::integer,0);
  end loop;
  return jsonb_build_object('expired_count',v_expired,'activated_count',v_activated);
end $$;
revoke all on function public.service_sync_due_subscription_lifecycles(integer) from public, anon, authenticated;
grant execute on function public.service_sync_due_subscription_lifecycles(integer) to service_role;
