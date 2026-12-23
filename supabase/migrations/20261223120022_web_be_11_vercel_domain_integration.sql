alter table public.website_domains
  add column provider_verification jsonb not null default '[]'::jsonb,
  add column provider_dns_instructions jsonb not null default '[]'::jsonb,
  add column provider_verified_at timestamptz,
  add column provider_operation_id uuid not null default gen_random_uuid(),
  add column provider_operation_pending boolean not null default false,
  add column provider_cleanup_pending boolean not null default false;

alter table public.website_domains
  add constraint website_domains_provider_verification_array check (jsonb_typeof(provider_verification) = 'array'),
  add constraint website_domains_provider_dns_array check (jsonb_typeof(provider_dns_instructions) = 'array');

drop index public.website_domains_live_hostname_uq;
create unique index website_domains_live_hostname_uq on public.website_domains(hostname)
  where status <> 'disconnected' or provider_cleanup_pending;

drop function public.register_website_domain(uuid,uuid,text,text,text);
create function public.register_website_domain(p_website_id uuid,p_actor_member_id uuid,p_hostname text,p_registrable_domain text,p_token text)
returns public.website_domains language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_member boolean;v_count integer;v_existing public.website_domains;v_result public.website_domains;v_reconnect boolean:=false;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_CONFIGURED' using errcode='P0002'; end if;
  select exists(select 1 from public.institute_members where id=p_actor_member_id and institute_id=v_institute and status='active') into v_member;
  if not v_member then raise exception 'WEBSITE_DOMAIN_ACTOR_INVALID' using errcode='42501'; end if;
  update public.website_domains set status='disconnected',is_primary=false,verification_token=null,ownership_verified_at=null,routing_verified_at=null,ssl_ready_at=null,provider_domain_id=null,error_code=null,updated_at=now()
    where hostname=p_hostname and status in ('pending_verification','pending_dns') and created_at < now()-interval '30 days'
      and provider_domain_id is null and not provider_operation_pending and not provider_cleanup_pending;
  select * into v_existing from public.website_domains where website_id=p_website_id and hostname=p_hostname for update;
  if found and v_existing.status <> 'disconnected' then return v_existing; end if;
  v_reconnect:=found and v_existing.status='disconnected';
  if v_reconnect and v_existing.provider_cleanup_pending then raise exception 'WEBSITE_DOMAIN_CLEANUP_PENDING' using errcode='22023'; end if;
  select count(*) into v_count from public.website_domains where website_id=p_website_id and (status <> 'disconnected' or provider_cleanup_pending);
  if v_count >= 2 then raise exception 'WEBSITE_DOMAIN_LIMIT_REACHED' using errcode='22023'; end if;
  if v_count = 1 and not exists (
    select 1 from public.website_domains d where d.website_id=p_website_id and (d.status <> 'disconnected' or d.provider_cleanup_pending)
      and d.registrable_domain=p_registrable_domain and p_hostname in (p_registrable_domain,'www.'||p_registrable_domain)
      and d.hostname in (p_registrable_domain,'www.'||p_registrable_domain) and d.hostname<>p_hostname
  ) then raise exception 'WEBSITE_DOMAIN_PAIR_INVALID' using errcode='22023'; end if;
  if v_reconnect then
    update public.website_domains set status='pending_verification',is_primary=false,verification_token=p_token,ownership_verified_at=null,routing_verified_at=null,ssl_ready_at=null,provider_domain_id=null,provider_verification='[]'::jsonb,provider_dns_instructions='[]'::jsonb,provider_verified_at=null,provider_operation_id=gen_random_uuid(),provider_operation_pending=false,provider_cleanup_pending=false,registrable_domain=p_registrable_domain,last_checked_at=null,error_code=null,created_at=now(),updated_at=now()
      where id=v_existing.id returning * into v_result;
    return v_result;
  end if;
  insert into public.website_domains(website_id,hostname,registrable_domain,verification_token) values(p_website_id,p_hostname,p_registrable_domain,p_token) returning * into v_result;
  return v_result;
exception when unique_violation then raise exception 'WEBSITE_DOMAIN_UNAVAILABLE' using errcode='23505';
end $$;
revoke all on function public.register_website_domain(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.register_website_domain(uuid,uuid,text,text,text) to service_role;

drop function public.disconnect_website_domain(uuid,uuid,uuid);
create function public.disconnect_website_domain(p_website_id uuid,p_actor_member_id uuid,p_domain_id uuid)
returns public.website_domains language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_result public.website_domains;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_CONFIGURED' using errcode='P0002'; end if;
  if not exists(select 1 from public.institute_members where id=p_actor_member_id and institute_id=v_institute and status='active') then raise exception 'WEBSITE_DOMAIN_ACTOR_INVALID' using errcode='42501'; end if;
  update public.website_domains set status='disconnected',is_primary=false,verification_token=null,ownership_verified_at=null,routing_verified_at=null,ssl_ready_at=null,provider_verified_at=null,provider_verification='[]'::jsonb,provider_dns_instructions='[]'::jsonb,provider_cleanup_pending=(provider_domain_id is not null or provider_operation_pending),provider_operation_id=gen_random_uuid(),last_checked_at=now(),error_code=null,updated_at=now()
    where id=p_domain_id and website_id=p_website_id and status <> 'disconnected' returning * into v_result;
  if not found then raise exception 'WEBSITE_DOMAIN_NOT_FOUND' using errcode='P0002'; end if;
  return v_result;
end $$;
revoke all on function public.disconnect_website_domain(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.disconnect_website_domain(uuid,uuid,uuid) to service_role;
