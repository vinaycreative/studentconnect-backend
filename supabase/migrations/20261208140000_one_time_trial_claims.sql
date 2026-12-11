-- Permanently records that an owner has consumed the one-time trial.
-- The claim is separate from subscription status so expiry cannot make it reusable.

create table public.platform_subscription_trial_claims (
  id uuid primary key default gen_random_uuid(),
  owner_auth_id uuid not null,
  subscription_id uuid not null,
  plan_version_id uuid not null,
  claimed_at timestamptz not null default now(),
  trial_ends_at timestamptz not null,
  email_verified_at timestamptz not null,
  phone_verified_at timestamptz null,
  created_at timestamptz not null default now(),

  constraint uq_platform_trial_claims_owner unique (owner_auth_id),
  constraint uq_platform_trial_claims_subscription unique (subscription_id),
  constraint fk_platform_trial_claims_owner
    foreign key (owner_auth_id) references public.institute_auth (id) on delete restrict,
  constraint fk_platform_trial_claims_subscription
    foreign key (owner_auth_id, subscription_id)
    references public.platform_subscriptions (owner_auth_id, id) on delete restrict,
  constraint fk_platform_trial_claims_plan_version
    foreign key (plan_version_id) references public.platform_plan_versions (id) on delete restrict,
  constraint chk_platform_trial_claims_period
    check (trial_ends_at > claimed_at)
);

create index idx_platform_trial_claims_subscription
  on public.platform_subscription_trial_claims (subscription_id);

alter table public.platform_subscription_trial_claims enable row level security;

create or replace function private.protect_platform_trial_claim()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'TRIAL_CLAIM_IMMUTABLE: Trial claim records cannot be modified'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_platform_trial_claims_immutable
  before update or delete on public.platform_subscription_trial_claims
  for each row
  execute function private.protect_platform_trial_claim();

-- Preserve any already-created trial subscriptions when this audit table is introduced.
insert into public.platform_subscription_trial_claims (
  owner_auth_id,
  subscription_id,
  plan_version_id,
  claimed_at,
  trial_ends_at,
  email_verified_at,
  phone_verified_at
)
select
  s.owner_auth_id,
  s.id,
  s.plan_version_id,
  s.starts_at,
  coalesce(s.trial_ends_at, s.ends_at),
  a.email_verified_at,
  a.phone_verified_at
from public.platform_subscriptions s
inner join public.platform_plan_versions v on v.id = s.plan_version_id
inner join public.platform_plans p on p.id = v.plan_id
inner join public.institute_auth a on a.id = s.owner_auth_id
where p.code = 'trial'
  and s.trial_ends_at is not null
on conflict (owner_auth_id) do nothing;

create or replace function public.service_claim_owner_trial(p_owner_auth_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner public.institute_auth%rowtype;
  v_existing public.platform_subscription_trial_claims%rowtype;
  v_version public.platform_plan_versions%rowtype;
  v_trial_days integer;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_subscription public.platform_subscriptions%rowtype;
  v_claim public.platform_subscription_trial_claims%rowtype;
begin
  select * into v_owner
  from public.institute_auth
  where id = p_owner_auth_id
  for update;

  if not found then
    raise exception 'OWNER_ACCOUNT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_owner.status <> 'active' or v_owner.email_verified_at is null then
    raise exception 'TRIAL_REQUIRES_VERIFIED_ACTIVE_ACCOUNT'
      using errcode = '42501';
  end if;

  select * into v_existing
  from public.platform_subscription_trial_claims
  where owner_auth_id = p_owner_auth_id;

  if found then
    return jsonb_build_object(
      'already_claimed', true,
      'claim_id', v_existing.id,
      'subscription_id', v_existing.subscription_id,
      'claimed_at', v_existing.claimed_at,
      'trial_ends_at', v_existing.trial_ends_at
    );
  end if;

  if exists (select 1 from public.platform_subscriptions where owner_auth_id = p_owner_auth_id) then
    raise exception 'TRIAL_NOT_ELIGIBLE: Owner already has subscription history'
      using errcode = '23505';
  end if;

  select v.* into v_version
  from public.platform_plan_versions v
  inner join public.platform_plans p on p.id = v.plan_id
  where p.code = 'trial'
    and p.status = 'active'
    and v.status = 'published'
    and v.effective_from <= now()
  order by v.version_number desc
  limit 1;

  if not found or coalesce(v_version.trial_days, 0) <= 0 then
    raise exception 'TRIAL_PLAN_UNAVAILABLE' using errcode = 'P0002';
  end if;

  v_trial_days := v_version.trial_days;
  v_starts_at := now();
  v_ends_at := v_starts_at + make_interval(days => v_trial_days);

  insert into public.platform_subscriptions (
    owner_auth_id, plan_version_id, subscription_code, agreed_price,
    currency, billing_interval, starts_at, ends_at, trial_ends_at,
    auto_renew, status
  ) values (
    p_owner_auth_id, v_version.id, private.allocate_subscription_code(), 0,
    v_version.currency, v_version.billing_interval, v_starts_at, v_ends_at,
    v_ends_at, false, 'trial'
  )
  returning * into v_subscription;

  insert into public.platform_subscription_trial_claims (
    owner_auth_id, subscription_id, plan_version_id, claimed_at,
    trial_ends_at, email_verified_at, phone_verified_at
  ) values (
    p_owner_auth_id, v_subscription.id, v_version.id, v_starts_at,
    v_ends_at, v_owner.email_verified_at, v_owner.phone_verified_at
  )
  returning * into v_claim;

  return jsonb_build_object(
    'already_claimed', false,
    'claim_id', v_claim.id,
    'subscription_id', v_subscription.id,
    'claimed_at', v_claim.claimed_at,
    'trial_ends_at', v_claim.trial_ends_at
  );
end;
$$;

revoke all on function public.service_claim_owner_trial(uuid) from public, anon, authenticated;
grant execute on function public.service_claim_owner_trial(uuid) to service_role;
