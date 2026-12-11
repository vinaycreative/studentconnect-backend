import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Database } from '../../../types/supabase.js';
import type {
  PlatformAccount,
  PlatformAccountWithSecrets,
  PlatformAuthStatus,
  PlatformPermission,
  PlatformRole,
  PlatformRoleStatus,
  PlatformRoleSummary,
  PlatformRoleWithPermissions,
  PlatformSession,
} from './platform-auth.types.js';

type PlatformAuthRow = Database['public']['Tables']['platform_auth']['Row'];
type PlatformSessionRow = Database['public']['Tables']['platform_auth_sessions']['Row'];
type PlatformRoleRow = Database['public']['Tables']['platform_roles']['Row'];
type PlatformPermissionRow = Database['public']['Tables']['platform_permissions']['Row'];

const ACCOUNT_FIELDS =
  'id, first_name, last_name, email, phone, avatar_url, email_verified_at, mfa_enabled_at, status, last_login_at, created_at, updated_at';
const AUTH_SECRET_FIELDS =
  `${ACCOUNT_FIELDS}, password_hash, mfa_secret_encrypted, activation_token_expires_at`;

const SESSION_FIELDS =
  'id, auth_id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at';

const ROLE_FIELDS = 'id, name, system_key, description, status, created_at, updated_at';
const PERMISSION_FIELDS = 'id, key, module, description';

