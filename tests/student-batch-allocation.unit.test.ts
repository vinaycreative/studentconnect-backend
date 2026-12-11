import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createAdmissionsRouter } from '../src/modules/students/admissions/admissions.routes.js';
import { createBatchAllocationsRouter } from '../src/modules/students/batch-allocations/batch-allocations.routes.js';
import type { AdmissionsService } from '../src/modules/students/admissions/admissions.service.js';

const instituteId = '11111111-1111-4111-8111-111111111111';
const enrollmentId = '22222222-2222-4222-8222-222222222222';
const batchId = '33333333-3333-4333-8333-333333333333';
const auth: RequestHandler = (req, _res, next) => { req.instituteAuth = { accessToken: 'token', authId: 'a', sessionId: 's' }; next(); };
const context: RequestHandler = (req, _res, next) => { req.instituteContext = { instituteId, memberId: '44444444-4444-4444-8444-444444444444', branchAccessType: 'all', isOwner: true, instituteStatus: 'active' }; req.instituteRbac = { instituteId, memberId: req.instituteContext.memberId, isOwner: true, roles: [], permissions: ['student.batch_assignments.read', 'student.batch_assignments.manage', 'student.enrollment_lifecycle.manage'] }; next(); };
const pass: RequestHandler = (_req, _res, next) => next();

describe('Milestone 02 — BE-04 student batch allocation', () => {
  it('accepts assignment, transfer, and lifecycle routes with stable envelopes', async () => {
    const service = {
      admit: async () => ({}), list: async () => ({ enrollments: [], total: 0 }), get: async () => ({}),
      assignBatch: async (_token: string, _context: unknown, id: string) => ({ assignment: { enrollment_id: id, batch_id: batchId } }),
      updateStatus: async () => ({ id: enrollmentId, status: 'on_hold' }),
    } as unknown as AdmissionsService;
    const router = createAdmissionsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, academicFeatureMiddleware: pass, feesFeatureMiddleware: pass });
    const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/enrollments', router); app.use(errorHandler);
    const assigned = await request(app).post(`/v1/institutes/${instituteId}/enrollments/${enrollmentId}/batch-transfers`).send({ batch_id: batchId, change_reason: 'Schedule change' });
    expect(assigned.status).toBe(201); expect(assigned.body.data.assignment.batch_id).toBe(batchId);
    const status = await request(app).patch(`/v1/institutes/${instituteId}/enrollments/${enrollmentId}/status`).send({ status: 'on_hold' });
    expect(status.status).toBe(200); expect(status.body.data.enrollment.status).toBe('on_hold');
  });

  it('lists batch participation through the batch-scoped contract', async () => {
    const router = createBatchAllocationsRouter({ authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, service: { list: async () => ({ students: [], total: 0 }) } });
    const app = express(); app.use('/v1/institutes/:instituteId/batches', router); app.use(errorHandler);
    const response = await request(app).get(`/v1/institutes/${instituteId}/batches/${batchId}/students`).expect(200);
    expect(response.body.data.students).toEqual([]);
    expect(response.body.pagination).toMatchObject({ total: 0, limit: 50, offset: 0 });
  });

  it('rejects malformed assignment input before reaching the service', async () => {
    const service = { admit: async () => ({}), list: async () => ({ enrollments: [], total: 0 }), get: async () => ({}), assignBatch: async () => { throw new Error('must not call'); }, updateStatus: async () => ({}) } as unknown as AdmissionsService;
    const router = createAdmissionsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, academicFeatureMiddleware: pass, feesFeatureMiddleware: pass });
    const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/enrollments', router); app.use(errorHandler);
    await request(app).post(`/v1/institutes/${instituteId}/enrollments/${enrollmentId}/batch-assignments`).send({ batch_id: 'not-a-uuid' }).expect(400);
  });
});
