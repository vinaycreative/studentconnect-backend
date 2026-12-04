import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createInstitutesRouter,
  createMembersService,
} from '../src/modules/institutes/index.js';
import {
  acceptInvitationSchema,
  createMemberSchema,
  inspectInvitationSchema,
  inviteMemberSchema,
  listInvitationsQuerySchema,
  listMembersQuerySchema,
  updateMemberSchema,
} from '../src/modules/institutes/members/members.schema.js';
import type { InstituteContext } from '../src/shared/express.d.js';

const INSTITUTE_ID = randomUUID();
it('parses explicit include_archived=false without treating the string as truthy', () => {
  expect(listMembersQuerySchema.parse({ include_archived: 'false' }).include_archived).toBe(false);
  expect(listMembersQuerySchema.parse({ include_archived: 'true' }).include_archived).toBe(true);
  expect(listMembersQuerySchema.safeParse({ include_archived: 'invalid' }).success).toBe(false);
});
const MEMBER_ID = randomUUID();
const INVITATION_ID = randomUUID();
const AUTH_ID = randomUUID();
const ROLE_ID = randomUUID();
const BRANCH_ID = randomUUID();

const stubAuth: RequestHandler = (req, _res, next) => {
  req.instituteAuth = {
    authId: AUTH_ID,
    sessionId: randomUUID(),
    accessToken: 'unit-token',
  };
  next();
};

const stubContext = (overrides: Partial<InstituteContext> = {}): RequestHandler => (req, _res, next) => {
  req.instituteContext = {
    instituteId: INSTITUTE_ID,
    memberId: MEMBER_ID,
    branchAccessType: 'all',
    isOwner: true,
    instituteStatus: 'active',
    ...overrides,
  };
  next();
};

