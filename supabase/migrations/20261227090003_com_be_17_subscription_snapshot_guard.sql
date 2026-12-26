create or replace function public.service_resolve_communication_usage_period(
  p_institute_id uuid,
  p_channel text,
  p_at timestamptz,
  p_included_allowance_limit bigint,
  p_subscription_id uuid,
  p_plan_version_id uuid,
  p_is_test boolean
) returns public.communication_usage_periods
language plpgsql security definer set search_path = '' as $$
declare
  v_timezone text;
  v_status text;
  v_start timestamptz;
  v_end timestamptz;
  v_period public.communication_usage_periods%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'COMMUNICATION_ACCOUNTING_SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if p_channel not in ('email', 'sms', 'whatsapp') or (p_included_allowance_limit is not null and p_included_allowance_limit < 0) then
    raise exception 'COMMUNICATION_USAGE_PERIOD_INVALID' using errcode = '22023';
  end if;
  select i.timezone, i.status into v_timezone, v_status from public.institutes i where i.id = p_institute_id;
  if not found then raise exception 'INSTITUTE_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'INSTITUTE_UNAVAILABLE' using errcode = '42501'; end if;
  select b.period_start, b.period_end into v_start, v_end
    from public.service_communication_usage_period_bounds(v_timezone, coalesce(p_at, clock_timestamp())) b;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'communication-usage:' || p_institute_id::text || ':' || p_channel || ':' || p_is_test::text, 0));
  select * into v_period from public.communication_usage_periods up
   where up.institute_id = p_institute_id and up.channel = p_channel and up.is_test = p_is_test
     and up.period_start < v_end and up.period_end > v_start
   for update;
  if found then
    if v_period.period_start <> v_start or v_period.period_end <> v_end or v_period.timezone_snapshot <> v_timezone then
      raise exception 'COMMUNICATION_USAGE_TIMEZONE_CHANGED_DURING_PERIOD' using errcode = '23514';
    end if;
    if v_period.included_allowance_limit is distinct from p_included_allowance_limit then
      raise exception 'COMMUNICATION_ALLOWANCE_CHANGED_DURING_PERIOD' using errcode = '23514';
    end if;
    if v_period.subscription_id is distinct from p_subscription_id or v_period.plan_version_id is distinct from p_plan_version_id then
      raise exception 'COMMUNICATION_SUBSCRIPTION_CHANGED_DURING_PERIOD' using errcode = '23514';
    end if;
    return v_period;
  end if;
  insert into public.communication_usage_periods (
    institute_id, channel, period_start, period_end, timezone_snapshot,
    subscription_id, plan_version_id, included_allowance_limit, is_test
  ) values (
    p_institute_id, p_channel, v_start, v_end, v_timezone,
    p_subscription_id, p_plan_version_id, p_included_allowance_limit, p_is_test
  ) returning * into v_period;
  return v_period;
end;
$$;
revoke all on function public.service_resolve_communication_usage_period(uuid,text,timestamptz,bigint,uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.service_resolve_communication_usage_period(uuid,text,timestamptz,bigint,uuid,uuid,boolean) to service_role;;
