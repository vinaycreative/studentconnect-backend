import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const live = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY
  && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const describeLive = live ? describe : describe.skip;

describeLive('SUB-BE-05 student quota enforcement (local Supabase)', () => {
  it('serializes concurrent active student creation and rolls back over-quota admission', async () => {
    const notices: ActivationNotice[] = [];
    const app = createApp({ institutesRouter: createInstitutesRouter({
      auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }),
      rateLimitEnabled: false,
    }) });
    const suffix = randomUUID().slice(0, 8);
    const email = `sub-be-05.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Quota', last_name: 'Owner', email, phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      institute_name: `Quota Institute ${suffix}`, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    const notice = notices.find((item) => item.email === email);
    if (!notice) throw new Error('Missing activation notice');
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notice.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    const { data: trial, error: trialError } = await adminDb().from('platform_subscriptions')
      .select('id').eq('owner_auth_id', refs.authId).eq('status', 'trial').single();
    if (trialError || !trial) throw trialError ?? new Error('Active trial not found');
    const [{ data: feature, error: featureError }, { data: platformActor, error: actorError }] = await Promise.all([
      adminDb().from('platform_features').select('id').eq('key', 'students.limit').single(),
      adminDb().from('platform_auth').select('id').limit(1).single(),
    ]);
    if (featureError || !feature) throw featureError ?? new Error('Student quota feature missing');
    if (actorError || !platformActor) throw actorError ?? new Error('Platform actor missing');
    const { error: overrideError } = await adminDb().from('platform_subscription_overrides').insert({
      subscription_id: trial.id, owner_auth_id: refs.authId, feature_id: feature.id,
      is_enabled: true, limit_value: 2, reason: 'SUB-BE-05 isolated concurrency fixture', created_by: platformActor.id,
    });
    if (overrideError) throw overrideError;

    const first = await request(app).post(`/v1/institutes/${refs.instituteId}/students`)
      .set('Authorization', `Bearer ${token}`).send({ first_name: 'Existing', last_name: suffix }).expect(201);
    const race = await Promise.all([
      request(app).post(`/v1/institutes/${refs.instituteId}/students`).set('Authorization', `Bearer ${token}`).send({ first_name: 'Concurrent A', last_name: suffix }),
      request(app).post(`/v1/institutes/${refs.instituteId}/students`).set('Authorization', `Bearer ${token}`).send({ first_name: 'Concurrent B', last_name: suffix }),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    const { count: activeCount, error: countError } = await adminDb().from('students')
      .select('id', { count: 'exact', head: true }).eq('institute_id', refs.instituteId).eq('status', 'active');
    if (countError) throw countError;
    expect(activeCount).toBe(2);
    const instituteUsage = await request(app).get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`).expect(200);
    expect(instituteUsage.body.data.limits).toContainEqual(expect.objectContaining({
      feature_key: 'students.limit', used: 2, limit_value: 2, remaining: 0, exceeded: false,
    }));
    const ownerUsage = await request(app).get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`).expect(200);
    expect(ownerUsage.body.data.institutes[0].limits).toContainEqual(expect.objectContaining({
      feature_key: 'students.limit', used: 2, limit_value: 2, remaining: 0, exceeded: false,
    }));
    await request(app).patch(`/v1/institutes/${refs.instituteId}/students/${first.body.data.student.id}`)
      .set('Authorization', `Bearer ${token}`).send({ notes: 'Quota neutral edit' }).expect(200);
    await request(app).patch(`/v1/institutes/${refs.instituteId}/students/${first.body.data.student.id}`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'inactive' }).expect(200);
    await request(app).post(`/v1/institutes/${refs.instituteId}/students`)
      .set('Authorization', `Bearer ${token}`).send({ first_name: 'Replacement', last_name: suffix }).expect(201);
    await request(app).patch(`/v1/institutes/${refs.instituteId}/students/${first.body.data.student.id}`)
      .set('Authorization', `Bearer ${token}`).send({ status: 'active' }).expect(409);

    const { data: course, error: courseError } = await adminDb().from('academic_courses').insert({
      institute_id: refs.instituteId, code: `Q-${suffix}`, name: 'Quota rollback course', base_fee: 1000,
      branch_availability_type: 'all', status: 'active',
    }).select('id').single();
    if (courseError || !course) throw courseError ?? new Error('Course insert failed');
    const rejectedAdmission = await request(app).post(`/v1/institutes/${refs.instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`).send({
        course_id: course.id, branch_id: refs.mainBranchId, idempotency_key: `quota-${suffix}`,
        student: { first_name: 'Rejected Admission', last_name: suffix },
      }).expect(409);
    expect(rejectedAdmission.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');
    const { data: partialStudents, error: partialStudentsError } = await adminDb().from('students')
      .select('id').eq('institute_id', refs.instituteId).eq('first_name', 'Rejected Admission');
    if (partialStudentsError) throw partialStudentsError;
    expect(partialStudents).toHaveLength(0);
    const { data: enrollments, error: enrollmentsError } = await adminDb().from('student_enrollments')
      .select('id').eq('institute_id', refs.instituteId).eq('course_id', course.id);
    if (enrollmentsError) throw enrollmentsError;
    expect(enrollments).toHaveLength(0);
    expect(first.body.data.student.status).toBe('active');
  });
});
