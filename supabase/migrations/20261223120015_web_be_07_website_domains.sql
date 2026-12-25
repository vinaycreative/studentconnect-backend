create table public.website_domains (
  id uuid primary key default gen_random_uuid(),
  website_id uuid not null references public.institute_websites(id) on delete restrict,
  hostname text not null,
  registrable_domain text not null,
  status text not null default 'pending_verification',
  is_primary boolean not null default false,
  verification_token text,
  ownership_verified_at timestamptz,
  routing_verified_at timestamptz,
  ssl_ready_at timestamptz,
  provider_domain_id text,
  last_checked_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_domains_hostname_format check (
    hostname = lower(hostname) and length(hostname) between 1 and 253 and hostname !~ '[^a-z0-9.-]'
  ),
  constraint website_domains_registrable_format check (registrable_domain = lower(registrable_domain) and length(registrable_domain) between 1 and 253 and registrable_domain !~ '[^a-z0-9.-]'),
  constraint website_domains_status_check check (status in ('pending_verification','pending_dns','provisioning_ssl','active','error','disconnected')),
  constraint website_domains_active_verified check (status <> 'active' or (ownership_verified_at is not null and routing_verified_at is not null and ssl_ready_at is not null)),
  constraint website_domains_disconnected_not_primary check (status <> 'disconnected' or not is_primary),
  constraint website_domains_pending_has_challenge check (status not in ('pending_verification','pending_dns') or verification_token is not null)
);

create unique index website_domains_live_hostname_uq on public.website_domains(hostname) where status <> 'disconnected';
create unique index website_domains_verification_token_uq on public.website_domains(verification_token) where verification_token is not null;
create unique index website_domains_one_primary_uq on public.website_domains(website_id) where is_primary and status = 'active';
create index website_domains_website_created_idx on public.website_domains(website_id, created_at);
alter table public.website_domains enable row level security;
revoke all on public.website_domains from public, anon, authenticated;
grant select, insert, update on public.website_domains to service_role;

create or replace function public.register_website_domain(p_website_id uuid,p_actor_member_id uuid,p_hostname text,p_registrable_domain text,p_token text)
returns public.website_domains language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_member boolean;v_count integer;v_existing public.website_domains;v_result public.website_domains;v_reconnect boolean:=false;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_CONFIGURED' using errcode='P0002'; end if;
  select exists(select 1 from public.institute_members where id=p_actor_member_id and institute_id=v_institute and status='active') into v_member;
  if not v_member then raise exception 'WEBSITE_DOMAIN_ACTOR_INVALID' using errcode='42501'; end if;
  update public.website_domains set status='disconnected',is_primary=false,verification_token=null,ownership_verified_at=null,routing_verified_at=null,ssl_ready_at=null,provider_domain_id=null,error_code=null,updated_at=now()
    where hostname=p_hostname and status in ('pending_verification','pending_dns') and created_at < now()-interval '30 days';
  select * into v_existing from public.website_domains where website_id=p_website_id and hostname=p_hostname;
  if found and v_existing.status <> 'disconnected' then return v_existing; end if;
  v_reconnect:=found and v_existing.status='disconnected';
  select count(*) into v_count from public.website_domains where website_id=p_website_id and status <> 'disconnected';
  if v_count >= 2 then raise exception 'WEBSITE_DOMAIN_LIMIT_REACHED' using errcode='22023'; end if;
  if v_count = 1 and not exists (
    select 1 from public.website_domains d where d.website_id=p_website_id and d.status <> 'disconnected'
      and d.registrable_domain=p_registrable_domain and p_hostname in (p_registrable_domain,'www.'||p_registrable_domain)
      and d.hostname in (p_registrable_domain,'www.'||p_registrable_domain) and d.hostname<>p_hostname
  ) then raise exception 'WEBSITE_DOMAIN_PAIR_INVALID' using errcode='22023'; end if;
  if v_reconnect then
    update public.website_domains set status='pending_verification',is_primary=false,verification_token=p_token,ownership_verified_at=null,routing_verified_at=null,ssl_ready_at=null,registrable_domain=p_registrable_domain,last_checked_at=null,error_code=null,created_at=now(),updated_at=now()
      where id=v_existing.id returning * into v_result;
    return v_result;
  end if;
  insert into public.website_domains(website_id,hostname,registrable_domain,verification_token) values(p_website_id,p_hostname,p_registrable_domain,p_token) returning * into v_result;
  return v_result;
exception when unique_violation then raise exception 'WEBSITE_DOMAIN_UNAVAILABLE' using errcode='23505';
end $$;
revoke all on function public.register_website_domain(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.register_website_domain(uuid,uuid,text,text,text) to service_role;

create or replace function public.select_website_primary_domain(p_website_id uuid,p_actor_member_id uuid,p_domain_id uuid)
returns public.website_domains language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_result public.website_domains;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_CONFIGURED' using errcode='P0002'; end if;
  if not exists(select 1 from public.institute_members where id=p_actor_member_id and institute_id=v_institute and status='active') then raise exception 'WEBSITE_DOMAIN_ACTOR_INVALID' using errcode='42501'; end if;
  if p_domain_id is null then update public.website_domains set is_primary=false,updated_at=now() where website_id=p_website_id and is_primary; return null; end if;
  update public.website_domains set is_primary=false,updated_at=now() where website_id=p_website_id and is_primary;
  update public.website_domains set is_primary=true,updated_at=now() where id=p_domain_id and website_id=p_website_id and status='active' and ownership_verified_at is not null and routing_verified_at is not null and ssl_ready_at is not null returning * into v_result;
  if not found then raise exception 'WEBSITE_DOMAIN_NOT_ELIGIBLE' using errcode='22023'; end if;
  return v_result;
end $$;
revoke all on function public.select_website_primary_domain(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.select_website_primary_domain(uuid,uuid,uuid) to service_role;

create or replace function public.disconnect_website_domain(p_website_id uuid,p_actor_member_id uuid,p_domain_id uuid)
returns public.website_domains language plpgsql security definer set search_path='' as $$
declare v_institute uuid;v_result public.website_domains;
begin
  select institute_id into v_institute from public.institute_websites where id=p_website_id for update;
  if not found then raise exception 'WEBSITE_NOT_CONFIGURED' using errcode='P0002'; end if;
  if not exists(select 1 from public.institute_members where id=p_actor_member_id and institute_id=v_institute and status='active') then raise exception 'WEBSITE_DOMAIN_ACTOR_INVALID' using errcode='42501'; end if;
  update public.website_domains set status='disconnected',is_primary=false,verification_token=null,ownership_verified_at=null,routing_verified_at=null,ssl_ready_at=null,last_checked_at=now(),error_code=null,updated_at=now()
    where id=p_domain_id and website_id=p_website_id and status <> 'disconnected' returning * into v_result;
  if not found then raise exception 'WEBSITE_DOMAIN_NOT_FOUND' using errcode='P0002'; end if;
  return v_result;
end $$;
revoke all on function public.disconnect_website_domain(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.disconnect_website_domain(uuid,uuid,uuid) to service_role;
