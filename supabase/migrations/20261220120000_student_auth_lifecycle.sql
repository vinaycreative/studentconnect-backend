-- Student Portal account lifecycle fields and multi-institute identity support.
alter table public.student_auth
  add column if not exists email_verified_at timestamptz,
  add column if not exists activation_token_hash text,
  add column if not exists activation_expires_at timestamptz,
  add column if not exists password_reset_token_hash text,
  add column if not exists password_reset_expires_at timestamptz,
  add column if not exists suspended_at timestamptz;

alter table public.student_auth_sessions
  add column if not exists ip_address inet,
  add column if not exists user_agent text;

drop index if exists public.uq_students_auth_id;
create index if not exists idx_students_auth_id on public.students(auth_id) where auth_id is not null;
create unique index if not exists uq_student_auth_login_code_lower on public.student_auth(lower(login_code));
create unique index if not exists uq_student_auth_email_lower on public.student_auth(lower(email)) where email is not null;
create index if not exists idx_student_auth_activation_expiry on public.student_auth(activation_expires_at) where activation_token_hash is not null;
create index if not exists idx_student_auth_reset_expiry on public.student_auth(password_reset_expires_at) where password_reset_token_hash is not null;

create table if not exists public.student_auth_events (
  id uuid primary key default gen_random_uuid(),
  auth_id uuid not null references public.student_auth(id) on delete cascade,
  institute_id uuid references public.institutes(id) on delete set null,
  actor_member_id uuid references public.institute_members(id) on delete set null,
  event_type text not null check (event_type in ('activated','activation_resent','access_restricted','access_restored','password_recovery_issued','password_changed','password_reset','login','logout','session_revoked')),
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists idx_student_auth_events_auth_created on public.student_auth_events(auth_id, created_at desc);
alter table public.student_auth_events enable row level security;
revoke all on public.student_auth_events from anon, authenticated;
