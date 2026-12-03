import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Database } from '../../../types/supabase.js';
import type {
  ActivationRecord,
  AuthAccount,
  AuthAccountWithSecret,
  AuthSession,
  AuthSessionWithHash,
  AuthStatus,
  IdentifierType,
} from './institute-auth.types.js';

type AuthRow = Database['public']['Tables']['institute_auth']['Row'];
type SessionRow = Database['public']['Tables']['institute_auth_sessions']['Row'];

const ACCOUNT_FIELDS =
  'id, email, phone, email_verified_at, phone_verified_at, status, last_login_at, created_at, updated_at';
const AUTH_FIELDS = `${ACCOUNT_FIELDS}, password_hash`;

const SESSION_FIELDS =
  'id, auth_id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at';
const SESSION_FULL_FIELDS = `${SESSION_FIELDS}, refresh_token_hash`;

const toAccount = (
  row: Pick<
    AuthRow,
    | 'id'
    | 'email'
    | 'phone'
    | 'email_verified_at'
    | 'phone_verified_at'
    | 'status'
    | 'last_login_at'
    | 'created_at'
    | 'updated_at'
  >,
): AuthAccount => ({
  id: row.id,
  email: row.email,
  phone: row.phone,
  email_verified_at: row.email_verified_at,
  phone_verified_at: row.phone_verified_at,
  status: row.status as AuthStatus,
  last_login_at: row.last_login_at,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const toSession = (row: Omit<SessionRow, 'refresh_token_hash'>): AuthSession => ({
  id: row.id,
  auth_id: row.auth_id,
  ip_address: typeof row.ip_address === 'string' ? row.ip_address : null,
  user_agent: row.user_agent,
  created_at: row.created_at,
  last_used_at: row.last_used_at,
  expires_at: row.expires_at,
  revoked_at: row.revoked_at,
});

export const insertAccount = async (input: {
  email: string | null;
  phone: string | null;
  passwordHash: string;
}): Promise<AuthAccount> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .insert({
      email: input.email,
      phone: input.phone,
      password_hash: input.passwordHash,
      status: 'pending',
    })
    .select(ACCOUNT_FIELDS)
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'ACCOUNT_ALREADY_EXISTS', 'Account with this email or phone already exists');
    }
    throw error;
  }

  return toAccount(data);
};

export const findAccountById = async (id: string): Promise<AuthAccountWithSecret | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .select(AUTH_FIELDS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  return data ? { ...toAccount(data), password_hash: data.password_hash } : null;
};

export const findAccountByIdentifier = async (
  type: IdentifierType,
  value: string,
): Promise<AuthAccountWithSecret | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .select(AUTH_FIELDS)
    .eq(type, value)
    .maybeSingle();

  if (error) throw error;
  return data ? { ...toAccount(data), password_hash: data.password_hash } : null;
};

export const verifyAccountIdentifier = async (input: {
  authId: string;
  type: IdentifierType;
  identifier: string;
  verifiedAt: string;
  activate: boolean;
}): Promise<AuthAccount | null> => {
  const verifiedCol = input.type === 'email' ? 'email_verified_at' : 'phone_verified_at';
  const patch: Database['public']['Tables']['institute_auth']['Update'] = {
    [verifiedCol]: input.verifiedAt,
    ...(input.activate ? { status: 'active' } : {}),
  };

  const { data, error } = await adminDb()
    .from('institute_auth')
    .update(patch)
    .eq('id', input.authId)
    .eq(input.type, input.identifier)
    .is(verifiedCol, null)
    .neq('status', 'disabled')
    .select(ACCOUNT_FIELDS)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccount(data) : null;
};

const ACTIVATION_FIELDS =
  'id, email, status, email_verified_at, activation_token_expires_at, activation_sent_at';

export const findByActivationTokenHash = async (
  tokenHash: string,
): Promise<ActivationRecord | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .select(ACTIVATION_FIELDS)
    .eq('activation_token_hash', tokenHash)
    .maybeSingle();

  if (error) throw error;
  return data ? { ...data, status: data.status as AuthStatus } : null;
};

export const findPendingByEmail = async (email: string): Promise<ActivationRecord | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .select(ACTIVATION_FIELDS)
    .eq('email', email)
    .eq('status', 'pending')
    .maybeSingle();

  if (error) throw error;
  return data ? { ...data, status: data.status as AuthStatus } : null;
};

