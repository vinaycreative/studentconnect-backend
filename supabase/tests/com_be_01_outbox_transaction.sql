begin;

create temporary table outbox_atomicity_probe (id uuid primary key) on commit drop;

do $$
declare
  v_key text := 'com-be-01-atomicity-' || gen_random_uuid()::text;
  v_aggregate uuid := gen_random_uuid();
  v_failed boolean := false;
begin
  begin
    insert into outbox_atomicity_probe values (v_aggregate);
    perform * from private.enqueue_shared_outbox_event(
      null,
      'platform.subscription.expired',
      'platform_subscription',
      v_aggregate,
      1,
      '{}'::jsonb,
      v_key,
      null
    );
    raise exception using errcode = 'P0001', message = 'OUTBOX_ATOMICITY_PROBE_ROLLBACK';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'OUTBOX_ATOMICITY_PROBE_ROLLBACK' then
      raise;
    end if;
    v_failed := true;
  end;

  if not v_failed then
    raise exception 'Expected atomicity probe to roll back';
  end if;
  if exists (select 1 from outbox_atomicity_probe where id = v_aggregate) then
    raise exception 'Business-side probe row survived rollback';
  end if;
  if exists (select 1 from public.shared_outbox_events where idempotency_key = v_key) then
    raise exception 'Outbox event survived business transaction rollback';
  end if;

  if has_table_privilege('anon', 'public.shared_outbox_events', 'select')
     or has_table_privilege('authenticated', 'public.shared_outbox_events', 'select') then
    raise exception 'Client roles must not read shared outbox events';
  end if;
  if has_function_privilege('anon', 'public.service_publish_outbox_event(uuid,text,text,uuid,integer,jsonb,text,timestamp with time zone)', 'execute')
     or has_function_privilege('authenticated', 'public.service_publish_outbox_event(uuid,text,text,uuid,integer,jsonb,text,timestamp with time zone)', 'execute') then
    raise exception 'Client roles must not execute the outbox publisher';
  end if;
end;
$$;

rollback;
