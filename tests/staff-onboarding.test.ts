import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { createStaffService } from '../src/modules/staff/staff.service.js';
import { createStaffController } from '../src/modules/staff/staff.controller.js';
import { errorHandler } from '../src/shared/errors.js';
import type { StaffRecord, StaffRepository } from '../src/modules/staff/staff.repository.js';
import { createRequireSession, requirePermission } from '../src/modules/auth/auth.middleware.js';
import type { AuthService } from '../src/modules/auth/auth.service.js';
import { formatEmployeeLoginId } from '../src/modules/identity/identity-generators.js';
import type { AuditLogInput, AuthRepository } from '../src/modules/auth/auth.repository.js';

describe('Staff Onboarding & Role Management', () => {
  function buildMockStaffEnvironment() {
    const instituteId = '11111111-1111-4111-8111-111111111111';
    const instituteCode = 'ACPUN001';

    let lastSequence = 1; // E001 is admin

    const users: Record<string, { id: string; full_name: string; email: string; normalized_email: string; status: string }> = {
      'user-admin': {
        id: 'user-admin',
        full_name: 'Admin Sharma',
        email: 'admin@allen.edu',
        normalized_email: 'admin@allen.edu',
        status: 'ACTIVE',
      },
      'user-existing': {
        id: 'user-existing',
        full_name: 'Existing Global Teacher',
        email: 'globalteacher@example.com',
        normalized_email: 'globalteacher@example.com',
        status: 'ACTIVE',
      },
    };

    const memberships: Record<string, StaffRecord> = {
      'mem-admin': {
        id: 'mem-admin',
        institute_id: instituteId,
        user_id: 'user-admin',
        branch_id: null,
        login_id: 'ACPUN001E001',
        employee_sequence: 1,
        role: 'INSTITUTE_ADMIN',
        status: 'ACTIVE',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    };

    const invitations: Record<string, Record<string, unknown>> = {};
    const auditLogs: AuditLogInput[] = [];

    const staffRepo: StaffRepository = {
      async allocateEmployeeLoginId(instId) {
        if (instId !== instituteId) throw new Error('Institute mismatch');
        lastSequence += 1;
        const loginId = formatEmployeeLoginId(instituteCode, lastSequence);
        return { sequence: lastSequence, loginId };
      },
      async findUserByNormalizedEmail(email) {
        return Object.values(users).find((u) => u.normalized_email === email.trim().toLowerCase()) ?? null;
      },
      async createUser(fullName, email) {
        const id = 'user-' + Math.random().toString(36).slice(2);
        const user = {
          id,
          full_name: fullName,
          email,
          normalized_email: email.trim().toLowerCase(),
          status: 'INVITED',
        };
        users[id] = user;
        return user;
      },
      async findMembership(instId, userId) {
        return Object.values(memberships).find((m) => m.institute_id === instId && m.user_id === userId) ?? null;
      },
      async createMembership(params) {
        const id = 'mem-' + Math.random().toString(36).slice(2);
        const mem: StaffRecord = {
          id,
          institute_id: params.instituteId,
          user_id: params.userId,
          branch_id: params.branchId ?? null,
          login_id: params.loginId,
          employee_sequence: params.employeeSequence,
          role: params.role,
          status: 'INVITED',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          user: users[params.userId],
        };
        memberships[id] = mem;
        return mem;
      },
      async createInvitation(params) {
        const id = 'inv-' + Math.random().toString(36).slice(2);
        const inv = {
          id,
          user_id: params.userId,
          membership_id: params.membershipId,
          token_hash: params.tokenHash,
          email: params.email,
          expires_at: params.expiresAt.toISOString(),
          used_at: null,
          revoked_at: null,
        };
        invitations[id] = inv;
        return inv;
      },
      async listStaff(instId) {
        return Object.values(memberships).filter((m) => m.institute_id === instId);
      },
      async getStaffMember(instId, memId) {
        const mem = memberships[memId];
        if (!mem || mem.institute_id !== instId) return null;
        return { ...mem, user: users[mem.user_id] };
      },
      async updateStaffMember(instId, memId, input) {
        const mem = memberships[memId];
        if (!mem || mem.institute_id !== instId) throw new Error('Not found');
        if (input.role) mem.role = input.role;
        if (input.branchId !== undefined) mem.branch_id = input.branchId;
        mem.updated_at = new Date().toISOString();
        if (input.fullName && users[mem.user_id]) {
          users[mem.user_id]!.full_name = input.fullName;
        }
        return { ...mem, user: users[mem.user_id] };
      },
      async suspendStaffMember(instId, memId) {
        const mem = memberships[memId];
        if (mem && mem.institute_id === instId) mem.status = 'SUSPENDED';
      },
      async reactivateStaffMember(instId, memId) {
        const mem = memberships[memId];
        if (mem && mem.institute_id === instId) mem.status = 'ACTIVE';
      },
      async resendInvitation(params) {
        const mem = memberships[params.membershipId];
        if (!mem) throw new Error('Not found');
        return {
          invitation: { id: 'inv-resend' },
          email: users[mem.user_id]!.email,
          loginId: mem.login_id,
        };
      },
    };

    const mockAuthRepo: Partial<AuthRepository> = {
      async createAuditLog(log: AuditLogInput) {
        auditLogs.push(log);
      },
    };

    const staffService = createStaffService(staffRepo, mockAuthRepo as AuthRepository);
    const staffController = createStaffController(() => staffService);

    const mockAuthService = {
      validateSession: async (token: string) => {
        if (token === 'admin-token') {
          return {
            session: { id: 'sess-admin', active_institute_id: instituteId },
            user: { id: 'user-admin', email: 'admin@allen.edu', is_super_admin: false, status: 'ACTIVE' },
            membership: { id: 'mem-admin', role: 'INSTITUTE_ADMIN', branch_id: null, login_id: 'ACPUN001E001' },
            permissions: ['staff.read', 'staff.create', 'staff.update', 'staff.disable'],
          };
        }
        if (token === 'teacher-token') {
          return {
            session: { id: 'sess-teacher', active_institute_id: instituteId },
            user: { id: 'user-teacher', email: 'teacher@allen.edu', is_super_admin: false, status: 'ACTIVE' },
            membership: { id: 'mem-teacher', role: 'TEACHER', branch_id: null, login_id: 'ACPUN001E002' },
            permissions: ['staff.read'],
          };
        }
        return null;
      },
    } as unknown as AuthService;

    const requireSession = createRequireSession(() => mockAuthService);

    const app = express();
    app.use(express.json());
    app.use(cookieParser());

    app.post('/v1/staff/invitations', requireSession, requirePermission('staff.create'), staffController.inviteStaff);
    app.get('/v1/staff', requireSession, requirePermission('staff.read'), staffController.listStaff);
    app.get('/v1/staff/:id', requireSession, requirePermission('staff.read'), staffController.getStaffMember);
    app.patch('/v1/staff/:id', requireSession, requirePermission('staff.update'), staffController.updateStaff);
    app.post('/v1/staff/:id/suspend', requireSession, requirePermission('staff.disable'), staffController.suspendStaff);
    app.post('/v1/staff/:id/reactivate', requireSession, requirePermission('staff.disable'), staffController.reactivateStaff);
    app.post('/v1/staff/:id/resend-invitation', requireSession, requirePermission('staff.create'), staffController.resendInvitation);

    app.use(errorHandler);

    return { app, staffService, memberships, users, auditLogs, instituteId };
  }

  describe('Staff Onboarding Flow & Sequential IDs', () => {
    it('allows institute admin to invite staff, generating sequential ID ACPUN001E002', async () => {
      const { app, auditLogs } = buildMockStaffEnvironment();

      const res = await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          fullName: 'Pooja Deshmukh',
          email: 'pooja@allen.edu',
          role: 'TEACHER',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.member.loginId).toBe('ACPUN001E002');
      expect(res.body.data.member.sequence).toBe(2);
      expect(res.body.data.member.role).toBe('TEACHER');
      expect(res.body.data.member.status).toBe('INVITED');
      expect(res.body.data.invitationToken).toBeDefined();

      // Check audit log
      const log = auditLogs.find((l) => l.action === 'STAFF_INVITED');
      expect(log).toBeDefined();
      expect(log?.metadata?.['loginId']).toBe('ACPUN001E002');
    });

    it('subsequent invitation receives next sequence ACPUN001E003', async () => {
      const { app } = buildMockStaffEnvironment();

      await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          fullName: 'First Teacher',
          email: 'first@allen.edu',
          role: 'TEACHER',
        });

      const res2 = await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          fullName: 'Receptionist Staff',
          email: 'reception@allen.edu',
          role: 'RECEPTIONIST',
        });

      expect(res2.status).toBe(201);
      expect(res2.body.data.member.loginId).toBe('ACPUN001E003');
      expect(res2.body.data.member.sequence).toBe(3);
    });

    it('denies teachers without staff.create permission from inviting staff (403)', async () => {
      const { app } = buildMockStaffEnvironment();

      const res = await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer teacher-token')
        .send({
          fullName: 'Unauthorized Staff',
          email: 'unauth@allen.edu',
          role: 'STAFF',
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });

    it('inviting existing StudentConnect user links account without overwriting details', async () => {
      const { app, users } = buildMockStaffEnvironment();

      const existingOriginalName = users['user-existing']?.full_name;

      const res = await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          fullName: 'Existing Global Teacher',
          email: 'globalteacher@example.com',
          role: 'ACCOUNTANT',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.member.loginId).toBe('ACPUN001E002');
      // Existing user identity preserved
      expect(users['user-existing']?.full_name).toBe(existingOriginalName);
    });

    it('updating staff role does NOT regenerate employee login ID', async () => {
      const { app } = buildMockStaffEnvironment();

      const inviteRes = await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          fullName: 'Staff To Promote',
          email: 'promote@allen.edu',
          role: 'TEACHER',
        });

      const memberId = inviteRes.body.data.member.id;
      const originalLoginId = inviteRes.body.data.member.loginId;

      const updateRes = await request(app)
        .patch(`/v1/staff/${memberId}`)
        .set('Authorization', 'Bearer admin-token')
        .send({ role: 'BRANCH_MANAGER' });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.role).toBe('BRANCH_MANAGER');
      expect(updateRes.body.data.login_id).toBe(originalLoginId);
    });

    it('suspends and reactivates staff membership', async () => {
      const { app } = buildMockStaffEnvironment();

      const inviteRes = await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          fullName: 'Staff To Suspend',
          email: 'suspendme@allen.edu',
          role: 'STAFF',
        });

      const memberId = inviteRes.body.data.member.id;

      // Suspend
      const suspendRes = await request(app)
        .post(`/v1/staff/${memberId}/suspend`)
        .set('Authorization', 'Bearer admin-token');

      expect(suspendRes.status).toBe(200);

      const checkSuspended = await request(app)
        .get(`/v1/staff/${memberId}`)
        .set('Authorization', 'Bearer admin-token');

      expect(checkSuspended.body.data.status).toBe('SUSPENDED');

      // Reactivate
      const reactivateRes = await request(app)
        .post(`/v1/staff/${memberId}/reactivate`)
        .set('Authorization', 'Bearer admin-token');

      expect(reactivateRes.status).toBe(200);

      const checkActive = await request(app)
        .get(`/v1/staff/${memberId}`)
        .set('Authorization', 'Bearer admin-token');

      expect(checkActive.body.data.status).toBe('ACTIVE');
    });

    it('resends staff invitation with a new token', async () => {
      const { app } = buildMockStaffEnvironment();

      const inviteRes = await request(app)
        .post('/v1/staff/invitations')
        .set('Authorization', 'Bearer admin-token')
        .send({
          fullName: 'Staff Pending Invite',
          email: 'pending@allen.edu',
          role: 'STAFF',
        });

      const memberId = inviteRes.body.data.member.id;

      const resendRes = await request(app)
        .post(`/v1/staff/${memberId}/resend-invitation`)
        .set('Authorization', 'Bearer admin-token');

      expect(resendRes.status).toBe(200);
      expect(resendRes.body.data.invitationToken).toBeDefined();
    });
  });
});
