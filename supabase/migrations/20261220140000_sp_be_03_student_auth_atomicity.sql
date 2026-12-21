-- Keep student account/profile linking and password/session transitions atomic.
create or replace function public.service_activate_student_profile(
  p_institute_id uuid,
  p_student_id uuid,
  p_login_code text,
  p_activation_token_hash text,
  p_activation_expires_at timestamptz,
  p_actor_member_id uuid
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_student public.students%rowtype;
  v_auth_id uuid;
begin
  select * into v_student
  from public.students
  where id = p_student_id and institute_id = p_institute_id
  for update;
  if not found or v_student.status <> 'active' then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_student.auth_id is not null then
    raise exception 'STUDENT_ACCOUNT_EXISTS' using errcode = '23505';
  end if;

  insert into public.student_auth(login_code, email, status, activation_token_hash, activation_expires_at)
  values (p_login_code, lower(v_student.email), 'pending', p_activation_token_hash, p_activation_expires_at)
  returning id into v_auth_id;
  update public.students set auth_id = v_auth_id where id = p_student_id and institute_id = p_institute_id and auth_id is null;
  if not found then
    raise exception 'STUDENT_ACCOUNT_EXISTS' using errcode = '23505';
  end if;
  insert into public.student_auth_events(auth_id, institute_id, actor_member_id, event_type)
  values (v_auth_id, p_institute_id, p_actor_member_id, 'activated');
  return v_auth_id;
end;
$$;

create or replace function public.service_consume_student_password_reset(
  p_token_hash text,
  p_password_hash text
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth_id uuid;
begin
  select id into v_auth_id from public.student_auth
  where password_reset_token_hash = p_token_hash
    and password_reset_expires_at > now()
    and status = 'active'
  for update;
  if not found then return null; end if;

  update public.student_auth
  set password_hash = p_password_hash,
      password_reset_token_hash = null,
      password_reset_expires_at = null,
      updated_at = now()
  where id = v_auth_id;
  update public.student_auth_sessions
  set revoked_at = now()
  where auth_id = v_auth_id and revoked_at is null;
  insert into public.student_auth_events(auth_id, event_type)
  values (v_auth_id, 'password_reset');
  return v_auth_id;
end;
$$;

create or replace function public.service_change_student_password(
  p_auth_id uuid,
  p_password_hash text,
  p_keep_session_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.student_auth set password_hash = p_password_hash, updated_at = now()
  where id = p_auth_id and status = 'active';
  if not found then return false; end if;
  update public.student_auth_sessions
  set revoked_at = now()
  where auth_id = p_auth_id and revoked_at is null and id <> p_keep_session_id;
  insert into public.student_auth_events(auth_id, event_type)
  values (p_auth_id, 'password_changed');
  return true;
end;
$$;

revoke all on function public.service_activate_student_profile(uuid, uuid, text, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.service_consume_student_password_reset(text, text) from public, anon, authenticated;
revoke all on function public.service_change_student_password(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.service_activate_student_profile(uuid, uuid, text, text, timestamptz, uuid) to service_role;
grant execute on function public.service_consume_student_password_reset(text, text) to service_role;
grant execute on function public.service_change_student_password(uuid, text, uuid) to service_role;
