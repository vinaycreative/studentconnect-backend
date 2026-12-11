import express, { type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createAdmissionsRouter } from '../src/modules/students/admissions/admissions.routes.js';
import type { AdmissionsService } from '../src/modules/students/admissions/admissions.service.js';

const instituteId = randomUUID();
const courseId = randomUUID();
const branchId = randomUUID();
const auth: RequestHandler = (req, _res, next) => { req.instituteAuth = { accessToken: 'token', authId: 'a', sessionId: 's' }; next(); };
const context: RequestHandler = (req, _res, next) => { req.instituteContext = { instituteId, memberId: randomUUID(), branchAccessType: 'all', isOwner: true, instituteStatus: 'active' }; req.instituteRbac = { instituteId, memberId: req.instituteContext.memberId, isOwner: true, roles: [], permissions: ['student.enrollments.read', 'student.enrollments.manage'] }; next(); };
const pass: RequestHandler = (_req, _res, next) => next();

describe('Milestone 02 — BE-03 admissions and enrollment', () => {
  it('requires an idempotency key and a direct student profile or enquiry', async () => {
    const service = { admit: async () => ({}), list: async () => ({ enrollments: [], total: 0 }), get: async () => ({}) } as unknown as AdmissionsService;
    const router = createAdmissionsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, academicFeatureMiddleware: pass, feesFeatureMiddleware: pass });
    const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/admissions', router); app.use(errorHandler);
    const response = await request(app).post(`/v1/institutes/${instituteId}/admissions`).send({ course_id: courseId, branch_id: branchId });
    expect(response.status).toBe(400);
  });

  it('keeps admission and enrollment response envelopes stable', async () => {
    const service = { admit: async () => ({ enrollment: { id: 'enrollment' }, replayed: false }), list: async () => ({ enrollments: [], total: 0 }), get: async () => ({ id: 'enrollment' }) } as unknown as AdmissionsService;
    const router = createAdmissionsRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, academicFeatureMiddleware: pass, feesFeatureMiddleware: pass });
    const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/admissions', router); app.use(errorHandler);
    const response = await request(app).post(`/v1/institutes/${instituteId}/admissions`).send({ course_id: courseId, branch_id: branchId, idempotency_key: 'admission-001', student: { first_name: 'Asha' } });
    expect(response.status).toBe(201); expect(response.body.data.enrollment.id).toBe('enrollment');
  });
});