describe('Task 10 — institute member management & invitations unit tests', () => {
  describe('member & invitation schemas', () => {
    it('validates minimal and full member creation inputs and rejects protected fields', () => {
      expect(createMemberSchema.parse({ first_name: '  Aarav  ' })).toEqual({
        first_name: 'Aarav',
      });

      const full = createMemberSchema.parse({
        first_name: '  Meera ',
        last_name: ' Kulkarni ',
        email: '  MEERA@Example.COM ',
        phone: ' +91 (987) 654-3210 ',
        avatar_url: 'https://cdn.example.com/avatar.png',
        date_of_birth: '1995-04-12',
        gender: ' female ',
        address: ' 12 MG Road, Pune ',
        notification_preferences: {
          email_enabled: true,
          sms_enabled: false,
          quiet_hours_start: '22:00',
          quiet_hours_end: '07:00',
        },
        branch_access_type: 'selected',
        branch_ids: [BRANCH_ID],
        role_ids: [ROLE_ID],
      });

      expect(full).toEqual({
        first_name: 'Meera',
        last_name: 'Kulkarni',
        email: 'meera@example.com',
        phone: '+919876543210',
        avatar_url: 'https://cdn.example.com/avatar.png',
        date_of_birth: '1995-04-12',
        gender: 'female',
        address: '12 MG Road, Pune',
        notification_preferences: {
          email_enabled: true,
          sms_enabled: false,
          quiet_hours_start: '22:00',
          quiet_hours_end: '07:00',
        },
        branch_access_type: 'selected',
        branch_ids: [BRANCH_ID],
        role_ids: [ROLE_ID],
      });

      expect(() => createMemberSchema.parse({})).toThrow();
      expect(() => createMemberSchema.parse({ first_name: '   ' })).toThrow();
      expect(() => createMemberSchema.parse({ first_name: 'A', auth_id: AUTH_ID })).toThrow();
      expect(() => createMemberSchema.parse({ first_name: 'A', status: 'inactive' })).toThrow();
      expect(() =>
        createMemberSchema.parse({ first_name: 'A', date_of_birth: '2099-01-01' }),
      ).toThrow();
      expect(() =>
        createMemberSchema.parse({
          first_name: 'A',
          notification_preferences: { unknown_key: true },
        }),
      ).toThrow();
      expect(() =>
        createMemberSchema.parse({ first_name: 'A', avatar_url: 'ftp://bad.example.com/a.png' }),
      ).toThrow();
    });

    it('validates member updates, list queries, and invitation schemas', () => {
      expect(
        updateMemberSchema.parse({
          email: null,
          phone: null,
          last_name: 'Updated',
        }),
      ).toEqual({
        email: null,
        phone: null,
        last_name: 'Updated',
      });

      expect(() => updateMemberSchema.parse({})).toThrow();
      expect(() => updateMemberSchema.parse({ auth_id: AUTH_ID })).toThrow();
      expect(() => updateMemberSchema.parse({ status: 'archived' })).toThrow();

      expect(listMembersQuerySchema.parse({ has_auth: 'false', search: '  ananya  ' })).toEqual({
        include_archived: false,
        has_auth: false,
        search: 'ananya',
        limit: 50,
        offset: 0,
      });

      expect(listInvitationsQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
      expect(inviteMemberSchema.parse({ email: '  USER@Example.com ' })).toEqual({
        email: 'user@example.com',
      });
      expect(() => inspectInvitationSchema.parse({ token: '  ' })).toThrow();
      expect(() =>
        acceptInvitationSchema.parse({ token: 'sc_inv_123', password: 'weak' }),
      ).toThrow();
    });
  });

  describe('route authentication & service guards', () => {
    it('requires authentication on all institute-scoped member and invitation endpoints', async () => {
      const app = createApp();

      for (const reqPromise of [
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/members`),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/members/${MEMBER_ID}`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/members`).send({ first_name: 'Test' }),
        request(app)
          .patch(`/v1/institutes/${INSTITUTE_ID}/members/${MEMBER_ID}`)
          .send({ first_name: 'Test' }),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/members/${MEMBER_ID}/deactivate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/members/${MEMBER_ID}/reactivate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/members/${MEMBER_ID}/archive`),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/invitations`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/members/${MEMBER_ID}/invite`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/invitations/${INVITATION_ID}/resend`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/invitations/${INVITATION_ID}/revoke`),
      ]) {
        const res = await reqPromise;
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHENTICATED');
      }
    });

    it('rejects password on authenticated existing-account acceptance and requires password for new accounts', async () => {
      const authedApp = createApp({
        institutesRouter: createInstitutesRouter({
          authMiddleware: stubAuth,
          contextMiddleware: stubContext(),
          subscriptionMiddleware: (_req, _res, next) => next(),
          rateLimitEnabled: false,
        }),
      });

      const withPwd = await request(authedApp)
        .post('/v1/institutes/invitations/accept')
        .set('Authorization', 'Bearer dummy')
        .send({ token: 'sc_inv_token', password: 'Password123!' });
      expect(withPwd.status).toBe(400);
      expect(withPwd.body.error.code).toBe('VALIDATION_ERROR');

      const publicApp = createApp({
        institutesRouter: createInstitutesRouter({
          rateLimitEnabled: false,
        }),
      });

      const missingPwd = await request(publicApp)
        .post('/v1/institutes/invitations/accept')
        .send({ token: 'sc_inv_token' });
      expect(missingPwd.status).toBe(400);
      expect(missingPwd.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('enforces active institute status for member and invitation mutations', async () => {
      const svc = createMembersService();
      const pendingCtx: InstituteContext = {
        instituteId: INSTITUTE_ID,
        memberId: MEMBER_ID,
        branchAccessType: 'all',
        isOwner: true,
        instituteStatus: 'pending',
      };

      await expect(
        svc.createMember('tok', pendingCtx, { first_name: 'Aarav' }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        svc.inviteMember('tok', pendingCtx, MEMBER_ID, {}),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });
    });
  });
});
