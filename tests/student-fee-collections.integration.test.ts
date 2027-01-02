import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';
import { receiptNumberPatternForIssuedAt } from './helpers/receipt-number.js';

const live = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const describeLive = live ? describe : describe.skip;

describeLive('Milestone 02 — BE-06 fee collections, allocations and receipts (local Supabase)', () => {
  it('records partial, advance and pending payments atomically with idempotent receipts', async () => {
    const notices: ActivationNotice[] = [];
    const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false }) });
    const suffix = randomUUID().slice(0, 8);
    const email = `collections.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Collection', last_name: 'Owner', email, phone: `+91${randomInt(10_000_000, 99_999_999)}`, institute_name: `Collections ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email);
    const activation = await request(app).post('/v1/institutes/activate').send({ token: notices[0]!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    const { data: course, error: courseError } = await adminDb().from('academic_courses').insert({ institute_id: refs.instituteId, code: `COL-${suffix}`, name: 'Collections Course', base_fee: 1000, branch_availability_type: 'all', status: 'active' }).select('id').single();
    if (courseError || !course) throw courseError ?? new Error('Course setup failed');
    const admission = await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`).set('Authorization', `Bearer ${token}`).send({ course_id: course.id, branch_id: refs.mainBranchId, admission_date: '2026-12-11', idempotency_key: `collection-admission-${suffix}`, student: { first_name: 'Paying', last_name: 'Student' }, installments: [{ amount: 600, due_date: '2026-12-11' }, { amount: 400, due_date: '2027-01-11' }] }).expect(201);
    const agreementId = admission.body.data.fee_agreement_id as string;
    const base = { branch_id: refs.mainBranchId, amount: 700, payment_method: 'cash', idempotency_key: `payment-${suffix}` };
    const first = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/payments`).set('Authorization', `Bearer ${token}`).send(base).expect(201);
    expect(first.body.data.payment.status).toBe('recorded');
    expect(first.body.data.allocated_amount).toBe(700);
    expect(first.body.data.receipt.receipt_number).toMatch(
      receiptNumberPatternForIssuedAt(first.body.data.receipt.issued_at),
    );
    const replay = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/payments`).set('Authorization', `Bearer ${token}`).send(base).expect(201);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.payment.id).toBe(first.body.data.payment.id);
    const firstPaymentBeforeBadAllocation = await request(app).get(`/v1/institutes/${refs.instituteId}/payments/${first.body.data.payment.id}`).set('Authorization', `Bearer ${token}`).expect(200);
    const firstAllocationCount = firstPaymentBeforeBadAllocation.body.data.payment.allocations.length as number;
    await request(app).post(`/v1/institutes/${refs.instituteId}/payments/${first.body.data.payment.id}/allocate`).set('Authorization', `Bearer ${token}`).send({ allocations: [{ installment_id: firstPaymentBeforeBadAllocation.body.data.payment.allocations[0].installment_id, amount: 1 }] }).expect(409);
    const firstPaymentAfterBadAllocation = await request(app).get(`/v1/institutes/${refs.instituteId}/payments/${first.body.data.payment.id}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(firstPaymentAfterBadAllocation.body.data.payment.allocations).toHaveLength(firstAllocationCount);
    const pending = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/payments`).set('Authorization', `Bearer ${token}`).send({ ...base, amount: 100, status: 'pending', idempotency_key: `pending-${suffix}` }).expect(201);
    expect(pending.body.data.receipt).toBeNull();
    const confirmed = await request(app).post(`/v1/institutes/${refs.instituteId}/payments/${pending.body.data.payment.id}/confirm`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(confirmed.body.data.receipt.receipt_number).toMatch(
      receiptNumberPatternForIssuedAt(confirmed.body.data.receipt.issued_at),
    );
    const advance = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${agreementId}/payments`).set('Authorization', `Bearer ${token}`).send({ ...base, amount: 500, payment_method: 'upi', idempotency_key: `advance-${suffix}` }).expect(201);
    expect(advance.body.data.allocated_amount).toBe(200);
    const report = await request(app).get(`/v1/institutes/${refs.instituteId}/fee-collections/report`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(report.body.data.gross_collections).toBe('1300.00');
    expect(report.body.data.unallocated_credit).toBe('300.00');
    const { data: receipts, error: receiptError } = await adminDb().from('student_fee_receipts').select('receipt_number').eq('institute_id', refs.instituteId).order('receipt_number');
    if (receiptError) throw receiptError;
    expect(receipts).toHaveLength(3);
    expect(new Set(receipts.map((receipt) => receipt.receipt_number)).size).toBe(3);
    const { data: payments, error: paymentError } = await adminDb().from('student_fee_payments').select('id').eq('institute_id', refs.instituteId);
    if (paymentError) throw paymentError;
    expect(payments).toHaveLength(3);

    const { data: course2, error: course2Error } = await adminDb().from('academic_courses').insert({ institute_id: refs.instituteId, code: `CON-${suffix}`, name: 'Concurrency Course', base_fee: 1000, branch_availability_type: 'all', status: 'active' }).select('id').single();
    if (course2Error || !course2) throw course2Error ?? new Error('Concurrency course setup failed');
    const concurrentAdmission = await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`).set('Authorization', `Bearer ${token}`).send({ course_id: course2.id, branch_id: refs.mainBranchId, idempotency_key: `concurrent-admission-${suffix}`, student: { first_name: 'Concurrent', last_name: 'Student' } }).expect(201);
    const concurrentAgreementId = concurrentAdmission.body.data.fee_agreement_id as string;
    const concurrentResults = await Promise.all([
      request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${concurrentAgreementId}/payments`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 600, payment_method: 'cash', idempotency_key: `concurrent-a-${suffix}` }),
      request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${concurrentAgreementId}/payments`).set('Authorization', `Bearer ${token}`).send({ branch_id: refs.mainBranchId, amount: 600, payment_method: 'cash', idempotency_key: `concurrent-b-${suffix}` }),
    ]);
    expect(concurrentResults.every((result) => result.status === 201)).toBe(true);
    const { data: concurrentPayments, error: concurrentPaymentError } = await adminDb().from('student_fee_payments').select('id').eq('institute_id', refs.instituteId).in('idempotency_key', [`concurrent-a-${suffix}`, `concurrent-b-${suffix}`]);
    if (concurrentPaymentError) throw concurrentPaymentError;
    const concurrentIds = (concurrentPayments ?? []).map((payment) => payment.id);
    const { data: concurrentAllocations, error: concurrentAllocationError } = await adminDb().from('student_fee_payment_allocations').select('amount').eq('institute_id', refs.instituteId).in('payment_id', concurrentIds);
    if (concurrentAllocationError) throw concurrentAllocationError;
    expect((concurrentAllocations ?? []).reduce((sum, allocation) => sum + Number(allocation.amount), 0)).toBe(1000);

    const otherEmail = `other-collections.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Other', last_name: 'Owner', email: otherEmail, phone: `+91${randomInt(10_000_000, 99_999_999)}`, institute_name: `Other Collections ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const otherRefs = await getRegistrationRefs(otherEmail);
    await request(app).get(`/v1/institutes/${otherRefs.instituteId}/payments`).set('Authorization', `Bearer ${token}`).expect(403);
  }, 30_000);
});
