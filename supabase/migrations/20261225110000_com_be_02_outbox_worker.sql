-- Atomic outbox worker claims and lease/fencing guarded transitions.

create or replace function public.service_claim_shared_outbox_events(
  p_worker_id text,
  p_batch_size integer,
  p_lease_seconds integer,
  p_max_attempts integer
)
returns setof public.shared_outbox_events
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$'
     or p_batch_size is null or p_batch_size not between 1 and 500
     or p_lease_seconds is null or p_lease_seconds not between 1 and 3600
     or p_max_attempts is null or p_max_attempts not between 1 and 100 then
    raise exception using errcode = '22023', message = 'OUTBOX_WORKER_ARGUMENT_INVALID';
  end if;

  return query
  with candidates as (
    select event.id
      from public.shared_outbox_events as event
     where event.status = 'pending'
       and event.available_at <= clock_timestamp()
       and event.attempt_count < p_max_attempts
     order by event.available_at, event.created_at, event.id
     for update of event skip locked
     limit p_batch_size
  ), claimed as (
    update public.shared_outbox_events as event
       set status = 'processing',
           locked_by = p_worker_id,
           locked_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
           fencing_token = event.fencing_token + 1,
           attempt_count = event.attempt_count + 1
      from candidates
     where event.id = candidates.id
       and event.status = 'pending'
    returning event.*
  )
  select claimed.* from claimed order by claimed.available_at, claimed.created_at, claimed.id;
end;
$$;

create or replace function public.service_recover_expired_shared_outbox_events(
  p_batch_size integer,
  p_max_attempts integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_requeued integer;
  v_failed integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_batch_size is null or p_batch_size not between 1 and 500
     or p_max_attempts is null or p_max_attempts not between 1 and 100 then
    raise exception using errcode = '22023', message = 'OUTBOX_WORKER_ARGUMENT_INVALID';
  end if;

  with candidates as (
    select event.id
      from public.shared_outbox_events as event
     where event.status = 'processing'
       and event.locked_until <= clock_timestamp()
     order by event.locked_until, event.created_at, event.id
     for update of event skip locked
     limit p_batch_size
  ), recovered as (
    update public.shared_outbox_events as event
       set status = case when event.attempt_count >= p_max_attempts then 'failed' else 'pending' end,
           available_at = case when event.attempt_count >= p_max_attempts then event.available_at else clock_timestamp() end,
           locked_by = null,
           locked_until = null,
           last_error = case when event.attempt_count >= p_max_attempts
             then 'LEASE_EXPIRED_RETRY_EXHAUSTED' else 'LEASE_EXPIRED_REQUEUED' end
      from candidates
     where event.id = candidates.id
       and event.status = 'processing'
       and event.locked_until <= clock_timestamp()
    returning event.status
  )
  select count(*) filter (where status = 'pending')::integer,
         count(*) filter (where status = 'failed')::integer
    into v_requeued, v_failed
    from recovered;

  return jsonb_build_object('requeued_count', coalesce(v_requeued, 0), 'failed_count', coalesce(v_failed, 0));
end;
$$;

create or replace function public.service_renew_shared_outbox_lease(
  p_event_id uuid,
  p_worker_id text,
  p_fencing_token bigint,
  p_lease_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$'
     or p_event_id is null or p_fencing_token is null or p_fencing_token < 1
     or p_lease_seconds is null or p_lease_seconds not between 1 and 3600 then
    raise exception using errcode = '22023', message = 'OUTBOX_WORKER_ARGUMENT_INVALID';
  end if;

  update public.shared_outbox_events
     set locked_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
   where id = p_event_id
     and status = 'processing'
     and locked_by = p_worker_id
     and fencing_token = p_fencing_token
     and locked_until > clock_timestamp();
  return found;
end;
$$;

create or replace function public.service_complete_shared_outbox_event(
  p_event_id uuid,
  p_worker_id text,
  p_fencing_token bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$'
     or p_event_id is null or p_fencing_token is null or p_fencing_token < 1 then
    raise exception using errcode = '22023', message = 'OUTBOX_WORKER_ARGUMENT_INVALID';
  end if;

  update public.shared_outbox_events
     set status = 'processed',
         processed_at = clock_timestamp(),
         locked_by = null,
         locked_until = null,
         last_error = null
   where id = p_event_id
     and status = 'processing'
     and locked_by = p_worker_id
     and fencing_token = p_fencing_token
     and locked_until > clock_timestamp();
  return found;
end;
$$;

create or replace function public.service_fail_shared_outbox_event(
  p_event_id uuid,
  p_worker_id text,
  p_fencing_token bigint,
  p_retryable boolean,
  p_max_attempts integer,
  p_retry_delay_ms integer,
  p_error_code text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'OUTBOX_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[A-Za-z0-9._:-]{1,128}$'
     or p_event_id is null or p_fencing_token is null or p_fencing_token < 1
     or p_retryable is null or p_max_attempts is null or p_max_attempts not between 1 and 100
     or p_retry_delay_ms is null or p_retry_delay_ms not between 0 and 86400000
     or p_error_code is null or p_error_code !~ '^[A-Z][A-Z0-9_]{0,79}$' then
    raise exception using errcode = '22023', message = 'OUTBOX_WORKER_ARGUMENT_INVALID';
  end if;

  update public.shared_outbox_events
     set status = case when p_retryable and attempt_count < p_max_attempts then 'pending' else 'failed' end,
         available_at = case when p_retryable and attempt_count < p_max_attempts
           then clock_timestamp() + make_interval(secs => p_retry_delay_ms::double precision / 1000.0)
           else available_at end,
         locked_by = null,
         locked_until = null,
         last_error = p_error_code
   where id = p_event_id
     and status = 'processing'
     and locked_by = p_worker_id
     and fencing_token = p_fencing_token
     and locked_until > clock_timestamp()
  returning status into v_status;

  return v_status;
end;
$$;

revoke all on function public.service_claim_shared_outbox_events(text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.service_recover_expired_shared_outbox_events(integer, integer) from public, anon, authenticated;
revoke all on function public.service_renew_shared_outbox_lease(uuid, text, bigint, integer) from public, anon, authenticated;
revoke all on function public.service_complete_shared_outbox_event(uuid, text, bigint) from public, anon, authenticated;
revoke all on function public.service_fail_shared_outbox_event(uuid, text, bigint, boolean, integer, integer, text) from public, anon, authenticated;

grant execute on function public.service_claim_shared_outbox_events(text, integer, integer, integer) to service_role;
grant execute on function public.service_recover_expired_shared_outbox_events(integer, integer) to service_role;
grant execute on function public.service_renew_shared_outbox_lease(uuid, text, bigint, integer) to service_role;
grant execute on function public.service_complete_shared_outbox_event(uuid, text, bigint) to service_role;
grant execute on function public.service_fail_shared_outbox_event(uuid, text, bigint, boolean, integer, integer, text) to service_role;
