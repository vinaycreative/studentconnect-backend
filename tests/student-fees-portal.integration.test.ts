import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { subscriptionsService } from '../src/modules/platform/subscriptions/index.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { createStudentPortalAccessService, type StudentPortalAccessEmailNotice } from '../src/modules/students/index.js';
import { registerFeeCommunicationHandlers } from '../src/modules/communication/notifications/fee-communication.handler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import type { ClaimedOutboxEvent } from '../src/modules/communication/worker/types.js';
import { getRegistrationRefs } from './helpers/registration.js';

const live = Boolean(env.SUPABASE_URL && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const suite = live ? describe : describe.skip;
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

suite('student fee portal APIs (local Supabase integration)', () => {
  it('returns reconciled own fees, installments, payments, receipts, adjustments and refunds', async () => {
    const activations: ActivationNotice[] = [];
    const emails: StudentPortalAccessEmailNotice[] = [];
    const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { activations.push(notice); } }), studentPortalAccessService: createStudentPortalAccessService({ sendEmail: (notice) => { emails.push(notice); } }), rateLimitEnabled: false }) });
    const suffix = randomUUID().slice(0, 8);
    const ownerEmail = `student-fees-owner-${suffix}@example.test`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Fees', last_name: 'Owner', email: ownerEmail, phone: `+91${randomInt(10_000_000, 99_999_999)}`, institute_name: `Student Fees ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(ownerEmail);
    const ownerActivation = await request(app).post('/v1/institutes/activate').send({ token: activations[0]!.token, password: 'OwnerPassword123!' }).expect(200);
    const ownerToken = ownerActivation.body.data.access_token as string;
    const db = adminDb();
    const { data: courses, error: courseError } = await db.from('academic_courses').insert([
      { institute_id: refs.instituteId, code: `SF1-${suffix}`, name: 'Student Fees Course One', base_fee: 1000, branch_availability_type: 'all', status: 'active' },
      { institute_id: refs.instituteId, code: `SF2-${suffix}`, name: 'Student Fees Course Two', base_fee: 500, branch_availability_type: 'all', status: 'active' },
    ]).select('id');
    if (courseError || !courses) throw courseError ?? new Error('Course fixture creation failed');
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = addDays(today, -1);
    const tomorrow = addDays(today, 1);
    const firstAdmission = await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`).set('authorization', `Bearer ${ownerToken}`).send({ course_id: courses[0]!.id, branch_id: refs.mainBranchId, admission_date: yesterday, idempotency_key: `sf-admit-a-${suffix}`, student: { first_name: 'Fee', last_name: 'Student', email: `student-fees-${suffix}@example.test` }, discount_type: 'fixed', discount_value: 100, scholarship_amount: 50, additional_charges: [{ name: 'Lab', amount: 25 }], installments: [{ amount: 500, due_date: yesterday }, { amount: 375, due_date: tomorrow }] }).expect(201);
    const studentId = firstAdmission.body.data.student_id as string;
    const firstAgreementId = firstAdmission.body.data.fee_agreement_id as string;
    const secondAdmission = await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`).set('authorization', `Bearer ${ownerToken}`).send({ course_id: courses[1]!.id, branch_id: refs.mainBranchId, student_id: studentId, admission_date: yesterday, idempotency_key: `sf-admit-b-${suffix}`, installments: [{ amount: 500, due_date: tomorrow }] }).expect(201);
    const secondAgreementId = secondAdmission.body.data.fee_agreement_id as string;

    const payment = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${firstAgreementId}/payments`).set('authorization', `Bearer ${ownerToken}`).send({ branch_id: refs.mainBranchId, amount: 200, payment_method: 'cash', transaction_reference: 'private-reference-must-not-leak', payment_details: { private: 'must-not-leak' }, notes: 'private staff note', idempotency_key: `sf-payment-${suffix}` }).expect(201);
    const paymentId = payment.body.data.payment.id as string;
    await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${firstAgreementId}/adjustments`).set('authorization', `Bearer ${ownerToken}`).send({ adjustment_type: 'additional_charge', direction: 'increase', amount: 50, reason: 'Approved added material', effective_date: today, idempotency_key: `sf-adjustment-${suffix}` }).expect(201);
    await request(app).post(`/v1/institutes/${refs.instituteId}/payments/${paymentId}/refunds`).set('authorization', `Bearer ${ownerToken}`).send({ branch_id: refs.mainBranchId, amount: 25, refund_method: 'cash', refund_date: today, reason: 'Partial refund', idempotency_key: `sf-refund-${suffix}` }).expect(201);
    const voidedPayment = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${firstAgreementId}/payments`).set('authorization', `Bearer ${ownerToken}`).send({ branch_id: refs.mainBranchId, amount: 10, payment_method: 'upi', idempotency_key: `sf-voided-payment-${suffix}` }).expect(201);
    await request(app).post(`/v1/institutes/${refs.instituteId}/payments/${voidedPayment.body.data.payment.id as string}/void`).set('authorization', `Bearer ${ownerToken}`).send({ reason: 'Receipt correction test' }).expect(200);

    const access = await request(app).post(`/v1/institutes/${refs.instituteId}/students/${studentId}/access/activate`).set('authorization', `Bearer ${ownerToken}`).send({}).expect(201);
    const activationLink = emails.at(-1)!.text.match(/https?:\/\/[^\s]+/)![0];
    const studentToken = new URL(activationLink).searchParams.get('token')!;
    await request(app).post('/v1/auth/student/activate').send({ token: studentToken, password: 'StudentPassword123!' }).expect(200);
    const studentLogin = await request(app).post('/v1/auth/student/login').send({ identifier: access.body.data.login_code as string, password: 'StudentPassword123!' }).expect(200);
    const token = studentLogin.body.data.access_token as string;
    const base = `/v1/student/institutes/${refs.instituteId}`;

    const dashboard = await request(app).get(`${base}/dashboard`).set('authorization', `Bearer ${token}`).expect(200);
    expect(dashboard.body.data).toMatchObject({
      institute: { id: refs.instituteId, name: expect.any(String), timezone: expect.any(String) },
      student: { id: studentId, student_code: expect.any(String) },
      finances: { enabled: true, summary: { outstanding_balance: expect.any(String), overdue_amount: expect.any(String), upcoming_installments: expect.any(Array), overdue_installments: expect.any(Array) } },
      notifications: { recent: expect.any(Array), unread_count: expect.any(Number) },
      announcements: { available: true, items: [] },
    });
    expect(dashboard.body.data.student.id).toBe(studentId);

    const summary = await request(app).get(`${base}/fee-summary`).set('authorization', `Bearer ${token}`).expect(200);
    expect(summary.body.data).toMatchObject({ currency: 'INR', total_agreed_fees: '1375.00', effective_fee_amount: '1425.00', total_paid_amount: '175.00', outstanding_balance: '1250.00', overdue_amount: '353.57', upcoming_installment_amount: '896.43', upcoming_installment_due_date: tomorrow });
    expect(summary.body.data.course_summaries).toHaveLength(2);

    const agreements = await request(app).get(`${base}/fee-agreements?limit=1`).set('authorization', `Bearer ${token}`).expect(200);
    expect(agreements.body.pagination.total).toBe(2);
    const agreementResponse = await request(app).get(`${base}/fee-agreements/${firstAgreementId}`).set('authorization', `Bearer ${token}`).expect(200);
    expect(agreementResponse.body.data.agreement).toMatchObject({ id: firstAgreementId, base_amount: '1000.00', discount_amount: '100.00', scholarship_amount: '50.00', additional_charges: [{ name: 'Lab', amount: '25.00' }], agreed_amount: '875.00', effective_amount: '925.00', agreement_status: 'overdue', enrollment: { course: { id: courses[0]!.id } } });
    expect(agreementResponse.body.data.agreement).not.toHaveProperty('notes');
    expect(agreementResponse.body.data.agreement).not.toHaveProperty('agreed_by');
    const completedPayment = await request(app).post(`/v1/institutes/${refs.instituteId}/fee-agreements/${secondAgreementId}/payments`).set('authorization', `Bearer ${ownerToken}`).send({ branch_id: refs.mainBranchId, amount: 500, payment_method: 'bank_transfer', idempotency_key: `sf-complete-payment-${suffix}` }).expect(201);
    // COM-BE-20 migrated fee payment and receipt notices to the shared transactional outbox.
    const feeRegistry = new CommunicationHandlerRegistry();
    registerFeeCommunicationHandlers(feeRegistry);
    const { data: feeEvents } = await adminDb().from('shared_outbox_events').select('*')
      .eq('institute_id', refs.instituteId).in('event_type', ['fees.payment_confirmed', 'fees.receipt_available']).eq('status', 'pending').throwOnError();
    for (const rawEvent of feeEvents ?? []) {
      const workerId = `sf-portal-${randomUUID()}`;
      await adminDb().from('shared_outbox_events').update({
        status: 'processing', locked_by: workerId, locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: 1,
      }).eq('id', rawEvent.id).throwOnError();
      const claimed = { ...rawEvent, status: 'processing', locked_by: workerId, fencing_token: 1 } as unknown as ClaimedOutboxEvent;
      const resolved = feeRegistry.resolve(claimed);
      if (resolved.kind !== 'handler') throw new Error(`Unexpected handler for ${rawEvent.event_type}: ${resolved.kind}`);
      await resolved.execute(claimed, { workerId, attempt: 1, signal: new AbortController().signal });
    }
    const paymentNotification = await request(app).get(`/v1/student/notifications?institute_id=${refs.instituteId}&category=payment_confirmed`).set('authorization', `Bearer ${token}`).expect(200);
    expect(paymentNotification.body.data.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({ notification_type: 'payment_confirmed', message: 'Your payment has been recorded.', action_data: expect.objectContaining({ resource_id: secondAgreementId }) }),
    ]));
    expect(JSON.stringify(paymentNotification.body.data.notifications)).not.toContain('500.00');
    const receiptNotification = await request(app).get(`/v1/student/notifications?institute_id=${refs.instituteId}&category=receipt_available`).set('authorization', `Bearer ${token}`).expect(200);
    expect(receiptNotification.body.data.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({ notification_type: 'receipt_available', action_data: expect.objectContaining({ resource_id: secondAgreementId }) }),
    ]));
    expect(completedPayment.body.data.payment.status).toBe('recorded');
    const paidAgreement = await request(app).get(`${base}/fee-agreements/${secondAgreementId}`).set('authorization', `Bearer ${token}`).expect(200);
    expect(paidAgreement.body.data.agreement).toMatchObject({ agreement_status: 'paid', financial_summary: { paid_amount: '500.00', outstanding_balance: '0.00' } });

    const installments = await request(app).get(`${base}/installments?course_id=${courses[0]!.id}`).set('authorization', `Bearer ${token}`).expect(200);
    expect(installments.body.data.installments).toHaveLength(4);
    expect(installments.body.data.installments.find((row: { schedule_status: string; installment_number: number }) => row.schedule_status === 'effective' && row.installment_number === 1)).toMatchObject({ amount: '528.57', paid_amount: '175.00', remaining_amount: '353.57', due_status: 'overdue', payment_status: 'partially_paid' });
    const payments = await request(app).get(`${base}/payments?from_date=${today}&to_date=${today}`).set('authorization', `Bearer ${token}`).expect(200);
    const studentPayment = payments.body.data.payments.find((row: { id: string }) => row.id === paymentId);
    expect(studentPayment).toMatchObject({ payment_code: expect.any(String), amount: '200.00', status: 'recorded', receipt: { status: 'issued' }, fee_agreement: { id: firstAgreementId } });
    expect(JSON.stringify(studentPayment)).not.toContain('private-reference-must-not-leak');
    expect(JSON.stringify(studentPayment)).not.toContain('must-not-leak');
    expect(studentPayment.allocations).toContainEqual(expect.objectContaining({ amount: '200.00', entry_type: 'allocation' }));
    const receipts = await request(app).get(`${base}/receipts`).set('authorization', `Bearer ${token}`).expect(200);
    expect(receipts.body.data.receipts).toHaveLength(3);
    expect(receipts.body.data.receipts).toContainEqual(expect.objectContaining({ status: 'voided' }));
    const receipt = receipts.body.data.receipts.find((row: { payment: { id: string } }) => row.payment.id === paymentId);
    const receiptDetail = await request(app).get(`${base}/receipts/${receipt.id}`).set('authorization', `Bearer ${token}`).expect(200);
    expect(receiptDetail.body.data.receipt).toMatchObject({ receipt_number: expect.stringMatching(/^RCP-/), status: 'issued', snapshot: { student: { id: studentId }, payment: { id: paymentId } } });
    expect(JSON.stringify(receiptDetail.body.data.receipt)).not.toContain('transaction_reference');
    await request(app).get(`${base}/receipts/${randomUUID()}`).set('authorization', `Bearer ${token}`).expect(404);
    const adjustments = await request(app).get(`${base}/adjustments?fee_agreement_id=${firstAgreementId}`).set('authorization', `Bearer ${token}`).expect(200);
    expect(adjustments.body.data.adjustments).toMatchObject([expect.objectContaining({ adjustment_type: 'additional_charge', direction: 'increase', amount: '50.00' })]);
    expect(adjustments.body.data.adjustments[0]).not.toHaveProperty('reason');
    const refunds = await request(app).get(`${base}/refunds?fee_agreement_id=${firstAgreementId}`).set('authorization', `Bearer ${token}`).expect(200);
    expect(refunds.body.data.refunds).toMatchObject([expect.objectContaining({ amount: '25.00', refund_method: 'cash', payment_id: paymentId })]);
    expect(refunds.body.data.refunds[0]).not.toHaveProperty('transaction_reference');

    const entitlement = await subscriptionsService.resolveEffectiveForInstitute(refs.instituteId);
    const feesDisabled = { ...entitlement!, entitlements: entitlement!.entitlements.map((feature) => feature.feature_key === 'fees.enabled' ? { ...feature, is_enabled: false } : feature) };
    const entitlementSpy = vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValue(feesDisabled);
    const denied = await request(app).get(`${base}/fee-summary`).set('authorization', `Bearer ${token}`).expect(403);
    expect(denied.body.error.code).toBe('FEATURE_NOT_ENTITLED');
    entitlementSpy.mockRestore();
    const crossInstitute = await request(app).get(`/v1/student/institutes/${randomUUID()}/fee-summary`).set('authorization', `Bearer ${token}`).expect(404);
    expect(crossInstitute.body.error.code).toBe('STUDENT_MEMBERSHIP_NOT_FOUND');
    const otherAuthId = randomUUID();
    const { error: authError } = await db.from('student_auth').insert({ id: otherAuthId, login_code: `SFX-${suffix}`, email: `other-student-${suffix}@example.test`, password_hash: await argon2.hash('StudentPassword123!'), email_verified_at: new Date().toISOString(), status: 'active' });
    if (authError) throw authError;
    const { error: otherStudentError } = await db.from('students').insert({ institute_id: refs.instituteId, auth_id: otherAuthId, student_code: `SFX-${suffix}`, first_name: 'Other', status: 'active' });
    if (otherStudentError) throw otherStudentError;
    const otherLogin = await request(app).post('/v1/auth/student/login').send({ identifier: `SFX-${suffix}`, password: 'StudentPassword123!' }).expect(200);
    await request(app).get(`${base}/fee-agreements/${firstAgreementId}`).set('authorization', `Bearer ${otherLogin.body.data.access_token as string}`).expect(404);
    const otherSummary = await request(app).get(`${base}/fee-summary`).set('authorization', `Bearer ${otherLogin.body.data.access_token as string}`).expect(200);
    expect(otherSummary.body.data.total_agreed_fees).toBe('0.00');

    const subscriptionDisabled = { ...entitlement!, access_mode: 'denied' as const, business_operations_enabled: false };
    const subscriptionSpy = vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValue(subscriptionDisabled);
    try {
      const subscriptionDenied = await request(app).get(`${base}/fee-summary`).set('authorization', `Bearer ${token}`).expect(403);
      expect(subscriptionDenied.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
    } finally {
      subscriptionSpy.mockRestore();
    }
    const accessUrl = `/v1/institutes/${refs.instituteId}/students/${studentId}/access/restriction`;
    await request(app).patch(accessUrl).set('authorization', `Bearer ${ownerToken}`).send({ restricted: true }).expect(200);
    const restricted = await request(app).get(`${base}/fee-summary`).set('authorization', `Bearer ${token}`).expect(403);
    expect(restricted.body.error.code).toBe('STUDENT_MEMBERSHIP_RESTRICTED');
    const restrictedDashboard = await request(app).get(`${base}/dashboard`).set('authorization', `Bearer ${token}`).expect(403);
    expect(restrictedDashboard.body.error.code).toBe('STUDENT_MEMBERSHIP_RESTRICTED');
    await request(app).get(`/v1/student/institutes/${randomUUID()}/dashboard`).set('authorization', `Bearer ${token}`).expect(404);
    await request(app).patch(accessUrl).set('authorization', `Bearer ${ownerToken}`).send({ restricted: false }).expect(200);
  }, 45_000);
});
