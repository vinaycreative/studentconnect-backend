-- Read-only catalog regressions; run against the local database with ON_ERROR_STOP.
begin;
do $$
declare
  v_index text;
  v_table text;
begin
  -- The two absent Student Lifecycle tables are intentionally guarded at runtime.
  if private.get_institute_resource_count('00000000-0000-4000-8000-000000000000', 'students.limit') <> 0
    or private.get_academic_batch_effective_occupancy('00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000000') <> 0 then
    raise exception 'Future-module fallback must return zero';
  end if;
  foreach v_index in array array[
    'idx_institute_member_invitations_accepted_auth',
    'idx_institute_member_invitations_invited_by',
    'idx_institute_member_invitations_revoked_by',
    'idx_platform_subscription_overrides_created_by',
    'idx_platform_subscriptions_owner_previous'
  ] loop
    if not exists (select 1 from pg_index where indexrelid = to_regclass('public.' || v_index) and indisvalid) then
      raise exception 'Missing or invalid FK index: %', v_index;
    end if;
  end loop;

  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity) then
    raise exception 'Public table without RLS';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosecdef
      and not coalesce(p.proconfig @> array['search_path=""'], false)) then
    raise exception 'SECURITY DEFINER function without pinned search_path';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
      and p.oid <> to_regprocedure('public.get_public_student_achievements(text,uuid,boolean,integer,integer)')) then
    raise exception 'Anonymous execution grant on non-public application RPC';
  end if;
  if not has_function_privilege('anon', 'public.get_public_student_achievements(text,uuid,boolean,integer,integer)', 'execute') then
    raise exception 'Public achievement showcase RPC must be callable by anonymous visitors';
  end if;
  if has_table_privilege('anon', 'public.academic_questions', 'SELECT')
    or has_table_privilege('anon', 'public.academic_exam_question_snapshots', 'SELECT')
    or has_table_privilege('anon', 'public.academic_exam_attempts', 'SELECT')
    or has_table_privilege('anon', 'public.academic_exam_attempt_answers', 'SELECT') then
    raise exception 'Anonymous access to online examination content or attempts';
  end if;
  if exists (select 1 from pg_policies
    where schemaname = 'public' and tablename in ('academic_exam_attempts', 'academic_exam_attempt_answers')
      and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      and ('anon' = any(roles) or 'authenticated' = any(roles) or 'public' = any(roles))) then
    raise exception 'Online attempt tables expose a direct client write policy';
  end if;

  foreach v_table in array array[
    'institute_branches', 'institute_members', 'institute_employees', 'institute_professors',
    'institute_roles', 'institute_role_permissions', 'institute_member_roles', 'institute_member_branches',
    'platform_auth_roles', 'platform_role_permissions', 'platform_subscriptions',
    'platform_subscription_overrides', 'platform_plan_entitlements',
    'academic_courses', 'academic_subjects', 'academic_sessions', 'academic_batches',
    'academic_course_subjects', 'academic_course_branches', 'institute_classrooms',
    'academic_professor_subjects', 'academic_professor_batch_assignments',
    'institute_auth_refresh_tokens', 'platform_auth_refresh_tokens'
  ] loop
    if has_any_column_privilege('authenticated', 'public.' || v_table, 'INSERT,UPDATE')
      or has_table_privilege('authenticated', 'public.' || v_table, 'DELETE') then
      raise exception 'Direct write grant bypasses RPC: %', v_table;
    end if;
  end loop;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'rls_auto_enable', 'create_platform_account', 'rotate_institute_refresh_session',
      'rotate_platform_refresh_session', 'get_institute_entitlement_snapshot_internal',
      'service_activate_owner_subscription', 'service_renew_owner_subscription'
    ) and has_function_privilege('authenticated', p.oid, 'execute')) then
    raise exception 'Authenticated execution grant on privileged RPC';
  end if;
end;
$$;
rollback;
