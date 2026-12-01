import type { DbClient } from '../../../config/db.js';
import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Database } from '../../../types/supabase.js';
import type {
  InstituteAuthRecord,
  InstituteAuthSessionRecord,
  InstituteAuthStatus,
  InstituteIdentifierType,
  PublicInstituteAuthAccount,
  PublicInstituteAuthSession,
} from './institute-auth.types.js';

type AuthRow = Database['public']['Tables']['institute_auth']['Row'];
type SessionRow = Database['public']['Tables']['institute_auth_sessions']['Row'];

const PUBLIC_ACCOUNT_COLUMNS =
  'id, email, phone, email_verified_at, phone_verified_at, status, last_login_at, created_at, updated_at';

const AUTH_RECORD_COLUMNS = `${PUBLIC_ACCOUNT_COLUMNS}, password_hash`;

const PUBLIC_SESSION_COLUMNS =
  'id, auth_id, ip_address, user_agent, created_at, last_used_at, expires_at, revoked_at';

const SESSION_RECORD_COLUMNS = `${PUBLIC_SESSION_COLUMNS}, refresh_token_hash`;

function mapPublicAccount(
  row: Omit<AuthRow, 'password_hash'>,
): PublicInstituteAuthAccount {
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    email_verified_at: row.email_verified_at,
    phone_verified_at: row.phone_verified_at,
    status: row.status as InstituteAuthStatus,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapAuthRecord(row: AuthRow): InstituteAuthRecord {
  return {
    ...mapPublicAccount(row),
    password_hash: row.password_hash,
  };
}

function mapPublicSession(
  row: Omit<SessionRow, 'refresh_token_hash'>,
): PublicInstituteAuthSession {
  return {
    id: row.id,
    auth_id: row.auth_id,
    ip_address: typeof row.ip_address === 'string' ? row.ip_address : null,
    user_agent: row.user_agent,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
  };
}

function mapSessionRecord(row: SessionRow): InstituteAuthSessionRecord {
  return {
    ...mapPublicSession(row),
    refresh_token_hash: row.refresh_token_hash,
  };
}

function isUniqueViolation(error: { code?: string | null }): boolean {
  return error.code === '23505';
}

export class InstituteAuthRepository {
  constructor(
    private readonly getAdminDb: () => DbClient = adminDb,
    private readonly getUserDb: (accessToken: string) => DbClient = userDb,
  ) {}

  async createAccount(input: {
    id: string;
    email: string | null;
    phone: string | null;
    passwordHash: string;
  }): Promise<PublicInstituteAuthAccount> {
    const { data, error } = await this.getAdminDb()
      .from('institute_auth')
      .insert({
        id: input.id,
        email: input.email,
        phone: input.phone,
        password_hash: input.passwordHash,
        status: 'pending',
      })
      .select(PUBLIC_ACCOUNT_COLUMNS)
      .single();

    if (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          409,
          'ACCOUNT_ALREADY_EXISTS',
          'An institute authentication account with this email or phone already exists',
        );
      }
      throw error;
    }

    return mapPublicAccount(data);
  }

  async findById(authId: string): Promise<InstituteAuthRecord | null> {
    const { data, error } = await this.getAdminDb()
      .from('institute_auth')
      .select(AUTH_RECORD_COLUMNS)
      .eq('id', authId)
      .maybeSingle();

    if (error) throw error;
    return data ? mapAuthRecord(data) : null;
  }

  async findByIdentifier(
    type: InstituteIdentifierType,
    identifier: string,
  ): Promise<InstituteAuthRecord | null> {
    const { data, error } = await this.getAdminDb()
      .from('institute_auth')
      .select(AUTH_RECORD_COLUMNS)
      .eq(type, identifier)
      .maybeSingle();

    if (error) throw error;
    return data ? mapAuthRecord(data) : null;
  }

  async markIdentifierVerified(input: {
    authId: string;
    identifierType: InstituteIdentifierType;
    identifier: string;
    verifiedAt: string;
    activateIfPending: boolean;
  }): Promise<PublicInstituteAuthAccount | null> {
    const verifiedColumn =
      input.identifierType === 'email' ? 'email_verified_at' : 'phone_verified_at';

    const updatePayload: Database['public']['Tables']['institute_auth']['Update'] = {
      [verifiedColumn]: input.verifiedAt,
      ...(input.activateIfPending ? { status: 'active' } : {}),
    };

    const { data, error } = await this.getAdminDb()
      .from('institute_auth')
      .update(updatePayload)
      .eq('id', input.authId)
      .eq(input.identifierType, input.identifier)
      .is(verifiedColumn, null)
      .neq('status', 'disabled')
      .select(PUBLIC_ACCOUNT_COLUMNS)
      .maybeSingle();

    if (error) throw error;
    return data ? mapPublicAccount(data) : null;
  }

  async updateLastLoginAt(authId: string, lastLoginAt: string): Promise<void> {
    const { error } = await this.getAdminDb()
      .from('institute_auth')
      .update({ last_login_at: lastLoginAt })
      .eq('id', authId);

    if (error) throw error;
  }

  async updatePasswordHash(authId: string, passwordHash: string): Promise<void> {
    const { error } = await this.getAdminDb()
      .from('institute_auth')
      .update({ password_hash: passwordHash })
      .eq('id', authId)
      .eq('status', 'active');

    if (error) throw error;
  }

  async createSession(input: {
    id: string;
    authId: string;
    refreshTokenHash: string;
    ipAddress: string | null;
    userAgent: string | null;
    expiresAt: string;
  }): Promise<PublicInstituteAuthSession> {
    const { data, error } = await this.getAdminDb()
      .from('institute_auth_sessions')
      .insert({
        id: input.id,
        auth_id: input.authId,
        refresh_token_hash: input.refreshTokenHash,
        ip_address: input.ipAddress,
        user_agent: input.userAgent,
        expires_at: input.expiresAt,
      })
      .select(PUBLIC_SESSION_COLUMNS)
      .single();

    if (error) throw error;
    return mapPublicSession(data);
  }

  async findSessionByRefreshTokenHash(
    refreshTokenHash: string,
  ): Promise<InstituteAuthSessionRecord | null> {
    const { data, error } = await this.getAdminDb()
      .from('institute_auth_sessions')
      .select(SESSION_RECORD_COLUMNS)
      .eq('refresh_token_hash', refreshTokenHash)
      .maybeSingle();

    if (error) throw error;
    return data ? mapSessionRecord(data) : null;
  }

  async rotateSessionRefreshToken(input: {
    sessionId: string;
    expectedRefreshTokenHash: string;
    newRefreshTokenHash: string;
    lastUsedAt: string;
    ipAddress: string | null;
    userAgent: string | null;
  }): Promise<PublicInstituteAuthSession | null> {
    const { data, error } = await this.getAdminDb()
      .from('institute_auth_sessions')
      .update({
        refresh_token_hash: input.newRefreshTokenHash,
        last_used_at: input.lastUsedAt,
        ip_address: input.ipAddress,
        user_agent: input.userAgent,
      })
      .eq('id', input.sessionId)
      .eq('refresh_token_hash', input.expectedRefreshTokenHash)
      .is('revoked_at', null)
      .select(PUBLIC_SESSION_COLUMNS)
      .maybeSingle();

    if (error) throw error;
    return data ? mapPublicSession(data) : null;
  }

  async revokeSessionById(
    sessionId: string,
    authId?: string,
    revokedAt: string = new Date().toISOString(),
  ): Promise<boolean> {
    let query = this.getAdminDb()
      .from('institute_auth_sessions')
      .update({ revoked_at: revokedAt })
      .eq('id', sessionId)
      .is('revoked_at', null);

    if (authId !== undefined) {
      query = query.eq('auth_id', authId);
    }

    const { data, error } = await query.select('id');
    if (error) throw error;
    return data.length > 0;
  }

  async findSessionOwnership(sessionId: string, authId: string): Promise<{ id: string } | null> {
    const { data, error } = await this.getAdminDb()
      .from('institute_auth_sessions')
      .select('id')
      .eq('id', sessionId)
      .eq('auth_id', authId)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  async revokeSessionsForAccount(
    authId: string,
    excludeSessionId?: string,
    revokedAt: string = new Date().toISOString(),
  ): Promise<void> {
    let query = this.getAdminDb()
      .from('institute_auth_sessions')
      .update({ revoked_at: revokedAt })
      .eq('auth_id', authId)
      .is('revoked_at', null);

    if (excludeSessionId !== undefined) {
      query = query.neq('id', excludeSessionId);
    }

    const { error } = await query;
    if (error) throw error;
  }

  /**
   * Queries current account via RLS-enforced userDb(accessToken).
   */
  async findOwnAccountWithUserDb(accessToken: string): Promise<PublicInstituteAuthAccount | null> {
    const { data, error } = await this.getUserDb(accessToken)
      .from('institute_auth')
      .select(PUBLIC_ACCOUNT_COLUMNS)
      .maybeSingle();

    if (error) throw error;
    return data ? mapPublicAccount(data) : null;
  }

  /**
   * Lists sessions via RLS-enforced userDb(accessToken).
   */
  async listOwnSessionsWithUserDb(
    accessToken: string,
    limit = 50,
  ): Promise<PublicInstituteAuthSession[]> {
    const { data, error } = await this.getUserDb(accessToken)
      .from('institute_auth_sessions')
      .select(PUBLIC_SESSION_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw error;
    return data.map(mapPublicSession);
  }
}
