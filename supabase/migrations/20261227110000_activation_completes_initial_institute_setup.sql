-- Complete account activation, initial institute setup, and trial claim atomically.
-- Called only by the trusted API after hashing the supplied password.
create or replace function public.service_activate_institute_owner(
  p_auth_id uuid,
  p_token_hash text,
  p_password_hash text,
  p_verified_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner public.institute_auth%rowtype;
  v_trial jsonb;
  v_updated_institutes integer;
begin
  select * into v_owner
  from public.institute_auth
  where id = p_auth_id
  for update;

  if not found
    or v_owner.status <> 'pending'
    or v_owner.email_verified_at is not null
    or v_owner.activation_token_hash is distinct from p_token_hash
    or v_owner.activation_token_expires_at is null
    or v_owner.activation_token_expires_at <= p_verified_at
  then
    raise exception 'INVALID_ACTIVATION_TOKEN' using errcode = '22023';
  end if;

  update public.institutes i
  set status = 'active',
      settings = (case when jsonb_typeof(i.settings) = 'object' then i.settings else '{}'::jsonb end)
        || jsonb_build_object(
          'onboarding', jsonb_build_object(
            'completed', true,
            'completed_at', p_verified_at
          )
        ),
      updated_at = p_verified_at
  from public.institute_members m
  where m.id = i.owner_member_id
    and m.institute_id = i.id
    and m.auth_id = p_auth_id
    and m.status = 'active'
    and i.status = 'pending';

  get diagnostics v_updated_institutes = row_count;
  if v_updated_institutes = 0 then
    raise exception 'INITIAL_INSTITUTE_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.institute_auth
  set password_hash = p_password_hash,
      email_verified_at = p_verified_at,
      status = 'active',
      activation_token_state = 'consumed',
      updated_at = p_verified_at
  where id = p_auth_id;

  v_trial := public.service_claim_owner_trial(p_auth_id);

  return jsonb_build_object(
    'account', jsonb_build_object(
      'id', v_owner.id,
      'email', v_owner.email,
      'phone', v_owner.phone,
      'email_verified_at', p_verified_at,
      'phone_verified_at', v_owner.phone_verified_at,
      'status', 'active',
      'last_login_at', v_owner.last_login_at,
      'created_at', v_owner.created_at,
      'updated_at', p_verified_at
    ),
    'trial', v_trial
  );
end;
$$;

revoke all on function public.service_activate_institute_owner(uuid, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.service_activate_institute_owner(uuid, text, text, timestamptz)
  to service_role;
