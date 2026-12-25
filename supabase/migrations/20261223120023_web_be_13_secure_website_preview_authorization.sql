-- WEB-BE-13 — single-use preview tickets and short-lived restricted preview sessions.
create table public.website_preview_sessions (
  id uuid primary key default gen_random_uuid(),
  institute_id uuid not null,
  website_id uuid not null,
  member_id uuid not null,
  crm_auth_session_id uuid not null,
  ticket_hash text not null,
  ticket_expires_at timestamptz not null,
  ticket_consumed_at timestamptz,
  credential_hash text,
  preview_expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint fk_website_preview_sessions_website foreign key (institute_id, website_id)
    references public.institute_websites(institute_id, id) on delete cascade,
  constraint fk_website_preview_sessions_member foreign key (institute_id, member_id)
    references public.institute_members(institute_id, id) on delete cascade,
  constraint fk_website_preview_sessions_crm_session foreign key (crm_auth_session_id)
    references public.institute_auth_sessions(id) on delete cascade,
  constraint uq_website_preview_sessions_ticket_hash unique (ticket_hash),
  constraint uq_website_preview_sessions_credential_hash unique (credential_hash),
  constraint chk_website_preview_sessions_ticket_hash check (ticket_hash ~ '^[a-f0-9]{64}$'),
  constraint chk_website_preview_sessions_credential_hash check (credential_hash is null or credential_hash ~ '^[a-f0-9]{64}$'),
  constraint chk_website_preview_sessions_ticket_expiry check (ticket_expires_at > created_at),
  constraint chk_website_preview_sessions_exchange_state check (
    (ticket_consumed_at is null and credential_hash is null and preview_expires_at is null)
    or (ticket_consumed_at is not null and credential_hash is not null and preview_expires_at > ticket_consumed_at)
  )
);
create index idx_website_preview_sessions_ticket_expiry on public.website_preview_sessions(ticket_expires_at);
create index idx_website_preview_sessions_preview_expiry on public.website_preview_sessions(preview_expires_at) where credential_hash is not null;
create index idx_website_preview_sessions_institute_created on public.website_preview_sessions(institute_id, created_at desc);

alter table public.website_preview_sessions enable row level security;
revoke all on public.website_preview_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.website_preview_sessions to service_role;

-- Atomic one-use exchange. Credential hash is written in the same statement as ticket consumption.
create or replace function public.consume_website_preview_ticket(p_ticket_hash text, p_credential_hash text)
returns setof public.website_preview_sessions
language sql security definer set search_path = '' as $$
  update public.website_preview_sessions
     set ticket_consumed_at = now(), credential_hash = p_credential_hash,
         preview_expires_at = now() + interval '10 minutes'
   where ticket_hash = p_ticket_hash
     and ticket_consumed_at is null
     and ticket_expires_at > now()
     and revoked_at is null
     and p_credential_hash ~ '^[a-f0-9]{64}$'
  returning *;
$$;
revoke all on function public.consume_website_preview_ticket(text, text) from public, anon, authenticated;
grant execute on function public.consume_website_preview_ticket(text, text) to service_role;
