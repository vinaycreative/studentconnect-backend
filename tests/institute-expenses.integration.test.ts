import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const live = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const describeLive = live ? describe : describe.skip;

describeLive('Milestone 02 — BE-08 institute expenses (local Supabase)', () => {
  it('records, isolates, voids and reports institute and branch expenses', async () => {
    const notices: ActivationNotice[] = [];
    const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false }) });
    const suffix = randomUUID().slice(0, 8);
    const email = `expenses.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Expense', last_name: 'Owner', email, phone: `+91${randomInt(10_000_000, 99_999_999)}`, institute_name: `Expenses ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email);
    const activation = await request(app).post('/v1/institutes/activate').send({ token: notices[0]!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('Authorization', `Bearer ${token}`).send({}).expect(200);
    const base = `/v1/institutes/${refs.instituteId}/expenses`;

    const instituteExpense = await request(app).post(base).set('Authorization', `Bearer ${token}`).send({ category: 'rent', title: 'Institute rent', amount: 1000.25, expense_date: '2026-12-11', payment_method: 'bank_transfer', idempotency_key: `expense-${suffix}-institute` }).expect((res) => { if (res.status !== 201) throw new Error(JSON.stringify(res.body)); });
    expect(instituteExpense.body.data.expense_code).toBe('EXP-2026-000001');
    const branchExpense = await request(app).post(base).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, category: 'office_supplies', title: 'Printer paper', amount: 25.75, payment_method: 'cash', idempotency_key: `expense-${suffix}-branch` }).expect((res) => { if (res.status !== 201) throw new Error(JSON.stringify(res.body)); });
    expect(Number(branchExpense.body.data.amount)).toBe(25.75);
    const replay = await request(app).post(base).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, category: 'office_supplies', title: 'Printer paper', amount: 25.75, payment_method: 'cash', idempotency_key: `expense-${suffix}-branch` }).expect(201);
    expect(replay.body.data.id).toBe(branchExpense.body.data.id);
    await request(app).post(base).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, category: 'office_supplies', title: 'Different paper', amount: 25.75, payment_method: 'cash', idempotency_key: `expense-${suffix}-branch` }).expect(409);

    const reportBefore = await request(app).get(`${base}/report?from=2026-12-01&to=2026-12-31`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(reportBefore.body.data.total_expense_count).toBe(2);
    expect(reportBefore.body.data.total_amount).toBe('1026.00');
    expect(reportBefore.body.data.by_branch.institute).toBe('1000.25');
    expect(reportBefore.body.data.by_branch[refs.mainBranchId]).toBe('25.75');

    await request(app).post(`${base}/${branchExpense.body.data.id}/void`).set('Authorization', `Bearer ${token}`).send({ reason: 'Duplicate purchase entry' }).expect(200);
    const reportAfter = await request(app).get(`${base}/report?from=2026-12-01&to=2026-12-31`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(reportAfter.body.data.total_expense_count).toBe(1);
    expect(reportAfter.body.data.total_amount).toBe('1000.25');
    const { data: history, error } = await adminDb().from('institute_expenses').select('expense_code,voided_at,voided_by,void_reason').eq('institute_id', refs.instituteId).order('expense_code');
    if (error) throw error;
    expect(history).toHaveLength(2);
    expect(history?.[1]?.voided_by).toBeTruthy();
    expect(history?.[1]?.void_reason).toBe('Duplicate purchase entry');
    await request(app).post(base).set('Authorization', `Bearer ${token}`).send({ category: 'rent', title: 'Bad precision', amount: 10.001, payment_method: 'cash', idempotency_key: `expense-${suffix}-precision` }).expect(400);
  }, 30_000);
});
