import { AppError } from '../../shared/errors.js';
import { env } from '../../config/env.js';
import {
  generateSecureToken,
  hashPassword,
  hashToken,
  validatePasswordPolicy,
  verifyPassword,
} from './password-policy.js';
import type { AuthRepository, InstituteMembershipRecord, UserRecord } from './auth.repository.js';
import type {
  ChangePasswordInput,
  InvitationAcceptInput,
  LoginInput,
  ResetPasswordInput,
} from './auth.schema.js';

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  hostname?: string | null;
}

export function createAuthService(repo: AuthRepository) {
  return {
    async login(input: LoginInput, meta: RequestMeta = {}) {
      const { user, preferredMembership } = await repo.findUserByIdentifier(input.identifier);

      if (!user) {
        await repo.createAuditLog({
          action: 'LOGIN_FAILED',
          result: 'FAILURE',
          metadata: { identifier: input.identifier, reason: 'user_not_found' },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        });
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
      }

      // Check user account status
      if (user.status === 'SUSPENDED') {
        await repo.createAuditLog({
          actorUserId: user.id,
          targetUserId: user.id,
          action: 'LOGIN_FAILED',
          result: 'FAILURE',
          metadata: { reason: 'account_suspended' },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        });
        throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Account has been suspended');
      }

      if (user.status === 'DISABLED') {
        await repo.createAuditLog({
          actorUserId: user.id,
          targetUserId: user.id,
          action: 'LOGIN_FAILED',
          result: 'FAILURE',
          metadata: { reason: 'account_disabled' },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        });
        throw new AppError(403, 'ACCOUNT_DISABLED', 'Account has been disabled');
      }

      if (user.status === 'INVITED' || !user.password_hash) {
        throw new AppError(
          401,
          'ACCOUNT_NOT_ACTIVATED',
          'Account requires invitation activation before logging in',
        );
      }

      // Verify password using Argon2id
      const isValidPassword = await verifyPassword(user.password_hash, input.password);
      if (!isValidPassword) {
        await repo.createAuditLog({
          actorUserId: user.id,
          targetUserId: user.id,
          action: 'LOGIN_FAILED',
          result: 'FAILURE',
          metadata: { reason: 'incorrect_password' },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        });
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
      }

      // Fetch user's active memberships
      const allMemberships = await repo.getUserMemberships(user.id);
      const activeMemberships = allMemberships.filter(
        (m) => m.status !== 'REMOVED' && m.status !== 'removed',
      );

      let activeInstituteId: string | null = null;
      let activeMembership: InstituteMembershipRecord | null = null;

      // Hostname tenant resolution check (if requested on a custom domain or subdomain)
      if (meta.hostname && !meta.hostname.includes('crm.studentconnect.com') && !meta.hostname.includes('localhost')) {
        const domain = await repo.findDomainByHostname(meta.hostname);
        if (domain) {
          const targetMem = activeMemberships.find((m) => m.institute_id === domain.institute_id);
          if (!targetMem) {
            throw new AppError(403, 'FORBIDDEN', 'Access denied to this institute domain');
          }
          activeInstituteId = domain.institute_id;
          activeMembership = targetMem;
        }
      }

      // If preferred membership was identified via Employee Login ID
      if (!activeInstituteId && preferredMembership) {
        if (preferredMembership.status === 'SUSPENDED') {
          throw new AppError(403, 'MEMBERSHIP_SUSPENDED', 'Institute membership is suspended');
        }
        if (preferredMembership.institute?.status === 'SUSPENDED') {
          throw new AppError(403, 'INSTITUTE_SUSPENDED', 'Institute is currently suspended');
        }
        activeInstituteId = preferredMembership.institute_id;
        activeMembership = preferredMembership;
      }

      // If logging in via email without a predetermined tenant
      if (!activeInstituteId) {
        if (activeMemberships.length === 1) {
          const singleMem = activeMemberships[0];
          if (singleMem) {
            if (singleMem.status === 'SUSPENDED') {
              throw new AppError(403, 'MEMBERSHIP_SUSPENDED', 'Institute membership is suspended');
            }
            if (singleMem.institute?.status === 'SUSPENDED') {
              throw new AppError(403, 'INSTITUTE_SUSPENDED', 'Institute is currently suspended');
            }
            activeInstituteId = singleMem.institute_id;
            activeMembership = singleMem;
          }
        } else if (activeMemberships.length > 1) {
          // Multiple institutes: present selection flow without creating an institute-scoped session
          return {
            user: {
              id: user.id,
              fullName: user.full_name,
              email: user.email,
            },
            requiresInstituteSelection: true,
            institutes: activeMemberships.map((m) => ({
              id: m.institute?.id ?? m.institute_id,
              name: m.institute?.name ?? 'Institute',
              code: m.institute?.institute_code ?? '',
              loginId: m.login_id,
              role: m.role,
            })),
          };
        } else if (user.is_super_admin) {
          // Platform Super Admin without institute membership
          activeInstituteId = null;
          activeMembership = null;
        } else {
          throw new AppError(403, 'NO_TENANT_MEMBERSHIP', 'User does not belong to any active institute');
        }
      }

      // Create opaque session
      const rawSessionToken = generateSecureToken(32);
      const sessionTokenHash = hashToken(rawSessionToken);
      const now = Date.now();
      const expiresAt = new Date(now + env.SESSION_IDLE_HOURS * 3600 * 1000);
      const absoluteExpiresAt = new Date(now + env.SESSION_ABSOLUTE_HOURS * 3600 * 1000);

      const session = await repo.createSession({
        userId: user.id,
        activeInstituteId,
        sessionTokenHash,
        expiresAt,
        absoluteExpiresAt,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
      });

      await repo.createAuditLog({
        actorUserId: user.id,
        targetUserId: user.id,
        targetInstituteId: activeInstituteId,
        action: 'LOGIN_SUCCESS',
        result: 'SUCCESS',
        metadata: {
          sessionId: session.id,
          activeInstituteId,
          loginId: activeMembership?.login_id,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      return {
        rawSessionToken,
        session,
        user: {
          id: user.id,
          fullName: user.full_name,
          email: user.email,
        },
        institute: activeMembership?.institute
          ? {
              id: activeMembership.institute.id,
              name: activeMembership.institute.name,
              code: activeMembership.institute.institute_code,
            }
          : null,
        membership: activeMembership
          ? {
              loginId: activeMembership.login_id,
              role: activeMembership.role,
            }
          : null,
        requiresInstituteSelection: false,
      };
    },

    async acceptInvitation(input: InvitationAcceptInput, meta: RequestMeta = {}) {
      const tokenHash = hashToken(input.token);
      const invitation = await repo.findInvitationByTokenHash(tokenHash);

      if (!invitation) {
        throw new AppError(400, 'INVALID_INVITATION', 'Invitation is invalid or not found');
      }

      if (invitation.revoked_at) {
        throw new AppError(400, 'INVITATION_REVOKED', 'Invitation has been revoked');
      }

      if (invitation.used_at) {
        throw new AppError(400, 'INVITATION_ALREADY_USED', 'Invitation has already been used');
      }

      if (new Date() > new Date(invitation.expires_at)) {
        throw new AppError(400, 'INVITATION_EXPIRED', 'Invitation has expired');
      }

      const user = invitation.user;
      if (!user) {
        throw new AppError(400, 'INVALID_INVITATION', 'Associated user identity not found');
      }

      if (user.status === 'SUSPENDED' || user.status === 'DISABLED') {
        throw new AppError(403, 'ACCOUNT_BLOCKED', 'User account is suspended or disabled');
      }

      let passwordHashToSet: string | undefined;

      // If user is new (INVITED) or lacks a password, password is mandatory
      if (user.status === 'INVITED' || !user.password_hash) {
        if (!input.password) {
          throw new AppError(400, 'PASSWORD_REQUIRED', 'Password is required to activate new account');
        }
        const validation = validatePasswordPolicy(input.password);
        if (!validation.valid) {
          throw new AppError(400, 'WEAK_PASSWORD', validation.message ?? 'Password policy violation');
        }
        passwordHashToSet = await hashPassword(input.password);
      } else {
        // Existing user accepting membership into an additional institute:
        // Do NOT overwrite existing user's password!
        passwordHashToSet = undefined;
      }

      await repo.acceptInvitation({
        invitationId: invitation.id,
        userId: user.id,
        membershipId: invitation.membership_id,
        passwordHash: passwordHashToSet,
      });

      await repo.createAuditLog({
        actorUserId: user.id,
        targetUserId: user.id,
        targetInstituteId: invitation.membership?.institute_id ?? null,
        action: 'INVITATION_ACCEPTED',
        result: 'SUCCESS',
        metadata: {
          invitationId: invitation.id,
          invitationType: invitation.invitation_type,
          email: invitation.email,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      return {
        success: true,
        message: 'Invitation accepted and account activated successfully',
      };
    },

    async requestPasswordReset(identifier: string, meta: RequestMeta = {}) {
      const { user } = await repo.findUserByIdentifier(identifier);

      // Protect against user enumeration: always return same message
      const genericResponse = {
        message: 'If an account exists for this identifier, password recovery instructions have been sent.',
      };

      if (!user || user.status !== 'ACTIVE') {
        return genericResponse;
      }

      const rawToken = generateSecureToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + env.RESET_EXPIRY_MINUTES * 60 * 1000);

      await repo.createPasswordResetToken({
        userId: user.id,
        tokenHash,
        expiresAt,
      });

      await repo.createAuditLog({
        actorUserId: user.id,
        targetUserId: user.id,
        action: 'PASSWORD_RESET_REQUESTED',
        result: 'SUCCESS',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      return genericResponse;
    },

    async resetPassword(input: ResetPasswordInput, meta: RequestMeta = {}) {
      const tokenHash = hashToken(input.token);
      const resetRecord = await repo.findPasswordResetToken(tokenHash);

      if (!resetRecord) {
        throw new AppError(400, 'INVALID_RESET_TOKEN', 'Reset token is invalid');
      }

      if (resetRecord.revoked_at || resetRecord.used_at) {
        throw new AppError(400, 'RESET_TOKEN_ALREADY_USED', 'Reset token is no longer valid');
      }

      if (new Date() > new Date(resetRecord.expires_at)) {
        throw new AppError(400, 'RESET_TOKEN_EXPIRED', 'Reset token has expired');
      }

      const validation = validatePasswordPolicy(input.newPassword);
      if (!validation.valid) {
        throw new AppError(400, 'WEAK_PASSWORD', validation.message ?? 'Password policy violation');
      }

      const newHash = await hashPassword(input.newPassword);
      await repo.completePasswordReset(resetRecord.id, resetRecord.user_id, newHash);

      await repo.createAuditLog({
        actorUserId: resetRecord.user_id,
        targetUserId: resetRecord.user_id,
        action: 'PASSWORD_RESET_COMPLETED',
        result: 'SUCCESS',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      return { success: true, message: 'Password has been reset successfully' };
    },

    async changePassword(
      userId: string,
      input: ChangePasswordInput,
      _currentSessionId?: string,
      meta: RequestMeta = {},
    ) {
      const user = await repo.getUserById(userId);
      if (!user || !user.password_hash) {
        throw new AppError(401, 'UNAUTHENTICATED', 'User not found');
      }

      const isCurrentValid = await verifyPassword(user.password_hash, input.currentPassword);
      if (!isCurrentValid) {
        await repo.createAuditLog({
          actorUserId: userId,
          targetUserId: userId,
          action: 'PASSWORD_CHANGED',
          result: 'FAILURE',
          metadata: { reason: 'incorrect_current_password' },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        });
        throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'Current password does not match');
      }

      const validation = validatePasswordPolicy(input.newPassword);
      if (!validation.valid) {
        throw new AppError(400, 'WEAK_PASSWORD', validation.message ?? 'Password policy violation');
      }

      const newHash = await hashPassword(input.newPassword);
      await repo.updateUserPassword(userId, newHash);

      // Invalidate existing sessions
      await repo.revokeAllUserSessions(userId);

      await repo.createAuditLog({
        actorUserId: userId,
        targetUserId: userId,
        action: 'PASSWORD_CHANGED',
        result: 'SUCCESS',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      return { success: true, message: 'Password changed successfully' };
    },

    async switchInstitute(userId: string, sessionId: string, targetInstituteId: string, meta: RequestMeta = {}) {
      const membership = await repo.getMembership(targetInstituteId, userId);
      if (!membership || membership.status === 'REMOVED' || membership.status === 'removed') {
        throw new AppError(403, 'FORBIDDEN', 'User is not a member of the requested institute');
      }

      if (membership.status === 'SUSPENDED') {
        throw new AppError(403, 'MEMBERSHIP_SUSPENDED', 'Membership is suspended for this institute');
      }

      const institute = await repo.getInstituteById(targetInstituteId);
      if (!institute || institute.status === 'SUSPENDED') {
        throw new AppError(403, 'INSTITUTE_SUSPENDED', 'Institute is suspended');
      }

      await repo.updateSessionActiveInstitute(sessionId, targetInstituteId);

      await repo.createAuditLog({
        actorUserId: userId,
        targetUserId: userId,
        targetInstituteId,
        action: 'INSTITUTE_SWITCHED',
        result: 'SUCCESS',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });

      return { success: true, activeInstituteId: targetInstituteId };
    },

    async logout(sessionId: string, userId?: string, meta: RequestMeta = {}) {
      await repo.revokeSession(sessionId);
      if (userId) {
        await repo.createAuditLog({
          actorUserId: userId,
          targetUserId: userId,
          action: 'LOGOUT',
          result: 'SUCCESS',
          metadata: { sessionId },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
        });
      }
      return { success: true };
    },

    async logoutAll(userId: string, meta: RequestMeta = {}) {
      await repo.revokeAllUserSessions(userId);
      await repo.createAuditLog({
        actorUserId: userId,
        targetUserId: userId,
        action: 'LOGOUT_ALL',
        result: 'SUCCESS',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
      });
      return { success: true };
    },

    async listSessions(userId: string) {
      return repo.listUserSessions(userId);
    },

    async revokeSessionById(userId: string, targetSessionId: string) {
      const sessions = await repo.listUserSessions(userId);
      const ownsSession = sessions.some((s) => s.id === targetSessionId);
      if (!ownsSession) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found');
      }
      await repo.revokeSession(targetSessionId);
      return { success: true };
    },

    async getUserInstitutes(userId: string) {
      const memberships = await repo.getUserMemberships(userId);
      return memberships
        .filter((m) => m.status !== 'REMOVED' && m.status !== 'removed')
        .map((m) => ({
          instituteId: m.institute?.id ?? m.institute_id,
          name: m.institute?.name ?? 'Institute',
          code: m.institute?.institute_code ?? '',
          role: m.role,
          loginId: m.login_id,
          status: m.status,
          instituteStatus: m.institute?.status,
        }));
    },

    async validateSession(rawToken: string): Promise<{
      session: { id: string; active_institute_id: string | null };
      user: UserRecord;
      membership: InstituteMembershipRecord | null;
      permissions: string[];
    } | null> {
      const tokenHash = hashToken(rawToken);
      const session = await repo.findSessionByHash(tokenHash);

      if (!session) return null;
      if (session.revoked_at) return null;

      const now = new Date();
      if (now > new Date(session.expires_at)) return null;
      if (now > new Date(session.absolute_expires_at)) return null;

      const user = session.user;
      if (!user || user.status === 'SUSPENDED' || user.status === 'DISABLED') {
        return null;
      }

      let membership: InstituteMembershipRecord | null = null;
      let permissions: string[] = [];

      if (session.active_institute_id) {
        membership = await repo.getMembership(session.active_institute_id, user.id);
        if (!membership || membership.status === 'REMOVED' || membership.status === 'removed' || membership.status === 'SUSPENDED') {
          return null;
        }

        const institute = session.institute;
        if (institute && institute.status === 'SUSPENDED') {
          return null;
        }

        if (membership.role) {
          permissions = await repo.getPermissionsForRole(membership.role, session.active_institute_id);
        }
      }

      // Slide idle expiration
      const newExpiresAt = new Date(Date.now() + env.SESSION_IDLE_HOURS * 3600 * 1000);
      await repo.updateSessionActivity(session.id, newExpiresAt);

      return {
        session: { id: session.id, active_institute_id: session.active_institute_id },
        user,
        membership,
        permissions,
      };
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
