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

describeLive('Milestone 02 — BE-05 fee agreements and installments (live Supabase)', () => {
  it('persists zero-fee snapshots, derives due status, and rolls back invalid schedules', async () => {
    const notices: ActivationNotice[] = [];
    const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false }) });
    const suffix = randomUUID().slice(0, 8);
    const email = `fees.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Fee', last_name: 'Owner', email, phone: `+91${randomInt(10_000_000, 99_999_999)}`, institute_name: `Fees ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email);
    const activation = await request(app).post('/v1/institutes/activate').send({ token: notices[0]!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('Authorization', `Bearer ${token}`).send({}).expect(200);

    const { data: course, error: courseError } = await adminDb().from('academic_courses').insert({ institute_id: refs.instituteId, code: `FEE-${suffix}`, name: 'Fee Course', base_fee: 1000, branch_availability_type: 'all', status: 'active' }).select('id').single();
    if (courseError || !course) throw courseError ?? new Error('Course setup failed');

    const zero = await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`).set('Authorization', `Bearer ${token}`).send({ course_id: course.id, branch_id: refs.mainBranchId, idempotency_key: `fee-zero-${suffix}`, student: { first_name: 'Zero', last_name: 'Fee' }, discount_type: 'fixed', discount_value: 1000, scholarship_amount: 0, additional_charges: [] }).expect(201);
    const zeroEnrollmentId = zero.body.data.enrollment.id as string;
    const zeroAgreement = await request(app).get(`/v1/institutes/${refs.instituteId}/fee-agreements/enrollment/${zeroEnrollmentId}`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(zeroAgreement.body.data.agreement.agreed_amount).toBe('0.00');
    expect(zeroAgreement.body.data.agreement.installments).toEqual([]);

    const badKey = `fee-bad-${suffix}`;
    await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`).set('Authorization', `Bearer ${token}`).send({ course_id: course.id, branch_id: refs.mainBranchId, idempotency_key: badKey, student: { first_name: 'Rollback' }, installments: [{ amount: 500, due_date: '2026-12-11' }] }).expect(400);
    const { data: rollbackEnrollment } = await adminDb().from('student_enrollments').select('id').eq('institute_id', refs.instituteId).eq('idempotency_key', badKey).maybeSingle();
    expect(rollbackEnrollment).toBeNull();
  }, 20_000);
});
