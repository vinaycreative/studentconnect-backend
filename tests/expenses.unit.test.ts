import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createExpensesRouter } from '../src/modules/finance/expenses/expenses.routes.js';
import type { ExpensesService } from '../src/modules/finance/expenses/expenses.service.js';

const instituteId = '11111111-1111-4111-8111-111111111111';
const expenseId = '22222222-2222-4222-8222-222222222222';
const auth: RequestHandler = (req, _res, next) => { req.instituteAuth = { accessToken: 'token', authId: 'auth', sessionId: 'session' }; next(); };
const context: RequestHandler = (req, _res, next) => { req.instituteContext = { instituteId, memberId: '33333333-3333-4333-8333-333333333333', branchAccessType: 'all', isOwner: true, instituteStatus: 'active' }; req.instituteRbac = { instituteId, memberId: req.instituteContext.memberId, isOwner: true, roles: [], permissions: ['finance.expenses.read', 'finance.expenses.manage'] }; next(); };
const pass: RequestHandler = (_req, _res, next) => next();

const appFor = (service: ExpensesService) => { const app = express(); app.use(express.json()); app.use('/v1/institutes/:instituteId/expenses', createExpensesRouter({ service, authMiddleware: auth, contextMiddleware: context, subscriptionMiddleware: pass, featureMiddleware: pass })); app.use(errorHandler); return app; };

describe('BE-08 expense API contracts', () => {
  it('records a validated expense and returns the created row', async () => {
    const service = { create: async (_t: string, _c: unknown, input: unknown) => ({ id: expenseId, ...input as object, expense_code: 'EXP-2026-000001' }), list: async () => ({ expenses: [], total: 0 }), get: async () => ({}), void: async () => ({}), report: async () => ({}) } as unknown as ExpensesService;
    const response = await request(appFor(service)).post(`/v1/institutes/${instituteId}/expenses`).send({ category: 'rent', title: 'April rent', amount: '1250.50', payment_method: 'bank_transfer', idempotency_key: 'expense-unit-1' });
    expect(response.status).toBe(201);
    expect(response.body.data.expense_code).toBe('EXP-2026-000001');
    expect(Number(response.body.data.amount)).toBe(1250.5);
  });

  it('rejects unsupported categories and excess monetary precision', async () => {
    const service = { create: async () => ({}), list: async () => ({ expenses: [], total: 0 }), get: async () => ({}), void: async () => ({}), report: async () => ({}) } as unknown as ExpensesService;
    const response = await request(appFor(service)).post(`/v1/institutes/${instituteId}/expenses`).send({ category: 'tax', title: 'Invalid', amount: 10.001, payment_method: 'cash', idempotency_key: 'expense-unit-2' });
    expect(response.status).toBe(400);
  });

  it('keeps report and pagination response envelopes stable', async () => {
    const service = { create: async () => ({}), list: async () => ({ expenses: [{ id: expenseId }], total: 1 }), get: async () => ({}), void: async () => ({}), report: async () => ({ total_expense_count: 1, total_amount: '10.00' }) } as unknown as ExpensesService;
    const app = appFor(service);
    const list = await request(app).get(`/v1/institutes/${instituteId}/expenses?limit=10`);
    expect(list.body.pagination).toEqual({ total: 1, limit: 10, offset: 0 });
    const report = await request(app).get(`/v1/institutes/${instituteId}/expenses/report`);
    expect(report.body.data.total_amount).toBe('10.00');
  });
});