const toAccount = (
  row: Pick<
    PlatformAuthRow,
    | 'id'
    | 'first_name'
    | 'last_name'
    | 'email'
    | 'phone'
    | 'avatar_url'
    | 'email_verified_at'
    | 'mfa_enabled_at'
    | 'status'
    | 'last_login_at'
    | 'created_at'
    | 'updated_at'
  >,
): PlatformAccount => ({
  id: row.id,
  first_name: row.first_name,
  last_name: row.last_name,
  email: row.email,
  phone: row.phone,
  avatar_url: row.avatar_url,
  email_verified_at: row.email_verified_at,
  mfa_enabled_at: row.mfa_enabled_at,
  status: row.status as PlatformAuthStatus,
  last_login_at: row.last_login_at,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const toAccountWithSecrets = (
  row: Pick<
    PlatformAuthRow,
    | 'id'
    | 'first_name'
    | 'last_name'
    | 'email'
    | 'phone'
    | 'avatar_url'
    | 'email_verified_at'
    | 'mfa_enabled_at'
    | 'status'
    | 'last_login_at'
    | 'created_at'
    | 'updated_at'
    | 'password_hash'
    | 'mfa_secret_encrypted'
    | 'activation_token_expires_at'
  >,
): PlatformAccountWithSecrets => ({
  ...toAccount(row),
  password_hash: row.password_hash,
  mfa_secret_encrypted: row.mfa_secret_encrypted,
  activation_token_expires_at: row.activation_token_expires_at,
});

const toSession = (row: Omit<PlatformSessionRow, 'refresh_token_hash'>): PlatformSession => ({
  id: row.id,
  auth_id: row.auth_id,
  ip_address: typeof row.ip_address === 'string' ? row.ip_address : null,
  user_agent: row.user_agent,
  created_at: row.created_at,
  last_used_at: row.last_used_at,
  expires_at: row.expires_at,
  revoked_at: row.revoked_at,
});

const toRole = (row: PlatformRoleRow): PlatformRole => ({
  id: row.id,
  name: row.name,
  system_key: row.system_key,
  description: row.description,
  status: row.status as PlatformRoleStatus,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const toPermission = (row: PlatformPermissionRow): PlatformPermission => ({
  id: row.id,
  key: row.key,
  module: row.module,
  description: row.description,
});

const mapPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';
  if (error.code === '23505') {
    throw new AppError(409, 'RESOURCE_ALREADY_EXISTS', 'A record with the same identifier already exists');
  }
  if (error.code === 'P0002') {
    throw new AppError(404, 'NOT_FOUND', 'Requested platform resource was not found');
  }
  if (error.code === '23503' || error.code === '22023') {
    throw new AppError(400, 'INVALID_REFERENCE', 'One or more referenced roles or permissions are invalid');
  }
  if (error.code === '42501' || error.code === '23514') {
    if (msg.includes('SYSTEM_ROLE_PROTECTED')) {
      throw new AppError(403, 'SYSTEM_ROLE_PROTECTED', 'System platform roles cannot be modified or archived');
    }
    if (msg.includes('SUPER_ADMIN_PROTECTED')) {
      throw new AppError(
        403,
        'SUPER_ADMIN_PROTECTED',
        'Only a super_admin can modify super_admin roles or accounts',
      );
    }
    if (msg.includes('SUPER_ADMIN_PERMISSION_PROTECTED')) {
      throw new AppError(
        403,
        'SUPER_ADMIN_PERMISSION_PROTECTED',
        'Core super_admin permissions cannot be revoked',
      );
    }
    if (msg.includes('PRIVILEGE_ESCALATION')) {
      throw new AppError(
        403,
        'PRIVILEGE_ESCALATION',
        'Cannot manage platform roles or permissions beyond your own authority',
      );
    }
    if (msg.includes('PLATFORM_PERMISSION_DENIED')) {
      throw new AppError(
        403,
        'PLATFORM_PERMISSION_DENIED',
        'Missing required platform permission',
      );
    }
    if (msg.includes('LAST_ACTIVE_SUPER_ADMIN_REQUIRED')) {
      throw new AppError(
        409,
        'LAST_ACTIVE_SUPER_ADMIN_REQUIRED',
        'Cannot remove or disable the last active super administrator',
      );
    }
    if (msg.includes('chk_platform_roles_super_admin_active')) {
      throw new AppError(403, 'SYSTEM_ROLE_PROTECTED', 'super_admin role must remain active');
    }
  }
  throw error;
};

export const findAccountById = async (id: string): Promise<PlatformAccountWithSecrets | null> => {
  const { data, error } = await adminDb()
    .from('platform_auth')
    .select(AUTH_SECRET_FIELDS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccountWithSecrets(data) : null;
};

export const findAccountByEmail = async (
  email: string,
): Promise<PlatformAccountWithSecrets | null> => {
  const { data, error } = await adminDb()
    .from('platform_auth')
    .select(AUTH_SECRET_FIELDS)
    .eq('email', email)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccountWithSecrets(data) : null;
};

export const findAccountByActivationTokenHash = async (
  tokenHash: string,
): Promise<PlatformAccountWithSecrets | null> => {
  const { data, error } = await adminDb()
    .from('platform_auth')
    .select(AUTH_SECRET_FIELDS)
    .eq('activation_token_hash', tokenHash)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccountWithSecrets(data) : null;
};

export const hasActiveSuperAdmin = async (): Promise<boolean> => {
  const { data, error } = await adminDb()
    .from('platform_auth_roles')
    .select('auth_id, platform_roles!inner(system_key, status), platform_auth!inner(status)')
    .eq('platform_roles.system_key', 'super_admin')
    .eq('platform_roles.status', 'active')
    .eq('platform_auth.status', 'active')
    .limit(1);

  if (error) throw error;
  return (data?.length ?? 0) > 0;
};

export const findPendingSuperAdminAccount = async (): Promise<PlatformAccountWithSecrets | null> => {
  const { data, error } = await adminDb()
    .from('platform_auth_roles')
    .select('platform_roles!inner(system_key), platform_auth!inner(*)')
    .eq('platform_roles.system_key', 'super_admin')
    .eq('platform_auth.status', 'pending')
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const authRow = (data as unknown as { platform_auth: PlatformAuthRow }).platform_auth;
  return toAccountWithSecrets(authRow);
};

export const findSuperAdminRole = async (): Promise<PlatformRole | null> => {
  const { data, error } = await adminDb()
    .from('platform_roles')
    .select(ROLE_FIELDS)
    .eq('system_key', 'super_admin')
    .maybeSingle();

  if (error) throw error;
  return data ? toRole(data) : null;
};

export const setPendingOnboardingToken = async (input: {
  authId: string;
  tokenHash: string;
  expiresAt: string;
  sentAt: string;
  email?: string;
  firstName?: string;
  lastName?: string | null;
}): Promise<PlatformAccount> => {
  const { data, error } = await adminDb()
    .from('platform_auth')
    .update({
      activation_token_hash: input.tokenHash,
      activation_token_expires_at: input.expiresAt,
      activation_sent_at: input.sentAt,
      ...(input.email ? { email: input.email } : {}),
      ...(input.firstName ? { first_name: input.firstName } : {}),
      ...(input.lastName !== undefined ? { last_name: input.lastName } : {}),
    })
    .eq('id', input.authId)
    .eq('status', 'pending')
    .select(ACCOUNT_FIELDS)
    .single();

  if (error) mapPgError(error);
  return toAccount(data!);
};

export const setCredentialsAndMfaSecret = async (input: {
  authId: string;
  tokenHash: string;
  passwordHash: string;
  encryptedMfaSecret: string;
  verifiedAt: string;
}): Promise<PlatformAccount | null> => {
  const { data, error } = await adminDb()
    .from('platform_auth')
    .update({
      password_hash: input.passwordHash,
      email_verified_at: input.verifiedAt,
      mfa_secret_encrypted: input.encryptedMfaSecret,
      mfa_enabled_at: null,
      activation_token_hash: null,
      activation_token_expires_at: null,
    })
    .eq('id', input.authId)
    .eq('activation_token_hash', input.tokenHash)
    .eq('status', 'pending')
    .gt('activation_token_expires_at', input.verifiedAt)
    .select(ACCOUNT_FIELDS)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccount(data) : null;
};

export const activateAccountWithMfa = async (input: {
  authId: string;
  mfaEnabledAt: string;
}): Promise<PlatformAccount | null> => {
  const { data, error } = await adminDb()
    .from('platform_auth')
    .update({
      mfa_enabled_at: input.mfaEnabledAt,
      status: 'active',
    })
    .eq('id', input.authId)
    .eq('status', 'pending')
    .is('mfa_enabled_at', null)
    .not('password_hash', 'is', null)
    .not('email_verified_at', 'is', null)
    .not('mfa_secret_encrypted', 'is', null)
    .select(ACCOUNT_FIELDS)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccount(data) : null;
};

export const updateLastLogin = async (authId: string, at: string): Promise<void> => {
  const { error } = await adminDb()
    .from('platform_auth')
    .update({ last_login_at: at })
    .eq('id', authId);

  if (error) throw error;
};

export const updatePasswordHash = async (authId: string, passwordHash: string): Promise<void> => {
  const { error } = await adminDb()
    .from('platform_auth')
    .update({ password_hash: passwordHash })
    .eq('id', authId)
    .eq('status', 'active');

  if (error) throw error;
};

export const insertSession = async (input: {
  authId: string;
  refreshTokenHash: string;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: string;
}): Promise<PlatformSession> => {
  const { data, error } = await adminDb()
    .from('platform_auth_sessions')
    .insert({
      auth_id: input.authId,
      refresh_token_hash: input.refreshTokenHash,
      ip_address: input.ipAddress,
      user_agent: input.userAgent,
      expires_at: input.expiresAt,
    })
    .select(SESSION_FIELDS)
    .single();

  if (error) throw error;
  return toSession(data);
};

export type PlatformRefreshRotationResult =
  | { outcome: 'rotated'; authId: string; session: PlatformSession }
  | { outcome: 'replay_detected' | 'session_revoked' | 'session_expired' | 'account_disabled' | 'invalid' };

export const rotateRefreshSessionRpc = async (input: {
  oldHash: string;
  newHash: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<PlatformRefreshRotationResult> => {
  const { data, error } = await adminDb().rpc('rotate_platform_refresh_session', {
    p_old_hash: input.oldHash,
    p_new_hash: input.newHash,
    p_ip_address: input.ipAddress ?? undefined,
    p_user_agent: input.userAgent ?? undefined,
  });

  if (error) throw error;
  const payload = data as unknown as {
    outcome: PlatformRefreshRotationResult['outcome'];
    auth_id?: string;
    session?: PlatformSession;
  };

  if (payload.outcome === 'rotated' && payload.auth_id && payload.session) {
    return { outcome: 'rotated', authId: payload.auth_id, session: payload.session };
  }
  return { outcome: payload.outcome === 'rotated' ? 'invalid' : payload.outcome };
};

export const revokeSession = async (sessionId: string, authId?: string): Promise<boolean> => {
  let query = adminDb()
    .from('platform_auth_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', sessionId)
    .is('revoked_at', null);

  if (authId) query = query.eq('auth_id', authId);

  const { data, error } = await query.select('id');
  if (error) throw error;
  return data.length > 0;
};

export const sessionBelongsTo = async (sessionId: string, authId: string): Promise<boolean> => {
  const { data, error } = await adminDb()
    .from('platform_auth_sessions')
    .select('id')
    .eq('id', sessionId)
    .eq('auth_id', authId)
    .maybeSingle();

  if (error) throw error;
  return data !== null;
};

export const revokeAllSessions = async (authId: string, exceptSessionId?: string): Promise<void> => {
  let query = adminDb()
    .from('platform_auth_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('auth_id', authId)
    .is('revoked_at', null);

  if (exceptSessionId) query = query.neq('id', exceptSessionId);

  const { error } = await query;
  if (error) throw error;
};

/** Queries current platform account via RLS-enforced userDb(accessToken). */
export const getMyAccount = async (
  accessToken: string,
  authId: string,
): Promise<PlatformAccount | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_auth')
    .select(ACCOUNT_FIELDS)
    .eq('id', authId)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccount(data) : null;
};

/** Lists platform sessions via RLS-enforced userDb(accessToken). */
export const listMySessions = async (
  accessToken: string,
  limit = 50,
): Promise<PlatformSession[]> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_auth_sessions')
    .select(SESSION_FIELDS)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return data.map(toSession);
};

/** Resolves effective active roles & permissions for login/MFA verification before an access JWT exists. */
export const resolveRolesAndPermissionsByAuthId = async (
  authId: string,
): Promise<{ roles: PlatformRoleSummary[]; permissions: string[] }> => {
  const { data: roleRows, error: roleError } = await adminDb()
    .from('platform_auth_roles')
    .select('role_id, platform_roles (id, name, system_key, status)')
    .eq('auth_id', authId);

  if (roleError) throw roleError;

  const activeRoles = ((roleRows ?? []) as unknown as Array<{
    platform_roles: {
      id: string;
      name: string;
      system_key: string | null;
      status: string;
    } | null;
  }>)
    .map((r) => r.platform_roles)
    .filter((r): r is NonNullable<typeof r> => r !== null && r.status === 'active')
    .map((r) => ({ id: r.id, name: r.name, system_key: r.system_key }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (activeRoles.length === 0) {
    return { roles: [], permissions: [] };
  }

  const { data: permRows, error: permError } = await adminDb()
    .from('platform_role_permissions')
    .select('platform_permissions (key)')
    .in(
      'role_id',
      activeRoles.map((r) => r.id),
    );

  if (permError) throw permError;

  const permissionSet = new Set<string>();
  for (const row of (permRows ?? []) as unknown as Array<{
    platform_permissions: { key: string } | null;
  }>) {
    if (row.platform_permissions?.key) {
      permissionSet.add(row.platform_permissions.key);
    }
  }

  return {
    roles: activeRoles,
    permissions: [...permissionSet].sort(),
  };
};

export const listPermissions = async (accessToken: string): Promise<PlatformPermission[]> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_permissions')
    .select(PERMISSION_FIELDS)
    .order('module', { ascending: true })
    .order('key', { ascending: true });

  if (error) throw error;
  return data.map(toPermission);
};

export const listRolesWithPermissions = async (
  accessToken: string,
): Promise<PlatformRoleWithPermissions[]> => {
  const db = userDb(accessToken);
  const [{ data: roles, error: rolesErr }, { data: rolePerms, error: rpErr }] = await Promise.all([
    db.from('platform_roles').select(ROLE_FIELDS).order('name', { ascending: true }),
    db
      .from('platform_role_permissions')
      .select('role_id, platform_permissions (id, key, module, description)'),
  ]);

  if (rolesErr) throw rolesErr;
  if (rpErr) throw rpErr;

  const permsByRole = new Map<string, PlatformPermission[]>();
  for (const row of (rolePerms ?? []) as unknown as Array<{
    role_id: string;
    platform_permissions: PlatformPermissionRow | null;
  }>) {
    if (!row.platform_permissions) continue;
    const list = permsByRole.get(row.role_id) ?? [];
    list.push(toPermission(row.platform_permissions));
    permsByRole.set(row.role_id, list);
  }

  return (roles ?? []).map((r) => ({
    ...toRole(r),
    permissions: (permsByRole.get(r.id) ?? []).sort((a, b) => a.key.localeCompare(b.key)),
  }));
};

export const findRoleById = async (roleId: string): Promise<PlatformRole | null> => {
  const { data, error } = await adminDb()
    .from('platform_roles')
    .select(ROLE_FIELDS)
    .eq('id', roleId)
    .maybeSingle();

  if (error) throw error;
  return data ? toRole(data) : null;
};

export const createRole = async (
  accessToken: string,
  input: { name: string; description: string | null },
): Promise<PlatformRole> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_roles')
    .insert({
      name: input.name,
      description: input.description,
      status: 'active',
    })
    .select(ROLE_FIELDS)
    .single();

  if (error) mapPgError(error);
  return toRole(data!);
};

export const updateRole = async (
  accessToken: string,
  roleId: string,
  patch: { name?: string; description?: string | null; status?: PlatformRoleStatus },
): Promise<PlatformRole | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_roles')
    .update(patch)
    .eq('id', roleId)
    .select(ROLE_FIELDS)
    .maybeSingle();

  if (error) mapPgError(error);
  return data ? toRole(data) : null;
};

export const setRolePermissionsRpc = async (
  accessToken: string,
  roleId: string,
  permissionIds: string[],
): Promise<void> => {
  const { error } = await userDb(accessToken).rpc('set_platform_role_permissions', {
    p_role_id: roleId,
    p_permission_ids: permissionIds,
  });

  if (error) mapPgError(error);
};

export const createPlatformAccountRpc = async (input: {
  firstName: string;
  lastName: string | null;
  email: string;
  phone: string | null;
  roleIds: string[];
  activationTokenHash: string;
  activationExpiresAt: string;
  actorAuthId?: string;
}): Promise<PlatformAccount> => {
  const { data, error } = await adminDb().rpc('create_platform_account', {
    p_first_name: input.firstName,
    p_last_name: input.lastName ?? '',
    p_email: input.email,
    p_phone: input.phone ?? '',
    p_role_ids: input.roleIds,
    p_activation_token_hash: input.activationTokenHash,
    p_activation_expires_at: input.activationExpiresAt,
    ...(input.actorAuthId ? { p_actor_auth_id: input.actorAuthId } : {}),
  });

  if (error) mapPgError(error);
  return data as unknown as PlatformAccount;
};

export const getRolesForAccount = async (
  accessToken: string,
  authId: string,
): Promise<PlatformRole[]> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_auth_roles')
    .select('platform_roles (id, name, system_key, description, status, created_at, updated_at)')
    .eq('auth_id', authId);

  if (error) throw error;
  return ((data ?? []) as unknown as Array<{ platform_roles: PlatformRoleRow | null }>)
    .map((r) => r.platform_roles)
    .filter((r): r is PlatformRoleRow => r !== null)
    .map(toRole)
    .sort((a, b) => a.name.localeCompare(b.name));
};

export const setAuthRolesRpc = async (
  accessToken: string,
  authId: string,
  roleIds: string[],
): Promise<void> => {
  const { error } = await userDb(accessToken).rpc('set_platform_auth_roles', {
    p_auth_id: authId,
    p_role_ids: roleIds,
  });

  if (error) mapPgError(error);
};
