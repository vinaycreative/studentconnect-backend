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

describeLive('Milestone 02 — BE-07 adjustments, refunds and corrections (local Supabase)', () => {
  it('preserves financial history while atomically adjusting, rescheduling, refunding and voiding', async () => {
    const notices: ActivationNotice[] = [];
    const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false }) });
    const suffix = randomUUID().slice(0, 8);
    const email = `adjustments.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Adjustment', last_name: 'Owner', email, phone: `+91${randomInt(10_000_000, 99_999_999)}`, institute_name: `Adjustments ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email);
    const activation = await request(app).post('/v1/institutes/activate').send({ token: notices[0]!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('Authorization', `Bearer ${token}`).send({}).expect(200);
    const { data: course, error } = await adminDb().from('academic_courses').insert({ institute_id: refs.instituteId, code: `ADJ-${suffix}`, name: 'Adjustment Course', base_fee: 1000, branch_availability_type: 'all', status: 'active' }).select('id').single();
    if (error || !course) throw error ?? new Error('Course setup failed');
    const admission = await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`).set('Authorization', `Bearer ${token}`).send({ course_id: course.id, branch_id: refs.mainBranchId, admission_date: '2026-12-11', idempotency_key: `adjustment-admission-${suffix}`, student: { first_name: 'Financial', last_name: 'Student' }, installments: [{ amount: 600, due_date: '2026-12-11' }, { amount: 400, due_date: '2027-01-11' }] }).expect(201);
    const agreementId = admission.body.data.fee_agreement_id as string;
    const payment = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/payments`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 700, payment_method: 'cash', idempotency_key: `adjustment-payment-${suffix}` }).expect(201);
    const paymentId = payment.body.data.payment.id as string;
    const adjustment = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/adjustments`).set('Authorization', `Bearer ${token}`).send({ adjustment_type: 'concession', direction: 'decrease', amount: 100, reason: 'Approved concession', idempotency_key: `adjustment-${suffix}` }).expect(201);
    expect(adjustment.body.data.adjustment.amount).toBe(100);
    const { data: effectiveInstallments, error: installmentError } = await adminDb().from('student_fee_installments').select('amount,superseded_at').eq('institute_id', refs.instituteId).eq('fee_agreement_id', agreementId);
    if (installmentError) throw installmentError;
    expect(effectiveInstallments?.filter((i) => i.superseded_at === null).reduce((sum, i) => sum + Number(i.amount), 0)).toBe(900);
    await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/installments/reschedule`).set('Authorization', `Bearer ${token}`).send({ installments: [{ amount: 450, due_date: '2026-12-20', name: 'Part one' }, { amount: 450, due_date: '2027-01-20', name: 'Part two' }], reason: 'Customer requested new dates' }).expect(200);
    const refund = await request(app).post(`/v1/institutes/${refs.instituteId}/payments/${paymentId}/refunds`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 300, refund_method: 'cash', reason: 'Approved partial refund', idempotency_key: `refund-${suffix}` }).expect(201);
    expect(refund.body.data.refund.amount).toBe(300);
    await request(app).post(`/v1/institutes/${refs.instituteId}/payments/${paymentId}/refunds`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 401, refund_method: 'cash', reason: 'Too much', idempotency_key: `refund-too-much-${suffix}` }).expect(409);
    const concurrentRefunds = await Promise.all([
      request(app).post(`/v1/institutes/${refs.instituteId}/payments/${paymentId}/refunds`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 250, refund_method: 'cash', reason: 'Concurrent one', idempotency_key: `refund-concurrent-a-${suffix}` }),
      request(app).post(`/v1/institutes/${refs.instituteId}/payments/${paymentId}/refunds`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 250, refund_method: 'cash', reason: 'Concurrent two', idempotency_key: `refund-concurrent-b-${suffix}` }),
    ]);
    expect(concurrentRefunds.map((result) => result.status).sort()).toEqual([201, 409]);
    const { data: history, error: historyError } = await adminDb().from('student_fee_payment_allocations').select('entry_type').eq('institute_id', refs.instituteId).eq('payment_id', paymentId);
    if (historyError) throw historyError;
    expect(history?.some((row) => row.entry_type === 'reversal')).toBe(true);
    const pending = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/payments`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 50, payment_method: 'upi', status: 'pending', idempotency_key: `void-${suffix}` }).expect(201);
    await request(app).post(`/v1/institutes/${refs.instituteId}/payments/${pending.body.data.payment.id}/void`).set('Authorization', `Bearer ${token}`).send({ reason: 'Duplicate external collection' }).expect(200);
    const { data: voided, error: voidError } = await adminDb().from('student_fee_payments').select('status,void_reason').eq('id', pending.body.data.payment.id).single();
    if (voidError) throw voidError;
    expect(voided?.status).toBe('voided');
    expect(voided?.void_reason).toBe('Duplicate external collection');
  }, 30_000);
});