export const updateActivationToken = async (input: {
  authId: string;
  tokenHash: string;
  expiresAt: string;
  sentAt: string;
}): Promise<boolean> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .update({
      activation_token_hash: input.tokenHash,
      activation_token_expires_at: input.expiresAt,
      activation_sent_at: input.sentAt,
    })
    .eq('id', input.authId)
    .eq('status', 'pending')
    .is('email_verified_at', null)
    .select('id');

  if (error) throw error;
  return data.length > 0;
};

export const activateAccountWithPassword = async (input: {
  authId: string;
  tokenHash: string;
  passwordHash: string;
  verifiedAt: string;
}): Promise<AuthAccount | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .update({
      password_hash: input.passwordHash,
      email_verified_at: input.verifiedAt,
      status: 'active',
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

export const updateLastLogin = async (authId: string, at: string): Promise<void> => {
  const { error } = await adminDb()
    .from('institute_auth')
    .update({ last_login_at: at })
    .eq('id', authId);

  if (error) throw error;
};

export const updatePasswordHash = async (authId: string, passwordHash: string): Promise<void> => {
  const { error } = await adminDb()
    .from('institute_auth')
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
}): Promise<AuthSession> => {
  const { data, error } = await adminDb()
    .from('institute_auth_sessions')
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

export const findSessionByHash = async (
  refreshTokenHash: string,
): Promise<AuthSessionWithHash | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth_sessions')
    .select(SESSION_FULL_FIELDS)
    .eq('refresh_token_hash', refreshTokenHash)
    .maybeSingle();

  if (error) throw error;
  return data ? { ...toSession(data), refresh_token_hash: data.refresh_token_hash } : null;
};

export const rotateSessionToken = async (input: {
  sessionId: string;
  oldHash: string;
  newHash: string;
  lastUsedAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<AuthSession | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth_sessions')
    .update({
      refresh_token_hash: input.newHash,
      last_used_at: input.lastUsedAt,
      ip_address: input.ipAddress,
      user_agent: input.userAgent,
    })
    .eq('id', input.sessionId)
    .eq('refresh_token_hash', input.oldHash)
    .is('revoked_at', null)
    .select(SESSION_FIELDS)
    .maybeSingle();

  if (error) throw error;
  return data ? toSession(data) : null;
};

export const revokeSession = async (sessionId: string, authId?: string): Promise<boolean> => {
  let query = adminDb()
    .from('institute_auth_sessions')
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
    .from('institute_auth_sessions')
    .select('id')
    .eq('id', sessionId)
    .eq('auth_id', authId)
    .maybeSingle();

  if (error) throw error;
  return data !== null;
};

export const revokeAllSessions = async (authId: string, exceptSessionId?: string): Promise<void> => {
  let query = adminDb()
    .from('institute_auth_sessions')
    .update({ revoked_at: new Date().toISOString() })
    .eq('auth_id', authId)
    .is('revoked_at', null);

  if (exceptSessionId) query = query.neq('id', exceptSessionId);

  const { error } = await query;
  if (error) throw error;
};

/** Queries current account via RLS-enforced userDb(accessToken). */
export const getMyAccount = async (accessToken: string): Promise<AuthAccount | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_auth')
    .select(ACCOUNT_FIELDS)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccount(data) : null;
};

/** Lists sessions via RLS-enforced userDb(accessToken). */
export const listMySessions = async (accessToken: string, limit = 50): Promise<AuthSession[]> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_auth_sessions')
    .select(SESSION_FIELDS)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return data.map(toSession);
};

/** Validates active membership for workspace switching across institutes. */
export const findActiveMembershipForSwitch = async (
  authId: string,
  instituteId: string,
): Promise<{ id: string; branch_access_type: 'all' | 'selected'; is_owner: boolean } | null> => {
  const [{ data: institute, error: instErr }, { data: member, error: memberErr }] =
    await Promise.all([
      adminDb()
        .from('institutes')
        .select('id, owner_member_id, status')
        .eq('id', instituteId)
        .neq('status', 'deactivated')
        .maybeSingle(),
      adminDb()
        .from('institute_members')
        .select('id, branch_access_type, status')
        .eq('institute_id', instituteId)
        .eq('auth_id', authId)
        .eq('status', 'active')
        .maybeSingle(),
    ]);

  if (instErr) throw instErr;
  if (memberErr) throw memberErr;
  if (!institute || !member) return null;

  return {
    id: member.id,
    branch_access_type: member.branch_access_type as 'all' | 'selected',
    is_owner: institute.owner_member_id === member.id,
  };
};
