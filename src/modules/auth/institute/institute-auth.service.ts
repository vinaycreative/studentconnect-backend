import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  INSTITUTE_JWT_AUDIENCE,
  INSTITUTE_JWT_ISSUER,
} from '../../../middleware/institute-auth.middleware.js';
import { type EmailService, emailService } from '../../../shared/email.service.js';
import { logger } from '../../../shared/logger.js';
import { JwtError, purposeKey, randomToken, sha256, signJwt, verifyJwt } from '../../../utils/jwt.js';
import {
  buildInstituteActivationEmail,
  buildInstituteVerificationEmail,
} from './institute-activation-email.template.js';
import { buildInstitutePasswordResetEmail } from './institute-password-reset-email.template.js';
import * as repo from './institute-auth.repository.js';
import { claimOwnerTrialRpc } from '../../platform/subscriptions/subscriptions.repository.js';
import {
  type ActivateInput,
  type ChangePasswordInput,
  type LoginInput,
  type ForgotPasswordInput,
  type PasswordResetStatusInput,
  type ResetPasswordInput,
  parseIdentifier,
  type ResendInput,
} from './institute-auth.schema.js';
import type {
  ActivationStatus,
  AuthAccount,
  ClientMeta,
  IdentifierType,
  LoginResult,
  PasswordResetStatus,
  SendActivationFn,
  SendVerifyFn,
  SendPasswordResetFn,
  SessionView,
  SwitchWorkspaceResult,
  TokenBundle,
  TrialActivationSummary,
} from './institute-auth.types.js';

const VERIFY_PURPOSE = 'studentconnect:institute-auth:identifier-verification:v1';

const verifyClaimsSchema = z.object({
  purpose: z.literal('institute_identifier_verify'),
  sub: z.uuid(),
  identifier_type: z.enum(['email', 'phone']),
  identifier: z.string().min(1),
  exp: z.number(),
});

export const createSmtpSendVerify = (
  mailer: EmailService = emailService,
): SendVerifyFn => async (notice) => {
  if (notice.type !== 'email') {
    logger.info(
      { authId: notice.authId, type: notice.type, expiresAt: notice.expiresAt },
      'Institute verification token issued',
    );
    return;
  }

  const { subject, html, text } = buildInstituteVerificationEmail(notice);
  const result = await mailer.sendMail({
    to: notice.identifier,
    subject,
    html,
    text,
  });

  logger.info(
    {
      authId: notice.authId,
      type: notice.type,
      expiresAt: notice.expiresAt,
      messageId: result.messageId,
    },
    'Institute verification email sent',
  );
};

const defaultSendVerify: SendVerifyFn = createSmtpSendVerify();

export const createSmtpSendActivation = (
  mailer: EmailService = emailService,
): SendActivationFn => async (notice) => {
  const { subject, html, text } = buildInstituteActivationEmail(notice);
  const result = await mailer.sendMail({
    to: notice.email,
    subject,
    html,
    text,
  });

  logger.info(
    {
      authId: notice.authId,
      expiresAt: notice.expiresAt,
      messageId: result.messageId,
    },
    'Institute activation email sent',
  );
};

export const createSmtpSendPasswordReset = (
  mailer: EmailService = emailService,
): SendPasswordResetFn => async (notice) => {
  const { subject, html, text } = buildInstitutePasswordResetEmail(notice);
  const result = await mailer.sendMail({ to: notice.email, subject, html, text });
  logger.info(
    { authId: notice.authId, expiresAt: notice.expiresAt, messageId: result.messageId },
    'Institute password reset email sent',
  );
};

const defaultSendActivation: SendActivationFn = createSmtpSendActivation();

let dummyHash: string | undefined;

const getDummyHash = async (): Promise<string> => {
  if (!dummyHash) {
    dummyHash = await argon2.hash('studentconnect-dummy-timing-guard', { type: argon2.argon2id });
  }
  return dummyHash;
};

const getSecret = (): string => {
  if (!env.SUPABASE_JWT_SECRET) {
    throw new Error('SUPABASE_JWT_SECRET must be configured');
  }
  return env.SUPABASE_JWT_SECRET;
};

const hashPassword = (password: string): Promise<string> =>
  argon2.hash(password, { type: argon2.argon2id });

const verifyPassword = async (hash: string, password: string): Promise<boolean> => {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
};

