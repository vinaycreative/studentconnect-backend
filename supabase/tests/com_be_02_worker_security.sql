do $$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.service_claim_shared_outbox_events(text,integer,integer,integer)',
    'public.service_recover_expired_shared_outbox_events(integer,integer)',
    'public.service_renew_shared_outbox_lease(uuid,text,bigint,integer)',
    'public.service_complete_shared_outbox_event(uuid,text,bigint)',
    'public.service_fail_shared_outbox_event(uuid,text,bigint,boolean,integer,integer,text)'
  ] loop
    if to_regprocedure(v_signature) is null then
      raise exception 'Missing worker RPC: %', v_signature;
    end if;
    if has_function_privilege('anon', v_signature, 'execute')
       or has_function_privilege('authenticated', v_signature, 'execute') then
      raise exception 'Client role can execute worker RPC: %', v_signature;
    end if;
    if not has_function_privilege('service_role', v_signature, 'execute') then
      raise exception 'Service role cannot execute worker RPC: %', v_signature;
    end if;
    if not exists (
      select 1 from pg_proc as proc
       where proc.oid = to_regprocedure(v_signature)
         and proc.prosecdef
         and coalesce(proc.proconfig, array[]::text[]) @> array['search_path=""']::text[]
    ) then
      raise exception 'Worker RPC must be SECURITY DEFINER with an empty search path: %', v_signature;
    end if;
  end loop;

  if has_table_privilege('anon', 'public.shared_outbox_events', 'select')
     or has_table_privilege('authenticated', 'public.shared_outbox_events', 'select') then
    raise exception 'Client roles must not read shared outbox events';
  end if;
end;
$$;
