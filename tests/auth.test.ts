import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import {
  hashPassword,
  hashToken,
  validatePasswordPolicy,
  verifyPassword,
} from '../src/modules/auth/password-policy.js';
import { isEmployeeLoginId } from '../src/modules/identity/identity-generators.js';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { createAuthController } from '../src/modules/auth/auth.controller.js';
import { createRequireSession } from '../src/modules/auth/auth.middleware.js';
import { errorHandler } from '../src/shared/errors.js';
import type {
  AuthRepository,
  InstituteMembershipRecord,
  InvitationRecord,
  ResetTokenRecord,
  SessionRecord,
  UserRecord,
} from '../src/modules/auth/auth.repository.js';

describe('Auth Module & Password Security', () => {
  describe('Password Policy & Argon2id Hashing', () => {
    it('enforces minimum 15 characters policy', () => {
      const short = validatePasswordPolicy('ShortPass123!');
      expect(short.valid).toBe(false);
      expect(short.message).toContain('at least 15 characters');

      const validLength = validatePasswordPolicy('A-Very-Secure-Passphrase-2026');
      expect(validLength.valid).toBe(true);
    });

    it('permits passphrases with spaces and special characters', () => {
      const passphrase = validatePasswordPolicy('correct horse battery staple for coaching');
      expect(passphrase.valid).toBe(true);
    });

    it('rejects commonly used and easily guessed passwords', () => {
      const weak = validatePasswordPolicy('password123456789');
      expect(weak.valid).toBe(false);
      expect(weak.message).toContain('too common');

      const adminPass = validatePasswordPolicy('admin1234567890');
      expect(adminPass.valid).toBe(false);
    });

    it('rejects passwords consisting of single repeated characters', () => {
      const repeated = validatePasswordPolicy('aaaaaaaaaaaaaaaa');
      expect(repeated.valid).toBe(false);
    });

    it('hashes passwords using Argon2id and verifies correctly', async () => {
      const plainPassword = 'SuperSecretPassphrase#2026!';
      const hash = await hashPassword(plainPassword);

      expect(hash).toContain('$argon2id$');
      expect(await verifyPassword(hash, plainPassword)).toBe(true);
      expect(await verifyPassword(hash, 'WrongPasswordEntirely123')).toBe(false);
    });
  });

  describe('CRM Authentication & Sessions Endpoints', () => {
    const validTestPassword = 'SecurePassphraseForTesting#123';

    async function buildMockAuthEnvironment() {
      const passwordHash = await hashPassword(validTestPassword);

      const users: Record<string, UserRecord> = {
        'user-1': {
          id: 'user-1',
          full_name: 'Rahul Sharma',
          email: 'rahul@allen.edu',
          normalized_email: 'rahul@allen.edu',
          email_verified_at: new Date().toISOString(),
          password_hash: passwordHash,
          status: 'ACTIVE',
          is_super_admin: false,
          password_changed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        'user-invited': {
          id: 'user-invited',
          full_name: 'Invited Staff',
          email: 'invited@allen.edu',
          normalized_email: 'invited@allen.edu',
          email_verified_at: null,
          password_hash: null,
          status: 'INVITED',
          is_super_admin: false,
          password_changed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        'user-suspended': {
          id: 'user-suspended',
          full_name: 'Suspended User',
          email: 'suspended@allen.edu',
          normalized_email: 'suspended@allen.edu',
          email_verified_at: new Date().toISOString(),
          password_hash: passwordHash,
          status: 'SUSPENDED',
          is_super_admin: false,
          password_changed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        'user-multi': {
          id: 'user-multi',
          full_name: 'Multi-Institute Teacher',
          email: 'multi@allen.edu',
          normalized_email: 'multi@allen.edu',
          email_verified_at: new Date().toISOString(),
          password_hash: passwordHash,
          status: 'ACTIVE',
          is_super_admin: false,
          password_changed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      };

      const memberships: Record<string, InstituteMembershipRecord> = {
        'mem-1': {
          id: 'mem-1',
          institute_id: '11111111-1111-4111-8111-111111111111',
          user_id: 'user-1',
          branch_id: 'br-1',
          login_id: 'ACPUN001E001',
          employee_sequence: 1,
          role: 'INSTITUTE_ADMIN',
          status: 'ACTIVE',
          invited_by: null,
          joined_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          institute: {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Allen Career Institute',
            institute_code: 'ACPUN001',
            status: 'ACTIVE',
          },
        },
        'mem-multi-1': {
          id: 'mem-multi-1',
          institute_id: '11111111-1111-4111-8111-111111111111',
          user_id: 'user-multi',
          branch_id: null,
          login_id: 'ACPUN001E002',
          employee_sequence: 2,
          role: 'TEACHER',
          status: 'ACTIVE',
          invited_by: null,
          joined_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          institute: {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Allen Pune',
            institute_code: 'ACPUN001',
            status: 'ACTIVE',
          },
        },
        'mem-multi-2': {
          id: 'mem-multi-2',
          institute_id: '22222222-2222-4222-8222-222222222222',
          user_id: 'user-multi',
          branch_id: null,
          login_id: 'ACMUM001E005',
          employee_sequence: 5,
          role: 'TEACHER',
          status: 'ACTIVE',
          invited_by: null,
          joined_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          institute: {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Allen Mumbai',
            institute_code: 'ACMUM001',
            status: 'ACTIVE',
          },
        },
      };

      const sessions: Record<string, SessionRecord> = {};
      const invitations: Record<string, InvitationRecord> = {};
      const resetTokens: Record<string, ResetTokenRecord> = {};

      const mockRepo: AuthRepository = {
        async findUserByIdentifier(identifier: string) {
          const trimmed = identifier.trim();
          if (isEmployeeLoginId(trimmed)) {
            const foundMem = Object.values(memberships).find(
              (m) => m.login_id?.toUpperCase() === trimmed.toUpperCase(),
            );
            if (!foundMem) return { user: null, preferredMembership: null };
            const user = users[foundMem.user_id] ?? null;
            return { user, preferredMembership: foundMem };
          }
          const user = Object.values(users).find(
            (u) => u.normalized_email === trimmed.toLowerCase(),
          ) ?? null;
          return { user, preferredMembership: null };
        },

        async getUserById(id: string) {
          return users[id] ?? null;
        },

        async getUserMemberships(userId: string) {
          return Object.values(memberships).filter((m) => m.user_id === userId);
        },

        async getMembership(instituteId: string, userId: string) {
          return (
            Object.values(memberships).find(
              (m) => m.institute_id === instituteId && m.user_id === userId,
            ) ?? null
          );
        },

        async getInstituteById(id: string) {
          if (id === '11111111-1111-4111-8111-111111111111') return { id, name: 'Allen Pune', institute_code: 'ACPUN001', status: 'ACTIVE', suspended_at: null };
          if (id === '22222222-2222-4222-8222-222222222222') return { id, name: 'Allen Mumbai', institute_code: 'ACMUM001', status: 'ACTIVE', suspended_at: null };
          if (id === 'inst-suspended') return { id: 'inst-suspended', name: 'Suspended Academy', institute_code: 'SCPUN003', status: 'SUSPENDED', suspended_at: new Date().toISOString() };
          return null;
        },

        async createSession(s) {
          const id = 'sess-' + Math.random().toString(36).slice(2);
          const record: SessionRecord = {
            id,
            user_id: s.userId,
            active_institute_id: s.activeInstituteId,
            session_token_hash: s.sessionTokenHash,
            created_at: new Date().toISOString(),
            last_activity_at: new Date().toISOString(),
            expires_at: s.expiresAt.toISOString(),
            absolute_expires_at: s.absoluteExpiresAt.toISOString(),
            revoked_at: null,
            user_agent: s.userAgent ?? null,
            ip_address: s.ipAddress ?? null,
            user: users[s.userId],
            institute: s.activeInstituteId === 'inst-1' ? { id: 'inst-1', name: 'Allen', institute_code: 'ACPUN001', status: 'ACTIVE' } : null,
          };
          sessions[s.sessionTokenHash] = record;
          return record;
        },

        async findSessionByHash(tokenHash: string) {
          const sess = sessions[tokenHash];
          if (!sess) return null;
          return {
            ...sess,
            user: users[sess.user_id],
          };
        },

        async updateSessionActivity(sessionId: string, newExpiresAt: Date) {
          const sess = Object.values(sessions).find((s) => s.id === sessionId);
          if (sess) sess.expires_at = newExpiresAt.toISOString();
        },

        async updateSessionActiveInstitute(sessionId: string, instituteId: string) {
          const sess = Object.values(sessions).find((s) => s.id === sessionId);
          if (sess) sess.active_institute_id = instituteId;
        },

        async revokeSession(sessionId: string) {
          const sess = Object.values(sessions).find((s) => s.id === sessionId);
          if (sess) sess.revoked_at = new Date().toISOString();
        },

        async revokeAllUserSessions(userId: string) {
          for (const sess of Object.values(sessions)) {
            if (sess.user_id === userId) sess.revoked_at = new Date().toISOString();
          }
        },

        async listUserSessions(userId: string) {
          return Object.values(sessions).filter((s) => s.user_id === userId && !s.revoked_at);
        },

        async findInvitationByTokenHash(tokenHash: string) {
          return invitations[tokenHash] ?? null;
        },

        async acceptInvitation(params) {
          const u = users[params.userId];
          if (u) {
            u.status = 'ACTIVE';
            if (params.passwordHash) u.password_hash = params.passwordHash;
          }
          if (params.membershipId && memberships[params.membershipId]) {
            memberships[params.membershipId]!.status = 'ACTIVE';
          }
          const inv = Object.values(invitations).find((i) => i.id === params.invitationId);
          if (inv) inv.used_at = new Date().toISOString();
        },

        async createPasswordResetToken(params) {
          resetTokens[params.tokenHash] = {
            id: 'rst-1',
            user_id: params.userId,
            token_hash: params.tokenHash,
            expires_at: params.expiresAt.toISOString(),
            used_at: null,
            revoked_at: null,
            created_at: new Date().toISOString(),
          };
        },

        async findPasswordResetToken(tokenHash: string) {
          return resetTokens[tokenHash] ?? null;
        },

        async completePasswordReset(tokenId, userId, passwordHash) {
          const u = users[userId];
          if (u) u.password_hash = passwordHash;
          for (const s of Object.values(sessions)) {
            if (s.user_id === userId) s.revoked_at = new Date().toISOString();
          }
          const r = Object.values(resetTokens).find((tok) => tok.id === tokenId);
          if (r) r.used_at = new Date().toISOString();
        },

        async updateUserPassword(userId, passwordHash) {
          const u = users[userId];
          if (u) u.password_hash = passwordHash;
        },

        async createAuditLog() {},
        async findDomainByHostname() { return null; },
        async getPermissionsForRole() {
          return ['staff.read', 'staff.create', 'staff.update', 'institute.read'];
        },
      };

      const authService = createAuthService(mockRepo);
      const authController = createAuthController(() => authService);
      const requireSession = createRequireSession(() => authService);

      const app = express();
      app.use(express.json());
      app.use(cookieParser());

      app.post('/v1/auth/login', authController.login);
      app.post('/v1/auth/invitations/accept', authController.acceptInvitation);
      app.post('/v1/auth/password/forgot', authController.forgotPassword);
      app.post('/v1/auth/password/reset', authController.resetPassword);

      app.post('/v1/auth/logout', requireSession, authController.logout);
      app.post('/v1/auth/logout-all', requireSession, authController.logoutAll);
      app.get('/v1/auth/me', requireSession, authController.me);
      app.get('/v1/auth/sessions', requireSession, authController.listSessions);
      app.delete('/v1/auth/sessions/:id', requireSession, authController.revokeSession);
      app.post('/v1/auth/password/change', requireSession, authController.changePassword);
      app.get('/v1/auth/institutes', requireSession, authController.listInstitutes);
      app.post('/v1/auth/switch-institute', requireSession, authController.switchInstitute);

      app.use(errorHandler);

      return { app, users, memberships, invitations, resetTokens, authService };
    }

    it('authenticates with Employee Login ID and sets secure cookie', async () => {
      const { app } = await buildMockAuthEnvironment();

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'ACPUN001E001',
          password: validTestPassword,
        });

      expect(res.status).toBe(200);
      expect(res.body.data.user.email).toBe('rahul@allen.edu');
      expect(res.body.data.institute.code).toBe('ACPUN001');
      expect(res.body.data.membership.loginId).toBe('ACPUN001E001');
      expect(res.body.data.requiresInstituteSelection).toBe(false);

      // Verify cookie is set with HttpOnly
      const cookieHeader = res.headers['set-cookie'] as string[] | undefined;
      expect(cookieHeader).toBeDefined();
      expect(cookieHeader?.[0]).toContain('sc_session=');
      expect(cookieHeader?.[0]).toContain('HttpOnly');
    });

    it('authenticates with Email for unambiguous single membership', async () => {
      const { app } = await buildMockAuthEnvironment();

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'rahul@allen.edu',
          password: validTestPassword,
        });

      expect(res.status).toBe(200);
      expect(res.body.data.requiresInstituteSelection).toBe(false);
      expect(res.body.data.institute.code).toBe('ACPUN001');
    });

    it('returns requiresInstituteSelection: true when user belongs to multiple institutes', async () => {
      const { app } = await buildMockAuthEnvironment();

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'multi@allen.edu',
          password: validTestPassword,
        });

      expect(res.status).toBe(200);
      expect(res.body.data.requiresInstituteSelection).toBe(true);
      expect(res.body.data.institutes).toHaveLength(2);
      expect(res.body.data.institutes[0].code).toBe('ACPUN001');
      expect(res.body.data.institutes[1].code).toBe('ACMUM001');
    });

    it('rejects invalid password with generic error (401)', async () => {
      const { app } = await buildMockAuthEnvironment();

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'ACPUN001E001',
          password: 'CompletelyWrongPassword123!',
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('rejects non-existent identifier with generic error avoiding user enumeration', async () => {
      const { app } = await buildMockAuthEnvironment();

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'nonexistent@allen.edu',
          password: validTestPassword,
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('rejects suspended user account with 403', async () => {
      const { app } = await buildMockAuthEnvironment();

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'suspended@allen.edu',
          password: validTestPassword,
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    });

    it('rejects unactivated / invited account with 401', async () => {
      const { app } = await buildMockAuthEnvironment();

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'invited@allen.edu',
          password: validTestPassword,
        });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('ACCOUNT_NOT_ACTIVATED');
    });

    it('supports cookie-based and Bearer-based authenticated requests to /v1/auth/me', async () => {
      const { app } = await buildMockAuthEnvironment();

      // 1. Log in to get cookie
      const loginRes = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'ACPUN001E001',
          password: validTestPassword,
        });

      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      const rawCookie = cookies[0]!;
      const sessionToken = (rawCookie.split('sc_session=')[1] ?? '').split(';')[0]!;

      // 2. Access with cookie
      const cookieRes = await request(app)
        .get('/v1/auth/me')
        .set('Cookie', [rawCookie]);

      expect(cookieRes.status).toBe(200);
      expect(cookieRes.body.data.user.email).toBe('rahul@allen.edu');
      expect(cookieRes.body.data.loginId).toBe('ACPUN001E001');

      // 3. Access with Bearer token
      const bearerRes = await request(app)
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(bearerRes.status).toBe(200);
      expect(bearerRes.body.data.user.email).toBe('rahul@allen.edu');
    });

    it('allows switching active institute context for multi-institute users', async () => {
      const { app } = await buildMockAuthEnvironment();

      // Log in with employee login ID for Mumbai
      const loginRes = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'ACMUM001E005',
          password: validTestPassword,
        });

      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      const rawCookie = cookies[0]!;

      // Switch to Pune institute
      const switchRes = await request(app)
        .post('/v1/auth/switch-institute')
        .set('Cookie', [rawCookie])
        .send({ instituteId: '11111111-1111-4111-8111-111111111111' });

      expect(switchRes.status).toBe(200);
      expect(switchRes.body.data.activeInstituteId).toBe('11111111-1111-4111-8111-111111111111');
    });

    it('blocks switching to an institute where user has no membership (403)', async () => {
      const { app } = await buildMockAuthEnvironment();

      const loginRes = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'ACPUN001E001',
          password: validTestPassword,
        });

      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      const rawCookie = cookies[0]!;

      const switchRes = await request(app)
        .post('/v1/auth/switch-institute')
        .set('Cookie', [rawCookie])
        .send({ instituteId: '99999999-9999-4999-8999-999999999999' });

      expect(switchRes.status).toBe(403);
      expect(switchRes.body.error.code).toBe('FORBIDDEN');
    });

    it('revokes session on logout', async () => {
      const { app } = await buildMockAuthEnvironment();

      const loginRes = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'ACPUN001E001',
          password: validTestPassword,
        });

      const cookies = loginRes.headers['set-cookie'] as unknown as string[];
      const rawCookie = cookies[0]!;

      const logoutRes = await request(app)
        .post('/v1/auth/logout')
        .set('Cookie', [rawCookie]);

      expect(logoutRes.status).toBe(200);

      // Follow-up request using same cookie fails with 401
      const meRes = await request(app)
        .get('/v1/auth/me')
        .set('Cookie', [rawCookie]);

      expect(meRes.status).toBe(401);
      expect(meRes.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('handles password forgot and reset workflow securely', async () => {
      const { app, authService, resetTokens } = await buildMockAuthEnvironment();

      // Request forgot password
      const forgotRes = await request(app)
        .post('/v1/auth/password/forgot')
        .send({ identifier: 'rahul@allen.edu' });

      expect(forgotRes.status).toBe(200);
      expect(forgotRes.body.data.message).toContain('If an account exists');

      // Populate a valid reset token in mock store
      const rawToken = 'test-reset-token-1234567890abcdef';
      const tokenHash = hashToken(rawToken);
      resetTokens[tokenHash] = {
        id: 'rst-1',
        user_id: 'user-1',
        token_hash: tokenHash,
        expires_at: new Date(Date.now() + 900000).toISOString(),
        used_at: null,
        revoked_at: null,
        created_at: new Date().toISOString(),
      };

      await authService.resetPassword({
        token: rawToken,
        newPassword: 'BrandNewSecurePassphrase#2026',
      });

      // Login with new password succeeds
      const newLogin = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'rahul@allen.edu',
          password: 'BrandNewSecurePassphrase#2026',
        });

      expect(newLogin.status).toBe(200);

      // Login with old password fails
      const oldLogin = await request(app)
        .post('/v1/auth/login')
        .send({
          identifier: 'rahul@allen.edu',
          password: validTestPassword,
        });

      expect(oldLogin.status).toBe(401);
    });
  });
});