export const buildActivationUrl = (rawToken: string): string => {
  const base = env.INSTITUTE_ACTIVATION_BASE_URL;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}token=${encodeURIComponent(rawToken)}`;
};

export interface AuthServiceOptions {
  sendVerify?: SendVerifyFn;
  sendActivation?: SendActivationFn;
  sendPasswordReset?: SendPasswordResetFn;
  emailService?: EmailService;
  accessTtlSeconds?: number;
  refreshTtlSeconds?: number;
  verifyTtlSeconds?: number;
  activationTtlSeconds?: number;
  activationResendCooldownSeconds?: number;
}

export const createAuthService = (options: AuthServiceOptions = {}) => {
  const sendVerify =
    options.sendVerify ??
    (options.emailService ? createSmtpSendVerify(options.emailService) : defaultSendVerify);
  const sendActivation =
    options.sendActivation ??
    (options.emailService ? createSmtpSendActivation(options.emailService) : defaultSendActivation);
  const sendPasswordReset =
    options.sendPasswordReset ??
    (options.emailService
      ? createSmtpSendPasswordReset(options.emailService)
      : createSmtpSendPasswordReset());
  const accessTtl = options.accessTtlSeconds ?? env.INSTITUTE_ACCESS_TOKEN_TTL_SECONDS;
  const refreshTtl = options.refreshTtlSeconds ?? env.INSTITUTE_REFRESH_TOKEN_TTL_SECONDS;
  const verifyTtl = options.verifyTtlSeconds ?? env.INSTITUTE_VERIFICATION_TOKEN_TTL_SECONDS;
  const activationTtl = options.activationTtlSeconds ?? env.INSTITUTE_ACTIVATION_TTL_SECONDS;
  const resendCooldown =
    options.activationResendCooldownSeconds ?? env.INSTITUTE_ACTIVATION_RESEND_COOLDOWN_SECONDS;

  const mintAccessToken = (authId: string, sessionId: string, instituteId?: string): string => {
    const now = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub: authId,
        role: 'authenticated',
        aud: INSTITUTE_JWT_AUDIENCE,
        iss: INSTITUTE_JWT_ISSUER,
        iat: now,
        exp: now + accessTtl,
        jti: randomUUID(),
        session_id: sessionId,
        app_metadata: {
          actor_type: 'institute',
          ...(instituteId ? { institute_id: instituteId } : {}),
        },
      },
      getSecret(),
    );
  };

  const issueVerifyToken = async (authId: string, type: IdentifierType, identifier: string) => {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + verifyTtl;
    const token = signJwt(
      {
        purpose: 'institute_identifier_verify',
        sub: authId,
        identifier_type: type,
        identifier,
        iat: now,
        exp,
        jti: randomUUID(),
      },
      purposeKey(getSecret(), VERIFY_PURPOSE),
    );

    await sendVerify({
      authId,
      type,
      identifier,
      token,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  };

  const issueSession = async (account: AuthAccount, meta: ClientMeta): Promise<TokenBundle> => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + refreshTtl * 1000).toISOString();
    const refreshToken = randomToken('sc_ir_');

    const session = await repo.insertSession({
      authId: account.id,
      refreshTokenHash: sha256(refreshToken),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      expiresAt,
    });

    await repo.updateLastLogin(account.id, nowIso);

    return {
      access_token: mintAccessToken(account.id, session.id),
      token_type: 'Bearer',
      expires_in: accessTtl,
      refresh_token: refreshToken,
      session,
    };
  };

  const createActivationTokenPayload = () => {
    const rawToken = randomToken('sc_act_', 32);
    const expiresAt = new Date(Date.now() + activationTtl * 1000).toISOString();
    return {
      rawToken,
      tokenHash: sha256(rawToken),
      expiresAt,
    };
  };

  const dispatchActivation = async (input: {
    authId: string;
    email: string;
    rawToken: string;
    expiresAt: string;
    recipientName?: string;
    instituteName?: string;
  }): Promise<void> => {
    await sendActivation({
      authId: input.authId,
      email: input.email,
      token: input.rawToken,
      activationUrl: buildActivationUrl(input.rawToken),
      expiresAt: input.expiresAt,
      ...(input.recipientName ? { recipientName: input.recipientName } : {}),
      ...(input.instituteName ? { instituteName: input.instituteName } : {}),
    });
  };

  const activateAccount = async (
    input: ActivateInput,
    meta: ClientMeta,
  ): Promise<{ account: AuthAccount; tokens: TokenBundle; trial: TrialActivationSummary }> => {
    const tokenHash = sha256(input.token);
    const pending = await repo.findByActivationTokenHash(tokenHash);

    if (!pending || pending.status !== 'pending' || pending.email_verified_at !== null) {
      throw new AppError(400, 'INVALID_ACTIVATION_TOKEN', 'Invalid or already used activation link');
    }

    if (
      !pending.activation_token_expires_at ||
      new Date(pending.activation_token_expires_at).getTime() <= Date.now()
    ) {
      throw new AppError(400, 'ACTIVATION_TOKEN_EXPIRED', 'Activation link has expired');
    }

    const passwordHash = await hashPassword(input.password);
    const verifiedAt = new Date().toISOString();
    const activated = await repo.activateAccountWithPassword({
      authId: pending.id,
      tokenHash,
      passwordHash,
      verifiedAt,
    });

    if (!activated) {
      throw new AppError(400, 'INVALID_ACTIVATION_TOKEN', 'Invalid or already used activation link');
    }

    const trial = await claimOwnerTrialRpc(activated.id);

    const tokens = await issueSession(activated, meta);
    return {
      account: { ...activated, last_login_at: tokens.session.created_at },
      tokens,
      trial,
    };
  };

  const getActivationStatus = async (token: string): Promise<ActivationStatus> => {
    const tokenHash = sha256(token);
    if (token.startsWith('sc_inv_')) {
      return repo.findInvitationActivationStatus(tokenHash);
    }

    const record = await repo.findByActivationTokenHash(tokenHash);
    if (!record) {
      return 'invalid';
    }
    if (record.activation_token_state === 'consumed' || record.status === 'active' || record.email_verified_at !== null) {
      return 'already_activated';
    }
    if (record.status !== 'pending') return 'invalid';
    if (
      !record.activation_token_expires_at ||
      new Date(record.activation_token_expires_at).getTime() <= Date.now()
    ) {
      return 'expired';
    }
    return 'pending_activation';
  };

  const resendActivation = async (email: string): Promise<void> => {
    const record = await repo.findActivationByEmail(email);
    if (!record || !record.email) {
      return;
    }

    if (record.status === 'active' || record.email_verified_at !== null) {
      throw new AppError(
        409,
        'ACCOUNT_ALREADY_ACTIVATED',
        'Account is already activated. Please sign in instead.',
      );
    }

    if (record.status !== 'pending') {
      return;
    }

    if (record.activation_sent_at && resendCooldown > 0) {
      const elapsedMs = Date.now() - new Date(record.activation_sent_at).getTime();
      if (elapsedMs < resendCooldown * 1000) {
        throw new AppError(
          429,
          'ACTIVATION_RESEND_COOLDOWN',
          'Please wait before requesting another activation email',
        );
      }
    }

    const { rawToken, tokenHash, expiresAt } = createActivationTokenPayload();
    const sentAt = new Date().toISOString();
    const updated = await repo.updateActivationToken({
      authId: record.id,
      tokenHash,
      expiresAt,
      sentAt,
    });

    if (!updated) {
      const latest = await repo.findActivationByEmail(email);
      if (latest && (latest.status === 'active' || latest.email_verified_at !== null)) {
        throw new AppError(
          409,
          'ACCOUNT_ALREADY_ACTIVATED',
          'Account is already activated. Please sign in instead.',
        );
      }
      return;
    }

    await dispatchActivation({
      authId: record.id,
      email: record.email,
      rawToken,
      expiresAt,
    });
  };

  const requestPasswordReset = async (input: ForgotPasswordInput): Promise<void> => {
    const email = input.email.trim().toLowerCase();
    const account = await repo.findAccountByIdentifier('email', email);
    if (!account || account.status !== 'active' || !account.email || !account.email_verified_at) return;

    const rawToken = randomToken('sc_pr_');
    const expiresAt = new Date(Date.now() + env.INSTITUTE_PASSWORD_RESET_TTL_SECONDS * 1000).toISOString();
    const requestedAt = new Date().toISOString();
    const updated = await repo.issuePasswordResetToken({
      authId: account.id,
      tokenHash: sha256(rawToken),
      expiresAt,
      requestedAt,
    });
    if (!updated) return;

    const base = env.INSTITUTE_PASSWORD_RESET_BASE_URL;
    const separator = base.includes('?') ? '&' : '?';
    await sendPasswordReset({
      authId: account.id,
      email: account.email,
      resetUrl: `${base}${separator}token=${encodeURIComponent(rawToken)}`,
      expiresAt,
    });
  };

  const resetPassword = async (input: ResetPasswordInput): Promise<void> => {
    const updated = await repo.consumePasswordResetToken({
      tokenHash: sha256(input.token),
      passwordHash: await hashPassword(input.password),
      consumedAt: new Date().toISOString(),
    });
    if (!updated) {
      throw new AppError(400, 'INVALID_PASSWORD_RESET_TOKEN', 'This password reset link is invalid or expired');
    }
    await repo.revokeAllSessions(updated.id);
  };

  const getPasswordResetStatus = async (
    input: PasswordResetStatusInput,
  ): Promise<PasswordResetStatus> => repo.findPasswordResetStatus(sha256(input.token));

  /** Verifies secondary identifiers on already-active accounts (never activates pending accounts). */
  const verifyIdentifier = async (token: string): Promise<AuthAccount> => {
    let payload: Record<string, unknown>;
    try {
      payload = verifyJwt(token, purposeKey(getSecret(), VERIFY_PURPOSE));
    } catch (err) {
      if (err instanceof JwtError) {
        throw err.code === 'EXPIRED'
          ? new AppError(400, 'VERIFICATION_TOKEN_EXPIRED', 'Verification token has expired')
          : new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Invalid verification token');
      }
      throw err;
    }

    const parsed = verifyClaimsSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Invalid verification token');
    }

    const { sub: authId, identifier_type: type, identifier } = parsed.data;
    const account = await repo.findAccountById(authId);
    if (!account) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Invalid verification token');
    }
    if (account.status === 'pending') {
      throw new AppError(
        403,
        'ACTIVATION_REQUIRED',
        'Pending accounts must activate via the email activation link and set a password',
      );
    }
    if (account.status === 'disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is disabled');
    }

    const currentValue = type === 'email' ? account.email : account.phone;
    if (currentValue !== identifier) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Verification token no longer valid');
    }

    const alreadyVerified =
      type === 'email' ? account.email_verified_at !== null : account.phone_verified_at !== null;
    if (alreadyVerified) {
      throw new AppError(409, 'ALREADY_VERIFIED', 'Identifier is already verified');
    }

    const updated = await repo.verifyAccountIdentifier({
      authId: account.id,
      type,
      identifier,
      verifiedAt: new Date().toISOString(),
      activate: false,
    });

    if (!updated) {
      throw new AppError(409, 'ALREADY_VERIFIED', 'Identifier is already verified');
    }
    return updated;
  };

  /** Resends verification only for active accounts with an unverified secondary identifier. */
  const resendVerification = async (input: ResendInput): Promise<void> => {
    const type: IdentifierType = input.email !== undefined ? 'email' : 'phone';
    const value = input.email ?? input.phone!;
    const account = await repo.findAccountByIdentifier(type, value);

    if (!account || account.status !== 'active') return;

    const verifiedAt = type === 'email' ? account.email_verified_at : account.phone_verified_at;
    if (verifiedAt !== null) return;

    await issueVerifyToken(account.id, type, value);
  };

  const login = async (input: LoginInput, meta: ClientMeta): Promise<LoginResult> => {
    const { type, value } = parseIdentifier(input.identifier);
    const account = await repo.findAccountByIdentifier(type, value);

    if (!account || !account.password_hash) {
      await verifyPassword(await getDummyHash(), input.password);
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }

    const validPassword = await verifyPassword(account.password_hash, input.password);
    if (!validPassword) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }
    if (account.status === 'disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is disabled');
    }

    const verifiedAt = type === 'email' ? account.email_verified_at : account.phone_verified_at;
    if (account.status !== 'active' || verifiedAt === null) {
      throw new AppError(403, 'IDENTIFIER_NOT_VERIFIED', 'Login identifier must be verified first');
    }

    const tokens = await issueSession(account, meta);
    const { password_hash: _hash, ...publicAccount } = account;

    return {
      ...tokens,
      account: { ...publicAccount, last_login_at: tokens.session.created_at },
    };
  };

  const refresh = async (
    refreshToken: string,
    meta: ClientMeta,
    instituteId?: string,
  ): Promise<TokenBundle> => {
    const oldHash = sha256(refreshToken);
    const nextRefreshToken = randomToken('sc_ir_');
    const result = await repo.rotateRefreshSessionRpc({
      oldHash,
      newHash: sha256(nextRefreshToken),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      instituteId,
    });

    if (result.outcome === 'invalid') {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    }
    if (result.outcome === 'replay_detected') {
      throw new AppError(
        401,
        'REFRESH_TOKEN_REUSED',
        'Refresh token reuse detected; session has been revoked',
      );
    }
    if (result.outcome === 'session_revoked') {
      throw new AppError(401, 'SESSION_REVOKED', 'Session has been revoked');
    }
    if (result.outcome === 'session_expired') {
      throw new AppError(401, 'SESSION_EXPIRED', 'Session has expired');
    }
    if (result.outcome === 'account_disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is not active');
    }
    if (result.outcome === 'institute_access_denied') {
      throw new AppError(
        403,
        'INSTITUTE_ACCESS_DENIED',
        'Active membership in this institute is required',
      );
    }
    if (result.outcome !== 'rotated') {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    }

    return {
      access_token: mintAccessToken(result.authId, result.session.id, instituteId),
      token_type: 'Bearer',
      expires_in: accessTtl,
      refresh_token: nextRefreshToken,
      session: result.session,
    };
  };

  const switchWorkspace = async (
    authId: string,
    sessionId: string,
    instituteId: string,
  ): Promise<SwitchWorkspaceResult> => {
    const membership = await repo.findActiveMembershipForSwitch(authId, instituteId);
    if (!membership) {
      throw new AppError(
        403,
        'INSTITUTE_ACCESS_DENIED',
        'Active membership in this institute is required',
      );
    }

    return {
      access_token: mintAccessToken(authId, sessionId, instituteId),
      token_type: 'Bearer',
      expires_in: accessTtl,
      institute_id: instituteId,
      membership,
    };
  };

  const logout = async (authId: string, sessionId: string): Promise<void> => {
    await repo.revokeSession(sessionId, authId);
  };

  const getCurrentAccount = async (accessToken: string): Promise<AuthAccount> => {
    const account = await repo.getMyAccount(accessToken);
    if (!account) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication account not found');
    }
    return account;
  };

  const listSessions = async (accessToken: string, currentSessionId: string): Promise<SessionView[]> => {
    const sessions = await repo.listMySessions(accessToken);
    return sessions.map((s) => ({ ...s, is_current: s.id === currentSessionId }));
  };

  const revokeSessionById = async (authId: string, targetSessionId: string): Promise<void> => {
    const owned = await repo.sessionBelongsTo(targetSessionId, authId);
    if (!owned) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found');
    }
    await repo.revokeSession(targetSessionId, authId);
  };

  const revokeOtherSessions = async (
    authId: string,
    currentSessionId: string,
    includeCurrent: boolean,
  ): Promise<void> => {
    await repo.revokeAllSessions(authId, includeCurrent ? undefined : currentSessionId);
  };

  const changePassword = async (
    authId: string,
    currentSessionId: string,
    input: ChangePasswordInput,
  ): Promise<void> => {
    const account = await repo.findAccountById(authId);
    if (!account || account.status !== 'active' || !account.password_hash) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Authentication account is not active');
    }

    const matches = await verifyPassword(account.password_hash, input.current_password);
    if (!matches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
    }

    await repo.updatePasswordHash(authId, await hashPassword(input.new_password));
    await repo.revokeAllSessions(authId, currentSessionId);
  };

  return {
    createActivationTokenPayload,
    dispatchActivation,
    activateAccount,
    getActivationStatus,
    resendActivation,
    requestPasswordReset,
    resetPassword,
    getPasswordResetStatus,
    verifyIdentifier,
    resendVerification,
    login,
    refresh,
    switchWorkspace,
    logout,
    getCurrentAccount,
    listSessions,
    revokeSessionById,
    revokeOtherSessions,
    changePassword,
    hashAccountPassword: hashPassword,
    issueSessionForAccount: issueSession,
  };
};

export type AuthService = ReturnType<typeof createAuthService>;
export const authService = createAuthService();
