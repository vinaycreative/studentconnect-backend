-- Allow platform-managed entitlement overrides on active, scheduled, and
-- unexpired trial subscriptions. Trials are first-class subscriptions and
-- must use the same audited entitlement layer as paid subscriptions.

create or replace function private.validate_platform_subscription_override()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sub_id uuid;
  v_sub_owner uuid;
  v_sub_status text;
  v_sub_ends_at timestamptz;
  v_feature_type text;
  v_feature_status text;
begin
  v_sub_id := case when tg_op = 'DELETE' then old.subscription_id else new.subscription_id end;

  select s.owner_auth_id, s.status, s.ends_at
    into v_sub_owner, v_sub_status, v_sub_ends_at
  from public.platform_subscriptions s
  where s.id = v_sub_id;

  if not found then
    raise exception 'SUBSCRIPTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_sub_status not in ('active', 'trial', 'scheduled') or v_sub_ends_at <= now() then
    raise exception 'SUBSCRIPTION_NOT_MODIFIABLE: Overrides can only be changed on active, trial, or scheduled subscriptions'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if new.subscription_id is distinct from old.subscription_id
       or new.owner_auth_id is distinct from old.owner_auth_id
       or new.feature_id is distinct from old.feature_id
       or new.created_at is distinct from old.created_at then
      raise exception 'OVERRIDE_IMMUTABLE_KEYS: Override identity fields cannot be modified'
        using errcode = '42501';
    end if;
  end if;

  if new.owner_auth_id <> v_sub_owner then
    raise exception 'OVERRIDE_OWNER_MISMATCH: Override owner_auth_id must match parent subscription'
      using errcode = '23514';
  end if;

  select f.feature_type, f.status
    into v_feature_type, v_feature_status
  from public.platform_features f
  where f.id = new.feature_id;

  if not found or (tg_op = 'INSERT' and v_feature_status = 'archived') then
    raise exception 'INVALID_FEATURE_REFERENCE: Feature not found or archived'
      using errcode = '23503';
  end if;

  if v_feature_type = 'boolean' and new.limit_value is not null then
    raise exception 'BOOLEAN_FEATURE_LIMIT_MUST_BE_NULL: Boolean feature overrides must have a null limit_value'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.validate_platform_subscription_override() from public, anon, authenticated;
