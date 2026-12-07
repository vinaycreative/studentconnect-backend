import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { getJwtSecret } from '../../../middleware/auth-helpers.js';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  PLATFORM_JWT_AUDIENCE,
  PLATFORM_JWT_ISSUER,
} from '../../../middleware/platform-auth.middleware.js';
import { loadPlatformAuthorization } from '../../../middleware/platform-rbac.middleware.js';
import { type EmailService, emailService } from '../../../shared/email.service.js';
import { logger } from '../../../shared/logger.js';
import { JwtError, purposeKey, randomToken, sha256, signJwt, verifyJwt } from '../../../utils/jwt.js';
import {
  buildTotpUri,
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpSecret,
  verifyTotpCode,
} from '../../../utils/totp.js';
import * as repo from './platform-auth.repository.js';
import { buildPlatformOnboardingEmail } from './platform-onboarding-email.template.js';
import type {
  CreatePlatformAccountInput,
  CreatePlatformRoleInput,
  PlatformChangePasswordInput,
  PlatformLoginInput,
  PlatformMfaEnrollConfirmInput,
  PlatformMfaVerifyInput,
  PlatformOnboardingCompleteInput,
  UpdatePlatformRoleInput,
} from './platform-auth.schema.js';
import type {
  BootstrapSuperadminResult,
  PlatformAccount,
  PlatformAuthResult,
  PlatformClientMeta,
  PlatformCurrentAccountDetails,
  PlatformLoginChallenge,
  PlatformMfaEnrollmentChallenge,
  PlatformPermission,
  PlatformRole,
  PlatformRoleWithPermissions,
  PlatformSessionView,
  PlatformTokenBundle,
  SendPlatformOnboardingFn,
} from './platform-auth.types.js';

const MFA_CHALLENGE_PURPOSE = 'studentconnect:platform-auth:mfa-challenge:v1';
const MFA_ENROLL_PURPOSE = 'studentconnect:platform-auth:mfa-enroll:v1';
const MFA_SECRET_KEY_PURPOSE = 'studentconnect:platform-auth:mfa-secret-aes:v1';

const mfaChallengeClaimsSchema = z.object({
  purpose: z.literal('platform_mfa_challenge'),
  sub: z.uuid(),
  exp: z.number(),
});

const mfaEnrollClaimsSchema = z.object({
  purpose: z.literal('platform_mfa_enroll'),
  sub: z.uuid(),
  exp: z.number(),
});

export const createSmtpSendOnboarding = (
  mailer: EmailService = emailService,
): SendPlatformOnboardingFn => async (notice) => {
  const { subject, html, text } = buildPlatformOnboardingEmail(notice);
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
    'Platform staff onboarding email sent',
  );
};

const defaultSendOnboarding: SendPlatformOnboardingFn = createSmtpSendOnboarding();

let dummyHash: string | undefined;

