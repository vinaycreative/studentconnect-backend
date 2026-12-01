import argon2 from 'argon2';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import {
  INSTITUTE_JWT_AUDIENCE,
  INSTITUTE_JWT_ISSUER,
} from '../../../middleware/institute-auth.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { logger } from '../../../shared/logger.js';
import {
  derivePurposeKey,
  generateOpaqueToken,
  JwtVerificationError,
  sha256Hex,
  signHs256Jwt,
  verifyHs256Jwt,
} from '../../../utils/jwt.js';
import { generateUuidV7 } from '../../../utils/uuid.js';
import { InstituteAuthRepository } from './institute-auth.repository.js';
import {
  type ChangePasswordInput,
  type LoginInput,
  parseLoginIdentifier,
  type RegisterInput,
  type ResendVerificationInput,
} from './institute-auth.schema.js';
import type {
  AuthTokenBundle,
  InstituteAuthSessionView,
  InstituteIdentifierType,
  LoginResult,
  PublicInstituteAuthAccount,
  RegisterResult,
  RequestMetadata,
  VerificationNotifier,
} from './institute-auth.types.js';

const VERIFICATION_PURPOSE = 'studentconnect:institute-auth:identifier-verification:v1';

const verificationClaimsSchema = z.object({
  purpose: z.literal('institute_identifier_verify'),
  sub: z.uuid(),
  identifier_type: z.enum(['email', 'phone']),
  identifier: z.string().min(1),
  exp: z.number(),
  iat: z.number().optional(),
  jti: z.string().optional(),
});

const defaultVerificationNotifier: VerificationNotifier = {
  sendVerification(notification) {
    logger.info(
      {
        authId: notification.authId,
        identifierType: notification.identifierType,
        expiresAt: notification.expiresAt,
      },
      'Institute verification token issued',
    );
  },
};

export interface InstituteAuthServiceConfig {
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
  verificationTokenTtlSeconds?: number;
}

let cachedDummyHash: string | undefined;

async function getDummyPasswordHash(): Promise<string> {
  if (!cachedDummyHash) {
    cachedDummyHash = await argon2.hash('studentconnect-dummy-timing-guard', {
      type: argon2.argon2id,
    });
  }
  return cachedDummyHash;
}

function getJwtSecret(): string {
  const secret = env.SUPABASE_JWT_SECRET;
  if (!secret) {
    throw new Error('SUPABASE_JWT_SECRET must be configured');
  }
  return secret;
}

export class InstituteAuthService {
  private readonly accessTokenTtlSeconds: number;
  private readonly refreshTokenTtlSeconds: number;
  private readonly verificationTokenTtlSeconds: number;

  constructor(
    private readonly repository: InstituteAuthRepository = new InstituteAuthRepository(),
    private readonly notifier: VerificationNotifier = defaultVerificationNotifier,
    config: InstituteAuthServiceConfig = {},
  ) {
    this.accessTokenTtlSeconds =
      config.accessTokenTtlSeconds ?? env.INSTITUTE_ACCESS_TOKEN_TTL_SECONDS;
    this.refreshTokenTtlSeconds =
      config.refreshTokenTtlSeconds ?? env.INSTITUTE_REFRESH_TOKEN_TTL_SECONDS;
    this.verificationTokenTtlSeconds =
      config.verificationTokenTtlSeconds ?? env.INSTITUTE_VERIFICATION_TOKEN_TTL_SECONDS;
  }

