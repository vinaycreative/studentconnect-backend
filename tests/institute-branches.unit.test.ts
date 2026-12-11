import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createInstitutesRouter,
  createBranchesService,
} from '../src/modules/institutes/index.js';
import {
  branchDefaultReplacementSchema,
  createBranchSchema,
  listBranchesQuerySchema,
  updateBranchSchema,
} from '../src/modules/institutes/branches/branches.schema.js';
import type { InstituteContext } from '../src/shared/express.d.js';

const INSTITUTE_ID = randomUUID();
it('parses explicit include_archived=false without treating the string as truthy', () => {
  expect(listBranchesQuerySchema.parse({ include_archived: 'false' }).include_archived).toBe(false);
  expect(listBranchesQuerySchema.parse({ include_archived: 'true' }).include_archived).toBe(true);
  expect(listBranchesQuerySchema.safeParse({ include_archived: 'invalid' }).success).toBe(false);
});
const BRANCH_ID = randomUUID();
const MEMBER_ID = randomUUID();
const AUTH_ID = randomUUID();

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

describe('Task 09 — institute & branch management unit tests', () => {
  describe('branch schemas', () => {
    it('validates branch creation and rejects system-managed fields', () => {
      const parsed = createBranchSchema.parse({
        name: '  Kothrud Center  ',
        email: '  KOTHRUD@Apex.COM ',
        phone: ' +91 (987) 654-3210 ',
        address: ' 123 Paud Road ',
        city: ' Pune ',
        state: ' Maharashtra ',
        postal_code: ' 411038 ',
      });

      expect(parsed).toEqual({
        name: 'Kothrud Center',
        email: 'kothrud@apex.com',
        phone: '+919876543210',
        address: '123 Paud Road',
        city: 'Pune',
        state: 'Maharashtra',
        postal_code: '411038',
      });

      expect(() => createBranchSchema.parse({ name: '   ' })).toThrow();
      expect(() => createBranchSchema.parse({ name: 'B1', code: 'B1' })).toThrow();
      expect(() => createBranchSchema.parse({ name: 'B1', is_default: true })).toThrow();
      expect(() => createBranchSchema.parse({ name: 'B1', status: 'inactive' })).toThrow();
      expect(() => createBranchSchema.parse({ name: 'B1', institute_id: INSTITUTE_ID })).toThrow();
      expect(() => createBranchSchema.parse({ name: 'B1', id: BRANCH_ID })).toThrow();
    });

    it('validates branch updates, nullable clears, and rejects system-managed fields', () => {
      const cleared = updateBranchSchema.parse({
        name: 'Updated Name',
        email: null,
        phone: null,
      });
      expect(cleared).toEqual({
        name: 'Updated Name',
        email: null,
        phone: null,
      });

      expect(() => updateBranchSchema.parse({})).toThrow();
      expect(() => updateBranchSchema.parse({ code: 'NEW' })).toThrow();
      expect(() => updateBranchSchema.parse({ is_default: true })).toThrow();
      expect(() => updateBranchSchema.parse({ status: 'archived' })).toThrow();
      expect(() => updateBranchSchema.parse({ created_at: new Date().toISOString() })).toThrow();
    });

    it('validates list query and replacement payload schemas', () => {
      expect(listBranchesQuerySchema.parse({})).toEqual({
        include_archived: false,
        limit: 50,
        offset: 0,
      });

      expect(
        branchDefaultReplacementSchema.parse({ replacement_branch_id: BRANCH_ID }),
      ).toEqual({ replacement_branch_id: BRANCH_ID });

      expect(() =>
        branchDefaultReplacementSchema.parse({ replacement_branch_id: 'bad-id' }),
      ).toThrow();
      expect(() =>
        branchDefaultReplacementSchema.parse({ extra: true }),
      ).toThrow();
    });
  });

  describe('route authentication & service guards', () => {
    it('requires authentication on institute update and all branch endpoints', async () => {
      const app = createApp();

      for (const reqPromise of [
        request(app).patch(`/v1/institutes/${INSTITUTE_ID}`).send({ name: 'Updated' }),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/branches`),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/branches/${BRANCH_ID}`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/branches`).send({ name: 'Branch 2' }),
        request(app)
          .patch(`/v1/institutes/${INSTITUTE_ID}/branches/${BRANCH_ID}`)
          .send({ name: 'Branch 2' }),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/branches/${BRANCH_ID}/deactivate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/branches/${BRANCH_ID}/activate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/branches/${BRANCH_ID}/archive`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/branches/${BRANCH_ID}/set-default`),
      ]) {
        const res = await reqPromise;
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHENTICATED');
      }
    });

    it('enforces all-branch scope on createBranch and setDefaultBranch and active institute status', async () => {
      const svc = createBranchesService();
      const selectedCtx: InstituteContext = {
        instituteId: INSTITUTE_ID,
        memberId: MEMBER_ID,
        branchAccessType: 'selected',
        isOwner: false,
        instituteStatus: 'active',
      };

      await expect(
        svc.createBranch('tok', selectedCtx, { name: 'New Branch' }),
      ).rejects.toMatchObject({
        status: 403,
        code: 'BRANCH_ACCESS_DENIED',
      });

      await expect(svc.setDefaultBranch('tok', selectedCtx, BRANCH_ID)).rejects.toMatchObject({
        status: 403,
        code: 'BRANCH_ACCESS_DENIED',
      });

      const pendingCtx: InstituteContext = {
        instituteId: INSTITUTE_ID,
        memberId: MEMBER_ID,
        branchAccessType: 'all',
        isOwner: true,
        instituteStatus: 'pending',
      };

      await expect(
        svc.createBranch('tok', pendingCtx, { name: 'New Branch' }),
      ).rejects.toMatchObject({
        status: 409,
        code: 'INSTITUTE_NOT_ACTIVE',
      });
    });

    it('rejects invalid request bodies before invoking service mutations', async () => {
      const app = createApp({
        institutesRouter: createInstitutesRouter({
          authMiddleware: stubAuth,
          contextMiddleware: stubContext(),
          subscriptionMiddleware: (_req, _res, next) => next(),
          updatePermissionMiddleware: (_req, _res, next) => next(),
          rateLimitEnabled: false,
        }),
      });

      const invalidInstUpdate = await request(app)
        .patch(`/v1/institutes/${INSTITUTE_ID}`)
        .send({ code: 'INST-TAMPER' });
      expect(invalidInstUpdate.status).toBe(400);
      expect(invalidInstUpdate.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