const getDummyHash = async (): Promise<string> => {
  if (!dummyHash) {
    dummyHash = await argon2.hash('studentconnect-platform-dummy-guard', {
      type: argon2.argon2id,
    });
  }
  return dummyHash;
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

const getMfaEncryptionKey = (): Buffer => purposeKey(getJwtSecret(), MFA_SECRET_KEY_PURPOSE);

export interface PlatformAuthServiceOptions {
  sendOnboarding?: SendPlatformOnboardingFn;
  emailService?: EmailService;
  accessTtlSeconds?: number;
  refreshTtlSeconds?: number;
  mfaTtlSeconds?: number;
  activationTtlSeconds?: number;
}

export const createPlatformAuthService = (options: PlatformAuthServiceOptions = {}) => {
  const sendOnboarding =
    options.sendOnboarding ??
    (options.emailService
      ? createSmtpSendOnboarding(options.emailService)
      : defaultSendOnboarding);
  const accessTtl = options.accessTtlSeconds ?? env.PLATFORM_ACCESS_TOKEN_TTL_SECONDS;
  const refreshTtl = options.refreshTtlSeconds ?? env.PLATFORM_REFRESH_TOKEN_TTL_SECONDS;
  const mfaTtl = options.mfaTtlSeconds ?? env.PLATFORM_MFA_TOKEN_TTL_SECONDS;
  const activationTtl = options.activationTtlSeconds ?? env.PLATFORM_ACTIVATION_TTL_SECONDS;

  const mintAccessToken = (authId: string, sessionId: string): string => {
    const now = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub: authId,
        role: 'authenticated',
        aud: PLATFORM_JWT_AUDIENCE,
        iss: PLATFORM_JWT_ISSUER,
        iat: now,
        exp: now + accessTtl,
        jti: randomUUID(),
        session_id: sessionId,
        app_metadata: {
          actor_type: 'platform',
        },
      },
      getJwtSecret(),
    );
  };

  const mintPurposeToken = (
    purposeClaim: 'platform_mfa_challenge' | 'platform_mfa_enroll',
    hkdfPurpose: string,
    authId: string,
  ): string => {
    const now = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        purpose: purposeClaim,
        sub: authId,
        iat: now,
        exp: now + mfaTtl,
        jti: randomUUID(),
      },
      purposeKey(getJwtSecret(), hkdfPurpose),
    );
  };

  const verifyPurposeToken = <T extends Record<string, unknown>>(
    token: string,
    hkdfPurpose: string,
    schema: z.ZodType<T>,
  ): T => {
    let payload: Record<string, unknown>;
    try {
      payload = verifyJwt(token, purposeKey(getJwtSecret(), hkdfPurpose));
    } catch (err) {
      if (err instanceof JwtError) {
        throw err.code === 'EXPIRED'
          ? new AppError(401, 'MFA_TOKEN_EXPIRED', 'MFA token has expired')
          : new AppError(401, 'INVALID_MFA_TOKEN', 'Invalid MFA token');
      }
      throw err;
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new AppError(401, 'INVALID_MFA_TOKEN', 'Invalid MFA token');
    }
    return parsed.data;
  };

  const issueSession = async (
    account: PlatformAccount,
    meta: PlatformClientMeta,
  ): Promise<PlatformTokenBundle> => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + refreshTtl * 1000).toISOString();
    const refreshToken = randomToken('sc_pr_');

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

  const createOnboardingTokenPayload = () => {
    const rawToken = randomToken('sc_pon_', 32);
    const expiresAt = new Date(Date.now() + activationTtl * 1000).toISOString();
    return {
      rawToken,
      tokenHash: sha256(rawToken),
      expiresAt,
    };
  };

  /**
   * Controlled initial superadmin provisioning (never exposed publicly).
   * Issues a one-time onboarding token for the seeded pending superadmin account
   * (or provisions one if absent) and fails once an active superadmin exists.
   */
  const bootstrapSuperadmin = async (input?: {
    email?: string;
    firstName?: string;
    lastName?: string | null;
  }): Promise<BootstrapSuperadminResult> => {
    if (await repo.hasActiveSuperAdmin()) {
      throw new AppError(
        409,
        'SUPER_ADMIN_ALREADY_ACTIVE',
        'An active super administrator already exists',
      );
    }

    const { rawToken, tokenHash, expiresAt } = createOnboardingTokenPayload();
    const sentAt = new Date().toISOString();
    const pending = await repo.findPendingSuperAdminAccount();

    if (pending) {
      const updated = await repo.setPendingOnboardingToken({
        authId: pending.id,
        tokenHash,
        expiresAt,
        sentAt,
        ...(input?.email ? { email: input.email.trim().toLowerCase() } : {}),
        ...(input?.firstName ? { firstName: input.firstName.trim() } : {}),
        ...(input?.lastName !== undefined ? { lastName: input.lastName } : {}),
      });

      return {
        auth_id: updated.id,
        email: updated.email,
        onboarding_token: rawToken,
        expires_at: expiresAt,
      };
    }

    const superAdminRole = await repo.findSuperAdminRole();
    if (!superAdminRole) {
      throw new AppError(500, 'SUPER_ADMIN_ROLE_MISSING', 'super_admin platform role is not initialized');
    }

    const email = input?.email?.trim().toLowerCase() ?? 'superadmin@studentconnect.local';
    const firstName = input?.firstName?.trim() || 'Platform';
    const lastName = input?.lastName !== undefined ? input.lastName : 'Superadmin';

    const created = await repo.createPlatformAccountRpc({
      firstName,
      lastName,
      email,
      phone: null,
      roleIds: [superAdminRole.id],
      activationTokenHash: tokenHash,
      activationExpiresAt: expiresAt,
    });

    return {
      auth_id: created.id,
      email: created.email,
      onboarding_token: rawToken,
      expires_at: expiresAt,
    };
  };

  const completeOnboarding = async (
    input: PlatformOnboardingCompleteInput,
  ): Promise<PlatformMfaEnrollmentChallenge> => {
    const tokenHash = sha256(input.token);
    const pending = await repo.findAccountByActivationTokenHash(tokenHash);

    if (!pending || pending.status !== 'pending') {
      throw new AppError(400, 'INVALID_ONBOARDING_TOKEN', 'Invalid or already used onboarding token');
    }

    if (
      !pending.activation_token_expires_at ||
      new Date(pending.activation_token_expires_at).getTime() <= Date.now()
    ) {
      throw new AppError(400, 'ONBOARDING_TOKEN_EXPIRED', 'Onboarding token has expired');
    }

    const totpSecret = generateTotpSecret();
    const encryptedMfaSecret = encryptMfaSecret(totpSecret, getMfaEncryptionKey());
    const passwordHash = await hashPassword(input.password);
    const verifiedAt = new Date().toISOString();

    const updated = await repo.setCredentialsAndMfaSecret({
      authId: pending.id,
      tokenHash,
      passwordHash,
      encryptedMfaSecret,
      verifiedAt,
    });

    if (!updated) {
      throw new AppError(400, 'INVALID_ONBOARDING_TOKEN', 'Invalid or already used onboarding token');
    }

    return {
      mfa_enroll_token: mintPurposeToken('platform_mfa_enroll', MFA_ENROLL_PURPOSE, updated.id),
      secret: totpSecret,
      otpauth_uri: buildTotpUri({
        secret: totpSecret,
        accountName: updated.email,
        issuer: env.PLATFORM_MFA_ISSUER,
      }),
      expires_in: mfaTtl,
    };
  };

  const confirmMfaEnrollment = async (
    input: PlatformMfaEnrollConfirmInput,
    meta: PlatformClientMeta,
  ): Promise<PlatformAuthResult> => {
    const claims = verifyPurposeToken(
      input.mfa_enroll_token,
      MFA_ENROLL_PURPOSE,
      mfaEnrollClaimsSchema,
    );

    const account = await repo.findAccountById(claims.sub);
    if (
      !account ||
      account.status !== 'pending' ||
      account.mfa_enabled_at !== null ||
      !account.mfa_secret_encrypted ||
      !account.password_hash ||
      !account.email_verified_at
    ) {
      throw new AppError(400, 'MFA_ENROLLMENT_INVALID', 'MFA enrollment is not pending for this account');
    }

    const secret = decryptMfaSecret(account.mfa_secret_encrypted, getMfaEncryptionKey());
    if (!verifyTotpCode(secret, input.code)) {
      throw new AppError(401, 'INVALID_MFA_CODE', 'Invalid MFA verification code');
    }

    const activated = await repo.activateAccountWithMfa({
      authId: account.id,
      mfaEnabledAt: new Date().toISOString(),
    });

    if (!activated) {
      throw new AppError(409, 'MFA_ALREADY_ENROLLED', 'Account has already completed MFA enrollment');
    }

    const [{ roles, permissions }, tokens] = await Promise.all([
      repo.resolveRolesAndPermissionsByAuthId(activated.id),
      issueSession(activated, meta),
    ]);

    return {
      ...tokens,
      account: { ...activated, last_login_at: tokens.session.created_at },
      roles,
      permissions,
    };
  };

  const login = async (input: PlatformLoginInput): Promise<PlatformLoginChallenge> => {
    const account = await repo.findAccountByEmail(input.email);

    if (!account || !account.password_hash) {
      await verifyPassword(await getDummyHash(), input.password);
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }

    const validPassword = await verifyPassword(account.password_hash, input.password);
    if (!validPassword) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }

    if (account.status === 'disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Platform account is disabled');
    }

    if (
      account.status !== 'active' ||
      account.email_verified_at === null ||
      account.mfa_enabled_at === null ||
      account.mfa_secret_encrypted === null
    ) {
      throw new AppError(
        403,
        'MFA_ENROLLMENT_REQUIRED',
        'Account onboarding and mandatory MFA enrollment must be completed before login',
      );
    }

    return {
      mfa_required: true,
      mfa_token: mintPurposeToken('platform_mfa_challenge', MFA_CHALLENGE_PURPOSE, account.id),
      expires_in: mfaTtl,
    };
  };

  const verifyMfaChallenge = async (
    input: PlatformMfaVerifyInput,
    meta: PlatformClientMeta,
  ): Promise<PlatformAuthResult> => {
    const claims = verifyPurposeToken(
      input.mfa_token,
      MFA_CHALLENGE_PURPOSE,
      mfaChallengeClaimsSchema,
    );

    const account = await repo.findAccountById(claims.sub);
    if (!account || account.status === 'disabled') {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Platform account is not active');
    }

    if (
      account.status !== 'active' ||
      account.email_verified_at === null ||
      account.mfa_enabled_at === null ||
      account.mfa_secret_encrypted === null
    ) {
      throw new AppError(403, 'MFA_ENROLLMENT_REQUIRED', 'Mandatory MFA enrollment is required');
    }

    const secret = decryptMfaSecret(account.mfa_secret_encrypted, getMfaEncryptionKey());
    if (!verifyTotpCode(secret, input.code)) {
      throw new AppError(401, 'INVALID_MFA_CODE', 'Invalid MFA verification code');
    }

    const [{ roles, permissions }, tokens] = await Promise.all([
      repo.resolveRolesAndPermissionsByAuthId(account.id),
      issueSession(account, meta),
    ]);

    const { password_hash: _p, mfa_secret_encrypted: _m, activation_token_expires_at: _a, ...publicAccount } =
      account;

    return {
      ...tokens,
      account: { ...publicAccount, last_login_at: tokens.session.created_at },
      roles,
      permissions,
    };
  };

  const refresh = async (
    refreshToken: string,
    meta: PlatformClientMeta,
  ): Promise<PlatformTokenBundle> => {
    const oldHash = sha256(refreshToken);
    const nextRefreshToken = randomToken('sc_pr_');
    const result = await repo.rotateRefreshSessionRpc({
      oldHash,
      newHash: sha256(nextRefreshToken),
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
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
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Platform account is not active');
    }
    if (result.outcome !== 'rotated') {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    }

    return {
      access_token: mintAccessToken(result.authId, result.session.id),
      token_type: 'Bearer',
      expires_in: accessTtl,
      refresh_token: nextRefreshToken,
      session: result.session,
    };
  };

  const logout = async (authId: string, sessionId: string): Promise<void> => {
    await repo.revokeSession(sessionId, authId);
  };

  const getCurrentAccount = async (
    accessToken: string,
    authId: string,
  ): Promise<PlatformCurrentAccountDetails> => {
    const [account, authz] = await Promise.all([
      repo.getMyAccount(accessToken, authId),
      loadPlatformAuthorization(accessToken, authId),
    ]);

    if (!account) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Platform account not found');
    }

    return {
      account,
      roles: authz.roles,
      permissions: authz.permissions,
    };
  };

  const listSessions = async (
    accessToken: string,
    currentSessionId: string,
  ): Promise<PlatformSessionView[]> => {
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
    input: PlatformChangePasswordInput,
  ): Promise<void> => {
    const account = await repo.findAccountById(authId);
    if (!account || account.status !== 'active' || !account.password_hash) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Platform account is not active');
    }

    const matches = await verifyPassword(account.password_hash, input.current_password);
    if (!matches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
    }

    await repo.updatePasswordHash(authId, await hashPassword(input.new_password));
    await repo.revokeAllSessions(authId, currentSessionId);
  };

  // -------------------------------------------------------------------------
  // Platform RBAC & Controlled Account Provisioning
  // -------------------------------------------------------------------------

  const listPermissions = (accessToken: string): Promise<PlatformPermission[]> =>
    repo.listPermissions(accessToken);

  const listRoles = (accessToken: string): Promise<PlatformRoleWithPermissions[]> =>
    repo.listRolesWithPermissions(accessToken);

  const assertActorCanDelegatePermissions = async (
    accessToken: string,
    actorAuthId: string,
    permissionIds: string[],
  ): Promise<{ isSuperAdmin: boolean; permissionKeys: Set<string> }> => {
    const authz = await repo.resolveRolesAndPermissionsByAuthId(actorAuthId);
    const isSuperAdmin = authz.roles.some((r) => r.system_key === 'super_admin');
    const permissionKeys = new Set(authz.permissions);
    if (isSuperAdmin || permissionIds.length === 0) {
      return { isSuperAdmin, permissionKeys };
    }

    const catalog = await repo.listPermissions(accessToken);
    const keyById = new Map(catalog.map((p) => [p.id, p.key]));
    for (const pid of permissionIds) {
      const key = keyById.get(pid);
      if (key && !permissionKeys.has(key)) {
        throw new AppError(
          403,
          'PRIVILEGE_ESCALATION',
          'Cannot assign platform permissions beyond your own authority',
        );
      }
    }
    return { isSuperAdmin, permissionKeys };
  };

  const assertActorCanManageRoles = async (
    accessToken: string,
    actorAuthId: string,
    roleIds: string[],
    targetAccountAuthId?: string,
  ): Promise<void> => {
    const authz = await repo.resolveRolesAndPermissionsByAuthId(actorAuthId);
    const isSuperAdmin = authz.roles.some((r) => r.system_key === 'super_admin');
    if (isSuperAdmin) return;

    const actorPerms = new Set(authz.permissions);
    const allRoles = await repo.listRolesWithPermissions(accessToken);
    const roleMap = new Map(allRoles.map((r) => [r.id, r]));

    if (targetAccountAuthId) {
      const targetAuthz = await repo.resolveRolesAndPermissionsByAuthId(targetAccountAuthId);
      if (targetAuthz.roles.some((r) => r.system_key === 'super_admin')) {
        throw new AppError(
          403,
          'SUPER_ADMIN_PROTECTED',
          'Only a super_admin can modify a super_admin account',
        );
      }
      for (const perm of targetAuthz.permissions) {
        if (!actorPerms.has(perm)) {
          throw new AppError(
            403,
            'PRIVILEGE_ESCALATION',
            'Cannot modify an account holding authority beyond your own',
          );
        }
      }
    }

    for (const rid of roleIds) {
      const role = roleMap.get(rid);
      if (!role) continue;
      if (role.system_key === 'super_admin') {
        throw new AppError(
          403,
          'SUPER_ADMIN_PROTECTED',
          'Only a super_admin can assign or provision the super_admin role',
        );
      }
      if (role.permissions.some((p) => !actorPerms.has(p.key))) {
        throw new AppError(
          403,
          'PRIVILEGE_ESCALATION',
          'Cannot delegate a platform role holding permissions beyond your own authority',
        );
      }
    }
  };

  const createRole = (
    accessToken: string,
    input: CreatePlatformRoleInput,
    actorAuthId?: string,
  ): Promise<PlatformRoleWithPermissions> =>
    (async () => {
      if (actorAuthId && input.permission_ids.length > 0) {
        await assertActorCanDelegatePermissions(accessToken, actorAuthId, input.permission_ids);
      }

      const created = await repo.createRole(accessToken, {
        name: input.name,
        description: input.description ?? null,
      });

      if (input.permission_ids.length > 0) {
        await repo.setRolePermissionsRpc(accessToken, created.id, input.permission_ids);
      }

      const roles = await repo.listRolesWithPermissions(accessToken);
      const match = roles.find((r) => r.id === created.id);
      return match ?? { ...created, permissions: [] };
    })();

  const updateRole = async (
    accessToken: string,
    roleId: string,
    input: UpdatePlatformRoleInput,
    actorAuthId?: string,
  ): Promise<PlatformRole> => {
    const existing = await repo.findRoleById(roleId);
    if (!existing) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Platform role not found');
    }
    if (existing.system_key && input.status === 'archived') {
      throw new AppError(403, 'SYSTEM_ROLE_PROTECTED', 'System platform roles cannot be archived');
    }
    if (existing.system_key === 'super_admin' && input.status && input.status !== 'active') {
      throw new AppError(403, 'SYSTEM_ROLE_PROTECTED', 'super_admin role must remain active');
    }

    if (actorAuthId) {
      const actorAuthz = await repo.resolveRolesAndPermissionsByAuthId(actorAuthId);
      const isSuperAdmin = actorAuthz.roles.some((r) => r.system_key === 'super_admin');
      if (!isSuperAdmin) {
        if (existing.system_key === 'super_admin') {
          throw new AppError(
            403,
            'SUPER_ADMIN_PROTECTED',
            'Only a super_admin can modify the super_admin role',
          );
        }
        const roles = await repo.listRolesWithPermissions(accessToken);
        const targetWithPerms = roles.find((r) => r.id === roleId);
        const actorPerms = new Set(actorAuthz.permissions);
        if (targetWithPerms?.permissions.some((p) => !actorPerms.has(p.key))) {
          throw new AppError(
            403,
            'PRIVILEGE_ESCALATION',
            'Cannot modify a platform role holding permissions beyond your own authority',
          );
        }
      }
    }

    const updated = await repo.updateRole(accessToken, roleId, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    });

    if (!updated) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Platform role not found');
    }
    return updated;
  };

  const setRolePermissions = async (
    accessToken: string,
    roleId: string,
    permissionIds: string[],
    actorAuthId?: string,
  ): Promise<PlatformRoleWithPermissions> => {
    const rolesBefore = await repo.listRolesWithPermissions(accessToken);
    const existing = rolesBefore.find((r) => r.id === roleId);
    if (!existing) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Platform role not found');
    }

    if (actorAuthId) {
      const { isSuperAdmin, permissionKeys } = await assertActorCanDelegatePermissions(
        accessToken,
        actorAuthId,
        permissionIds,
      );
      if (!isSuperAdmin) {
        if (existing.system_key === 'super_admin') {
          throw new AppError(
            403,
            'SUPER_ADMIN_PROTECTED',
            'Only a super_admin can modify super_admin role permissions',
          );
        }
        if (existing.permissions.some((p) => !permissionKeys.has(p.key))) {
          throw new AppError(
            403,
            'PRIVILEGE_ESCALATION',
            'Cannot modify a platform role holding permissions beyond your own authority',
          );
        }
      }
    }

    await repo.setRolePermissionsRpc(accessToken, roleId, permissionIds);
    const roles = await repo.listRolesWithPermissions(accessToken);
    const match = roles.find((r) => r.id === roleId);
    if (!match) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Platform role not found');
    }
    return match;
  };

  const provisionAccount = async (
    input: CreatePlatformAccountInput,
    actorContext?: { authId: string; accessToken: string },
  ): Promise<{ account: PlatformAccount; roles: PlatformRole[] }> => {
    if (actorContext) {
      await assertActorCanManageRoles(actorContext.accessToken, actorContext.authId, input.role_ids);
    }

    const { rawToken, tokenHash, expiresAt } = createOnboardingTokenPayload();
    const account = await repo.createPlatformAccountRpc({
      firstName: input.first_name,
      lastName: input.last_name ?? null,
      email: input.email,
      phone: input.phone ?? null,
      roleIds: input.role_ids,
      activationTokenHash: tokenHash,
      activationExpiresAt: expiresAt,
      ...(actorContext ? { actorAuthId: actorContext.authId } : {}),
    });

    await sendOnboarding({
      authId: account.id,
      email: account.email,
      token: rawToken,
      expiresAt,
    });

    const roles = await repo.resolveRolesAndPermissionsByAuthId(account.id);
    return {
      account,
      roles: roles.roles.map((r) => ({
        ...r,
        description: null,
        status: 'active',
        created_at: account.created_at,
        updated_at: account.updated_at,
      })),
    };
  };

  const getAccountRoles = async (accessToken: string, authId: string): Promise<PlatformRole[]> => {
    const account = await repo.findAccountById(authId);
    if (!account) {
      throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'Platform account not found');
    }
    return repo.getRolesForAccount(accessToken, authId);
  };

  const setAccountRoles = async (
    accessToken: string,
    authId: string,
    roleIds: string[],
    actorAuthId?: string,
  ): Promise<PlatformRole[]> => {
    if (actorAuthId) {
      await assertActorCanManageRoles(accessToken, actorAuthId, roleIds, authId);
    }
    await repo.setAuthRolesRpc(accessToken, authId, roleIds);
    return repo.getRolesForAccount(accessToken, authId);
  };

  return {
    bootstrapSuperadmin,
    completeOnboarding,
    confirmMfaEnrollment,
    login,
    verifyMfaChallenge,
    refresh,
    logout,
    getCurrentAccount,
    listSessions,
    revokeSessionById,
    revokeOtherSessions,
    changePassword,
    listPermissions,
    listRoles,
    createRole,
    updateRole,
    setRolePermissions,
    provisionAccount,
    getAccountRoles,
    setAccountRoles,
  };
};

export type PlatformAuthService = ReturnType<typeof createPlatformAuthService>;
export const platformAuthService = createPlatformAuthService();
