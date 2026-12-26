import { adminDb, userDb } from '../../../config/db.js';
import type { Database } from '../../../types/supabase.js';
import type {
  ActivationRecord,
  ActivationStatus,
  PasswordResetStatus,
  AuthAccount,
  AuthAccountWithSecret,
  AuthSession,
  AuthStatus,
  IdentifierType,
  TrialActivationSummary,
} from './institute-auth.types.js';

type AuthRow = Database['public']['Tables']['institute_auth']['Row'];
type SessionRow = Database['public']['Tables']['institute_auth_sessions']['Row'];

const ACCOUNT_FIELDS =
  'id, email, phone, email_verified_at, phone_verified_at, status, last_login_at, created_at, updated_at';
const AUTH_FIELDS = `${ACCOUNT_FIELDS}, password_hash`;

const SESSION_FIELDS =
  'id, auth_id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at';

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
  'id, email, status, email_verified_at, activation_token_expires_at, activation_sent_at, activation_token_state';

export const findByActivationTokenHash = async (
  tokenHash: string,
): Promise<ActivationRecord | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .select(ACTIVATION_FIELDS)
    .eq('activation_token_hash', tokenHash)
    .maybeSingle();

  if (error) throw error;
  return data
    ? { ...data, status: data.status as AuthStatus, activation_token_state: data.activation_token_state as 'pending' | 'consumed' }
    : null;
};

/** Inspects a hashed member invitation token and collapses the outcome to an ActivationStatus without leaking PII. */
export const findInvitationActivationStatus = async (
  tokenHash: string,
): Promise<ActivationStatus> => {
  const { data, error } = await adminDb().rpc('inspect_institute_member_invitation', {
    p_token_hash: tokenHash,
  });

  if (error) {
    const msg = error.message ?? '';
    if (msg.includes('INVITATION_EXPIRED')) {
      return 'expired';
    }
    if (error.code === 'P0002' || error.code === '23514' || error.code === '42501') {
      return 'invalid';
    }
    throw error;
  }

  const flow = (data as { flow?: unknown } | null)?.flow;
  return flow === 'create_account' ? 'pending_activation' : 'invalid';
};

export const findActivationByEmail = async (email: string): Promise<ActivationRecord | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .select(ACTIVATION_FIELDS)
    .eq('email', email)
    .maybeSingle();

  if (error) throw error;
  return data
    ? { ...data, status: data.status as AuthStatus, activation_token_state: data.activation_token_state as 'pending' | 'consumed' }
    : null;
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
      activation_token_state: 'pending',
    })
    .eq('id', input.authId)
    .eq('status', 'pending')
    .is('email_verified_at', null)
    .select('id');

  if (error) throw error;
  return data.length > 0;
};

export const activateAccountAndInitialInstitute = async (input: {
  authId: string;
  tokenHash: string;
  passwordHash: string;
  verifiedAt: string;
}): Promise<{ account: AuthAccount; trial: TrialActivationSummary } | null> => {
  const { data, error } = await adminDb().rpc('service_activate_institute_owner', {
    p_auth_id: input.authId,
    p_token_hash: input.tokenHash,
    p_password_hash: input.passwordHash,
    p_verified_at: input.verifiedAt,
  });

  if (error) {
    if (error.code === '22023' && error.message.includes('INVALID_ACTIVATION_TOKEN')) {
      return null;
    }
    throw error;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Institute activation RPC returned an invalid response');
  }

  const result = data as {
    account?: AuthAccount;
    trial?: {
      already_claimed?: boolean;
      claim_id?: string;
      subscription_id?: string;
      claimed_at?: string;
      trial_ends_at?: string;
    };
  };
  if (
    !result.account ||
    !result.trial ||
    typeof result.trial.claim_id !== 'string' ||
    typeof result.trial.subscription_id !== 'string' ||
    typeof result.trial.claimed_at !== 'string' ||
    typeof result.trial.trial_ends_at !== 'string'
  ) {
    throw new Error('Institute activation RPC returned incomplete activation data');
  }

  return {
    account: result.account,
    trial: {
      activated: result.trial.already_claimed !== true,
      claim_id: result.trial.claim_id,
      subscription_id: result.trial.subscription_id,
      claimed_at: result.trial.claimed_at,
      trial_ends_at: result.trial.trial_ends_at,
    },
  };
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

export const issuePasswordResetToken = async (input: {
  authId: string;
  tokenHash: string;
  expiresAt: string;
  requestedAt: string;
}): Promise<boolean> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .update({
      password_reset_token_hash: input.tokenHash,
      password_reset_token_expires_at: input.expiresAt,
      password_reset_requested_at: input.requestedAt,
      password_reset_token_state: 'pending',
    })
    .eq('id', input.authId)
    .eq('status', 'active')
    .not('email', 'is', null)
    .not('email_verified_at', 'is', null)
    .select('id');

  if (error) throw error;
  return data.length > 0;
};

export const consumePasswordResetToken = async (input: {
  tokenHash: string;
  passwordHash: string;
  consumedAt: string;
}): Promise<AuthAccount | null> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .update({
      password_hash: input.passwordHash,
      password_reset_token_state: 'consumed',
    })
    .eq('password_reset_token_hash', input.tokenHash)
    .eq('password_reset_token_state', 'pending')
    .eq('status', 'active')
    .not('email_verified_at', 'is', null)
    .gt('password_reset_token_expires_at', input.consumedAt)
    .select(ACCOUNT_FIELDS)
    .maybeSingle();

  if (error) throw error;
  return data ? toAccount(data) : null;
};

export const findPasswordResetStatus = async (tokenHash: string): Promise<PasswordResetStatus> => {
  const { data, error } = await adminDb()
    .from('institute_auth')
    .select('password_reset_token_state, password_reset_token_expires_at')
    .eq('password_reset_token_hash', tokenHash)
    .maybeSingle();

  if (error) throw error;
  if (!data) return 'invalid';
  if (data.password_reset_token_state === 'consumed') return 'already_used';
  if (
    !data.password_reset_token_expires_at ||
    new Date(data.password_reset_token_expires_at).getTime() <= Date.now()
  ) {
    return 'expired';
  }
  return 'pending_reset';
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

export type RefreshRotationResult =
  | { outcome: 'rotated'; authId: string; session: AuthSession }
  | { outcome: 'replay_detected' | 'session_revoked' | 'session_expired' | 'account_disabled' | 'institute_access_denied' | 'invalid' };

export const rotateRefreshSessionRpc = async (input: {
  oldHash: string;
  newHash: string;
  ipAddress: string | null;
  userAgent: string | null;
  instituteId?: string;
}): Promise<RefreshRotationResult> => {
  const { data, error } = await adminDb().rpc('rotate_institute_refresh_session', {
    p_old_hash: input.oldHash,
    p_new_hash: input.newHash,
    p_ip_address: input.ipAddress ?? undefined,
    p_user_agent: input.userAgent ?? undefined,
    p_institute_id: input.instituteId,
  });

  if (error) throw error;
  const payload = data as unknown as {
    outcome: RefreshRotationResult['outcome'];
    auth_id?: string;
    session?: AuthSession;
  };

  if (payload.outcome === 'rotated' && payload.auth_id && payload.session) {
    return { outcome: 'rotated', authId: payload.auth_id, session: payload.session };
  }
  return { outcome: payload.outcome === 'rotated' ? 'invalid' : payload.outcome };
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