  private async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  private async verifyPassword(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  private mintAccessToken(authId: string, sessionId: string): string {
    const now = Math.floor(Date.now() / 1000);
    return signHs256Jwt(
      {
        sub: authId,
        role: 'authenticated',
        aud: INSTITUTE_JWT_AUDIENCE,
        iss: INSTITUTE_JWT_ISSUER,
        iat: now,
        exp: now + this.accessTokenTtlSeconds,
        jti: generateUuidV7(),
        session_id: sessionId,
        app_metadata: {
          actor_type: 'institute',
        },
      },
      getJwtSecret(),
    );
  }

  private createVerificationToken(
    authId: string,
    identifierType: InstituteIdentifierType,
    identifier: string,
  ): { token: string; expiresAt: string } {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + this.verificationTokenTtlSeconds;
    const key = derivePurposeKey(getJwtSecret(), VERIFICATION_PURPOSE);
    const token = signHs256Jwt(
      {
        purpose: 'institute_identifier_verify',
        sub: authId,
        identifier_type: identifierType,
        identifier,
        iat: now,
        exp,
        jti: generateUuidV7(),
      },
      key,
    );
    return { token, expiresAt: new Date(exp * 1000).toISOString() };
  }

  private async dispatchVerification(
    authId: string,
    identifierType: InstituteIdentifierType,
    identifier: string,
  ): Promise<void> {
    const { token, expiresAt } = this.createVerificationToken(authId, identifierType, identifier);
    await this.notifier.sendVerification({
      authId,
      identifierType,
      identifier,
      token,
      expiresAt,
    });
  }

  async register(input: RegisterInput): Promise<RegisterResult> {
    const passwordHash = await this.hashPassword(input.password);
    const account = await this.repository.createAccount({
      id: generateUuidV7(),
      email: input.email ?? null,
      phone: input.phone ?? null,
      passwordHash,
    });

    if (account.email) {
      await this.dispatchVerification(account.id, 'email', account.email);
    }
    if (account.phone) {
      await this.dispatchVerification(account.id, 'phone', account.phone);
    }

    return {
      account,
      verification_required: true,
    };
  }

  async verifyIdentifier(token: string): Promise<PublicInstituteAuthAccount> {
    const key = derivePurposeKey(getJwtSecret(), VERIFICATION_PURPOSE);

    let payload: Record<string, unknown>;
    try {
      payload = verifyHs256Jwt(token, key);
    } catch (err) {
      if (err instanceof JwtVerificationError) {
        if (err.code === 'EXPIRED') {
          throw new AppError(400, 'VERIFICATION_TOKEN_EXPIRED', 'Verification token has expired');
        }
        throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Invalid verification token');
      }
      throw err;
    }

    const parsed = verificationClaimsSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Invalid verification token');
    }

    const claims = parsed.data;
    const existing = await this.repository.findById(claims.sub);
    if (!existing) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Invalid verification token');
    }
    if (existing.status === 'disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is disabled');
    }

    const currentIdentifier =
      claims.identifier_type === 'email' ? existing.email : existing.phone;
    if (currentIdentifier !== claims.identifier) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Verification token no longer valid');
    }

    const alreadyVerified =
      claims.identifier_type === 'email'
        ? existing.email_verified_at !== null
        : existing.phone_verified_at !== null;
    if (alreadyVerified) {
      throw new AppError(409, 'ALREADY_VERIFIED', 'Identifier is already verified');
    }

    const updated = await this.repository.markIdentifierVerified({
      authId: existing.id,
      identifierType: claims.identifier_type,
      identifier: claims.identifier,
      verifiedAt: new Date().toISOString(),
      activateIfPending: existing.status === 'pending',
    });

    if (!updated) {
      throw new AppError(409, 'ALREADY_VERIFIED', 'Identifier is already verified');
    }

    return updated;
  }

  async resendVerification(input: ResendVerificationInput): Promise<void> {
    const type: InstituteIdentifierType = input.email !== undefined ? 'email' : 'phone';
    const identifier = input.email ?? input.phone!;

    const account = await this.repository.findByIdentifier(type, identifier);
    if (!account || account.status === 'disabled') {
      return;
    }

    const verifiedAt =
      type === 'email' ? account.email_verified_at : account.phone_verified_at;
    if (verifiedAt !== null) {
      return;
    }

    await this.dispatchVerification(account.id, type, identifier);
  }

  async login(input: LoginInput, metadata: RequestMetadata): Promise<LoginResult> {
    const parsedIdentifier = parseLoginIdentifier(input.identifier);
    const account = await this.repository.findByIdentifier(
      parsedIdentifier.type,
      parsedIdentifier.value,
    );

    if (!account) {
      await this.verifyPassword(await getDummyPasswordHash(), input.password);
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }

    const passwordMatches = await this.verifyPassword(account.password_hash, input.password);
    if (!passwordMatches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }

    if (account.status === 'disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is disabled');
    }

    const identifierVerifiedAt =
      parsedIdentifier.type === 'email'
        ? account.email_verified_at
        : account.phone_verified_at;

    if (account.status !== 'active' || identifierVerifiedAt === null) {
      throw new AppError(
        403,
        'IDENTIFIER_NOT_VERIFIED',
        'Login identifier must be verified before signing in',
      );
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + this.refreshTokenTtlSeconds * 1000).toISOString();
    const sessionId = generateUuidV7();
    const refreshToken = generateOpaqueToken('sc_ir_');
    const refreshTokenHash = sha256Hex(refreshToken);

    const session = await this.repository.createSession({
      id: sessionId,
      authId: account.id,
      refreshTokenHash,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      expiresAt,
    });

    await this.repository.updateLastLoginAt(account.id, nowIso);

    const accessToken = this.mintAccessToken(account.id, session.id);
    const { password_hash: _omitted, ...publicAccount } = account;

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: this.accessTokenTtlSeconds,
      refresh_token: refreshToken,
      session,
      account: {
        ...publicAccount,
        last_login_at: nowIso,
      },
    };
  }

  async refresh(refreshToken: string, metadata: RequestMetadata): Promise<AuthTokenBundle> {
    const tokenHash = sha256Hex(refreshToken);
    const session = await this.repository.findSessionByRefreshTokenHash(tokenHash);
    if (!session) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    }
    if (session.revoked_at !== null) {
      throw new AppError(401, 'SESSION_REVOKED', 'Session has been revoked');
    }
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      throw new AppError(401, 'SESSION_EXPIRED', 'Session has expired');
    }

    const account = await this.repository.findById(session.auth_id);
    if (!account || account.status !== 'active') {
      await this.repository.revokeSessionById(session.id);
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is not active');
    }

    const nextRefreshToken = generateOpaqueToken('sc_ir_');
    const nextRefreshTokenHash = sha256Hex(nextRefreshToken);
    const rotated = await this.repository.rotateSessionRefreshToken({
      sessionId: session.id,
      expectedRefreshTokenHash: tokenHash,
      newRefreshTokenHash: nextRefreshTokenHash,
      lastUsedAt: new Date().toISOString(),
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
    });

    if (!rotated) {
      await this.repository.revokeSessionById(session.id);
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is no longer valid');
    }

    const accessToken = this.mintAccessToken(account.id, rotated.id);

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: this.accessTokenTtlSeconds,
      refresh_token: nextRefreshToken,
      session: rotated,
    };
  }

  async logout(authId: string, sessionId: string): Promise<void> {
    await this.repository.revokeSessionById(sessionId, authId);
  }

  async getCurrentAccount(accessToken: string): Promise<PublicInstituteAuthAccount> {
    const account = await this.repository.findOwnAccountWithUserDb(accessToken);
    if (!account) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication account not found');
    }
    return account;
  }

  async listSessions(
    accessToken: string,
    currentSessionId: string,
  ): Promise<InstituteAuthSessionView[]> {
    const sessions = await this.repository.listOwnSessionsWithUserDb(accessToken);
    return sessions.map((session) => ({
      ...session,
      is_current: session.id === currentSessionId,
    }));
  }

  async revokeSession(authId: string, targetSessionId: string): Promise<void> {
    const owned = await this.repository.findSessionOwnership(targetSessionId, authId);
    if (!owned) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found');
    }
    await this.repository.revokeSessionById(targetSessionId, authId);
  }

  async revokeSessions(
    authId: string,
    currentSessionId: string,
    includeCurrent: boolean,
  ): Promise<void> {
    await this.repository.revokeSessionsForAccount(
      authId,
      includeCurrent ? undefined : currentSessionId,
    );
  }

  async changePassword(
    authId: string,
    currentSessionId: string,
    input: ChangePasswordInput,
  ): Promise<void> {
    const account = await this.repository.findById(authId);
    if (!account || account.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is not active');
    }

    const matches = await this.verifyPassword(account.password_hash, input.current_password);
    if (!matches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
    }

    const newHash = await this.hashPassword(input.new_password);
    await this.repository.updatePasswordHash(authId, newHash);
    await this.repository.revokeSessionsForAccount(authId, currentSessionId);
  }
}
