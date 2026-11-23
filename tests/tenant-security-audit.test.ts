import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { createAuthService } from '../src/modules/auth/auth.service.js';
import { createRequireSession } from '../src/modules/auth/auth.middleware.js';
import { errorHandler } from '../src/shared/errors.js';
import type {
  AuditLogInput,
  AuthRepository,
  InstituteMembershipRecord,
  SessionRecord,
  UserRecord,
} from '../src/modules/auth/auth.repository.js';
import { hashPassword } from '../src/modules/auth/password-policy.js';

describe('Tenant Isolation, Hostname Resolution & Audit Security', () => {
  const instAId = '11111111-1111-4111-8111-111111111111';
  const instBId = '22222222-2222-4222-8222-222222222222';
  const instSuspendedId = '33333333-3333-4333-8333-333333333333';

  async function buildMockTenantSecurityEnvironment() {
    const passwordHash = await hashPassword('TenantIsolationPassword#2026!');
    const auditLogs: AuditLogInput[] = [];

    const institutes: Record<string, { id: string; name: string; institute_code: string; status: string; suspended_at: string | null }> = {
      [instAId]: { id: instAId, name: 'Allen Pune', institute_code: 'ACPUN001', status: 'ACTIVE', suspended_at: null },
      [instBId]: { id: instBId, name: 'Allen Mumbai', institute_code: 'ACMUM001', status: 'ACTIVE', suspended_at: null },
      [instSuspendedId]: { id: instSuspendedId, name: 'Suspended Institute', institute_code: 'SCPUN003', status: 'SUSPENDED', suspended_at: new Date().toISOString() },
    };

    const domains: Record<string, { institute_id: string; hostname: string; verification_status: string; enabled_at: string }> = {
      'allen-pune.studentconnect.com': {
        institute_id: instAId,
        hostname: 'allen-pune.studentconnect.com',
        verification_status: 'verified',
        enabled_at: new Date().toISOString(),
      },
    };

    const users: Record<string, UserRecord> = {
      'user-a': {
        id: 'user-a',
        full_name: 'Employee Institute A',
        email: 'employeeA@allen.edu',
        normalized_email: 'employeea@allen.edu',
        password_hash: passwordHash,
        status: 'ACTIVE',
        is_super_admin: false,
        email_verified_at: new Date().toISOString(),
        password_changed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      'user-b': {
        id: 'user-b',
        full_name: 'Employee Institute B',
        email: 'employeeB@allen.edu',
        normalized_email: 'employeeb@allen.edu',
        password_hash: passwordHash,
        status: 'ACTIVE',
        is_super_admin: false,
        email_verified_at: new Date().toISOString(),
        password_changed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    };

    const memberships: Record<string, InstituteMembershipRecord> = {
      'mem-a': {
        id: 'mem-a',
        institute_id: instAId,
        user_id: 'user-a',
        login_id: 'ACPUN001E002',
        role: 'TEACHER',
        status: 'ACTIVE',
        branch_id: null,
        employee_sequence: 2,
        invited_by: null,
        joined_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        institute: institutes[instAId],
      },
      'mem-b': {
        id: 'mem-b',
        institute_id: instBId,
        user_id: 'user-b',
        login_id: 'ACMUM001E002',
        role: 'TEACHER',
        status: 'ACTIVE',
        branch_id: null,
        employee_sequence: 2,
        invited_by: null,
        joined_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        institute: institutes[instBId],
      },
    };

    const sessions: Record<string, SessionRecord> = {};

    const mockRepo: AuthRepository = {
      async findUserByIdentifier(identifier: string) {
        const trimmed = identifier.trim().toLowerCase();
        const user = Object.values(users).find((u) => u.normalized_email === trimmed) ?? null;
        return { user, preferredMembership: null };
      },
      async getUserById(id: string) { return users[id] ?? null; },
      async getUserMemberships(userId: string) {
        return Object.values(memberships).filter((m) => m.user_id === userId);
      },
      async getMembership(instId: string, userId: string) {
        return Object.values(memberships).find((m) => m.institute_id === instId && m.user_id === userId) ?? null;
      },
      async getInstituteById(id: string) { return institutes[id] ?? null; },
      async createSession(s) {
        const id = 'sess-' + Math.random().toString(36).slice(2);
        const record = {
          id,
          user_id: s.userId,
          active_institute_id: s.activeInstituteId,
          session_token_hash: s.sessionTokenHash,
          expires_at: s.expiresAt.toISOString(),
          absolute_expires_at: s.absoluteExpiresAt.toISOString(),
          revoked_at: null,
          user: users[s.userId],
          institute: institutes[s.activeInstituteId ?? ''],
        };
        sessions[s.sessionTokenHash] = record as unknown as SessionRecord;
        return record as unknown as SessionRecord;
      },
      async findSessionByHash(hash: string) {
        const s = sessions[hash];
        if (!s) return null;
        return { ...s, user: users[s.user_id], institute: institutes[s.active_institute_id ?? ''] };
      },
      async updateSessionActivity() {},
      async updateSessionActiveInstitute(sessionId: string, instId: string) {
        const s = Object.values(sessions).find((x) => x.id === sessionId);
        if (s) s.active_institute_id = instId;
      },
      async revokeSession(sessionId: string) {
        const s = Object.values(sessions).find((x) => x.id === sessionId);
        if (s) s.revoked_at = new Date().toISOString();
      },
      async revokeAllUserSessions(userId: string) {
        for (const s of Object.values(sessions)) {
          if (s.user_id === userId) s.revoked_at = new Date().toISOString();
        }
      },
      async listUserSessions() { return []; },
      async findInvitationByTokenHash() { return null; },
      async acceptInvitation() {},
      async createPasswordResetToken() {},
      async findPasswordResetToken() { return null; },
      async completePasswordReset() {},
      async updateUserPassword() {},
      async createAuditLog(log: AuditLogInput) {
        auditLogs.push(log);
      },
      async findDomainByHostname(hostname: string) {
        return domains[hostname.toLowerCase()] ?? null;
      },
      async getPermissionsForRole() {
        return ['staff.read', 'students.read'];
      },
    };

    const authService = createAuthService(mockRepo);
    const requireSession = createRequireSession(() => authService);

    const app = express();
    app.use(express.json());
    app.use(cookieParser());

    // Sample tenant-isolated resource endpoint
    app.get('/v1/institute-data', requireSession, (req, res) => {
      res.status(200).json({
        data: {
          instituteId: req.auth?.instituteId,
          userId: req.auth?.userId,
        },
      });
    });

    app.use(errorHandler);

    return { app, authService, institutes, memberships, auditLogs };
  }

  describe('Cross-Tenant Data Isolation', () => {
    it('employee of Institute A only receives Institute A tenant context', async () => {
      const { app, authService } = await buildMockTenantSecurityEnvironment();

      const loginResult = await authService.login({
        identifier: 'employeeA@allen.edu',
        password: 'TenantIsolationPassword#2026!',
      });

      const res = await request(app)
        .get('/v1/institute-data')
        .set('Authorization', `Bearer ${loginResult.rawSessionToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.instituteId).toBe(instAId);
      expect(res.body.data.instituteId).not.toBe(instBId);
    });

    it('employee of Institute B cannot access Institute A tenant data by manipulating headers', async () => {
      const { app, authService } = await buildMockTenantSecurityEnvironment();

      const loginResult = await authService.login({
        identifier: 'employeeB@allen.edu',
        password: 'TenantIsolationPassword#2026!',
      });

      // Employee B tries to spoof x-institute-id header to Institute A
      const res = await request(app)
        .get('/v1/institute-data')
        .set('Authorization', `Bearer ${loginResult.rawSessionToken}`)
        .set('x-institute-id', instAId);

      expect(res.status).toBe(200);
      // Backend guarantees active session remains Institute B!
      expect(res.body.data.instituteId).toBe(instBId);
    });

    it('blocks access immediately when an institute is suspended', async () => {
      const { app, authService, institutes } = await buildMockTenantSecurityEnvironment();

      const loginResult = await authService.login({
        identifier: 'employeeA@allen.edu',
        password: 'TenantIsolationPassword#2026!',
      });

      // Institute A becomes suspended
      institutes[instAId]!.status = 'SUSPENDED';

      const res = await request(app)
        .get('/v1/institute-data')
        .set('Authorization', `Bearer ${loginResult.rawSessionToken}`);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('blocks access immediately when employee membership is suspended', async () => {
      const { app, authService, memberships } = await buildMockTenantSecurityEnvironment();

      const loginResult = await authService.login({
        identifier: 'employeeA@allen.edu',
        password: 'TenantIsolationPassword#2026!',
      });

      // Employee A membership becomes suspended
      memberships['mem-a']!.status = 'SUSPENDED';

      const res = await request(app)
        .get('/v1/institute-data')
        .set('Authorization', `Bearer ${loginResult.rawSessionToken}`);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('Hostname Tenant Resolution', () => {
    it('restricts login on custom domain to members of that institute', async () => {
      const { authService } = await buildMockTenantSecurityEnvironment();

      // Employee A logging in on allen-pune.studentconnect.com succeeds
      const resultA = await authService.login(
        { identifier: 'employeeA@allen.edu', password: 'TenantIsolationPassword#2026!' },
        { hostname: 'allen-pune.studentconnect.com' },
      );
      expect(resultA.institute?.id).toBe(instAId);

      // Employee B logging in on allen-pune.studentconnect.com is rejected with 403
      await expect(
        authService.login(
          { identifier: 'employeeB@allen.edu', password: 'TenantIsolationPassword#2026!' },
          { hostname: 'allen-pune.studentconnect.com' },
        ),
      ).rejects.toThrow('Access denied to this institute domain');
    });
  });

  describe('Audit Logging Verification', () => {
    it('verifies audit logs record actions without leaking passwords or session secrets', async () => {
      const { authService, auditLogs } = await buildMockTenantSecurityEnvironment();

      await authService.login({
        identifier: 'employeeA@allen.edu',
        password: 'TenantIsolationPassword#2026!',
      });

      expect(auditLogs.length).toBeGreaterThan(0);
      const loginLog = auditLogs.find((l) => l.action === 'LOGIN_SUCCESS');

      expect(loginLog).toBeDefined();
      expect(loginLog?.result).toBe('SUCCESS');

      // Crucial security invariant: raw credentials and raw tokens must NEVER appear in audit logs
      const logString = JSON.stringify(auditLogs);
      expect(logString).not.toContain('TenantIsolationPassword#2026!');
      expect(logString).not.toContain('rawSessionToken');
    });
  });
});
