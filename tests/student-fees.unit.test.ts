import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createFeesRouter } from '../src/modules/students/fees/fees.routes.js';
import type { FeesService } from '../src/modules/students/fees/fees.service.js';

const instituteId = '11111111-1111-4111-8111-111111111111';
const agreementId = '22222222-2222-4222-8222-222222222222';
const enrollmentId = '33333333-3333-4333-8333-333333333333';
const auth: RequestHandler = (req, _res, next) => { req.instituteAuth = { accessToken: 'token', authId: 'a', sessionId: 's' }; next(); };
const context: RequestHandler = (req, _res, next) => { req.instituteContext = { instituteId, memberId: '44444444-4444-4444-8444-444444444444', branchAccessType: 'all', isOwner: true, instituteStatus: 'active' }; req.instituteRbac = { instituteId, memberId: req.instituteContext.memberId, isOwner: true, roles: [], permissions: ['student.fees.read'] }; next(); };
const pass: RequestHandler = (_req, _res, next) => next();

const appFor = (service: FeesService) => {
  const app = express();
  app.use(express.json());
  app.use('/v1/institutes/:instituteId/fee-agreements', createFeesRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, featureMiddleware: pass }));
  app.use(errorHandler);
  return app;
};

describe('Milestone 02 — BE-05 fee agreements and installments', () => {
  it('returns a paginated agreement list with the stable response envelope', async () => {
    const service = { list: async () => ({ agreements: [{ id: agreementId, agreed_amount: '0.00', installments: [] }], total: 1 }), get: async () => ({}), getByEnrollment: async () => ({}) } as unknown as FeesService;
    const response = await request(appFor(service)).get(`/v1/institutes/${instituteId}/fee-agreements?limit=10`);
    expect(response.status).toBe(200);
    expect(response.body.data.agreements[0].agreed_amount).toBe('0.00');
    expect(response.body.pagination).toEqual({ total: 1, limit: 10, offset: 0 });
  });

  it('keeps enrollment lookup distinct from agreement-id lookup', async () => {
    const service = { list: async () => ({ agreements: [], total: 0 }), get: async () => ({ id: agreementId }), getByEnrollment: async () => ({ id: agreementId, enrollment_id: enrollmentId }) } as unknown as FeesService;
    const response = await request(appFor(service)).get(`/v1/institutes/${instituteId}/fee-agreements/enrollment/${enrollmentId}`);
    expect(response.status).toBe(200);
    expect(response.body.data.agreement.enrollment_id).toBe(enrollmentId);
  });
});
