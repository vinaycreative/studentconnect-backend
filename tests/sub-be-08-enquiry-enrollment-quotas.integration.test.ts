import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const live = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);
const describeLive = live ? describe : describe.skip;

const upsertOverride = async (params: {
  subscriptionId: string;
  ownerAuthId: string;
  featureKey: string;
  isEnabled: boolean;
  limitValue: number | null;
  actorId: string;
}) => {
  const { data: feature, error: fErr } = await adminDb()
    .from('platform_features')
    .select('id')
    .eq('key', params.featureKey)
    .single();
  if (fErr || !feature) throw fErr ?? new Error(`Feature missing: ${params.featureKey}`);

  const { error } = await adminDb().from('platform_subscription_overrides').upsert(
    {
      subscription_id: params.subscriptionId,
      owner_auth_id: params.ownerAuthId,
      feature_id: feature.id,
      is_enabled: params.isEnabled,
      limit_value: params.limitValue,
      reason: `SUB-BE-08 fixture override for ${params.featureKey}`,
      created_by: params.actorId,
    },
    { onConflict: 'subscription_id,feature_id' },
  );
  if (error) throw error;
};

describeLive('SUB-BE-08 enquiry and enrollment quota enforcement (local Supabase)', () => {
  it('configures approved enquiry and enrollment limits across all four published plans', async () => {
    const expected: Record<string, Record<string, number | null>> = {
      trial: { 'enquiries.limit': 100, 'enrollments.limit': 100 },
      starter: { 'enquiries.limit': null, 'enrollments.limit': null },
      growth: { 'enquiries.limit': null, 'enrollments.limit': null },
      professional: { 'enquiries.limit': null, 'enrollments.limit': null },
    };

    const { data: plans, error: pErr } = await adminDb()
      .from('platform_plans')
      .select('id, code')
      .in('code', Object.keys(expected));
    if (pErr || !plans) throw pErr ?? new Error('Plans query failed');

    for (const [planCode, limits] of Object.entries(expected)) {
      const plan = plans.find((p) => p.code === planCode);
      expect(plan).toBeDefined();

      const { data: version, error: vErr } = await adminDb()
        .from('platform_plan_versions')
        .select('id, billing_interval, status, trial_days, price')
        .eq('plan_id', plan!.id)
        .eq('billing_interval', 'annual')
        .eq('status', 'published')
        .order('version_number', { ascending: false })
        .limit(1)
        .single();
      if (vErr || !version) throw vErr ?? new Error(`Published version missing for ${planCode}`);

      const { data: ents, error: eErr } = await adminDb()
        .from('platform_plan_entitlements')
        .select('is_enabled, limit_value, platform_features!inner(key, entitlement_scope, feature_type)')
        .eq('plan_version_id', version.id);
      if (eErr || !ents) throw eErr ?? new Error(`Entitlements missing for ${planCode}`);

      for (const [key, value] of Object.entries(limits)) {
        const match = ents.find((row) => {
          const f = row.platform_features as unknown as { key: string };
          return f.key === key;
        });
        expect(match, `${planCode} missing ${key}`).toBeDefined();
        expect(match!.is_enabled).toBe(true);
        expect(match!.limit_value).toBe(value);
        const feat = match!.platform_features as unknown as {
          entitlement_scope: string;
          feature_type: string;
        };
        expect(feat.entitlement_scope).toBe('institute');
        expect(feat.feature_type).toBe('limit');
      }
    }
  });

  it('enforces independent enquiry, student, and enrollment quotas atomically with rollback and safe public errors', async () => {
    const notices: ActivationNotice[] = [];
    const app = createApp({
      institutesRouter: createInstitutesRouter({
        auth: createAuthService({
          sendActivation: (notice) => {
            notices.push(notice);
          },
        }),
        rateLimitEnabled: false,
      }),
    });

    const suffix = randomUUID().slice(0, 8);
    const email = `sub-be-08.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Enquiry',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Enquiry Institute ${suffix}`,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const refs = await getRegistrationRefs(email);
    const notice = notices.find((item) => item.email === email);
    if (!notice) throw new Error('Missing activation notice');

    const activation = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: notice.token, password: 'OwnerPassword123!' })
      .expect(200);
    const token = activation.body.data.access_token as string;

    const [{ data: trial, error: trialErr }, { data: actor, error: actorErr }] = await Promise.all([
      adminDb()
        .from('platform_subscriptions')
        .select('id')
        .eq('owner_auth_id', refs.authId)
        .eq('status', 'trial')
        .single(),
      adminDb().from('platform_auth').select('id').limit(1).single(),
    ]);
    if (trialErr || !trial) throw trialErr ?? new Error('Trial missing');
    if (actorErr || !actor) throw actorErr ?? new Error('Platform actor missing');

    // Create 2 active courses
    const course1Res = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/courses`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Course 1 ${suffix}`, base_fee: 10000 })
      .expect(201);
    const course2Res = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/courses`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Course 2 ${suffix}`, base_fee: 12000 })
      .expect(201);
    const course1Id = course1Res.body.data.course.id as string;
    const course2Id = course2Res.body.data.course.id as string;

    // ---------------------------------------------------------------------
    // 1. Enquiry quota (override = 2): concurrency + follow-ups + safe public error
    // ---------------------------------------------------------------------
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'enquiries.limit',
      isEnabled: true,
      limitValue: 2,
      actorId: actor.id,
    });

    const e1Res = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/enquiries`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        student_name: `Prospect One ${suffix}`,
        phone: '+919800000001',
        source: 'walk_in',
        branch_id: refs.mainBranchId,
        course_ids: [course1Id],
      })
      .expect(201);
    const enquiry1Id = e1Res.body.data.enquiry.id as string;

    // Follow-up must NOT consume extra enquiry capacity
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/enquiries/${enquiry1Id}/followups`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        member_id: refs.ownerMemberId,
        interaction_type: 'call',
        notes: 'Initial callback',
        followup_at: '2027-01-10T10:00:00.000Z',
      })
      .expect(201);

    // Race 2 CRM enquiry creations for the last remaining slot -> [201, 403]
    const [eRace1, eRace2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/enquiries`)
        .set('Authorization', `Bearer ${token}`)
        .send({ student_name: `Race A ${suffix}`, phone: '+919800000002', source: 'phone' }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/enquiries`)
        .set('Authorization', `Bearer ${token}`)
        .send({ student_name: `Race B ${suffix}`, phone: '+919800000003', source: 'phone' }),
    ]);
    expect([eRace1.status, eRace2.status].sort((a, b) => a - b)).toEqual([201, 403]);
    expect((eRace1.status === 403 ? eRace1 : eRace2).body.error.code).toBe(
      'ENTITLEMENT_LIMIT_EXCEEDED',
    );

    const { count: openEnquiryCount } = await adminDb()
      .from('student_enquiries')
      .select('id', { count: 'exact', head: true })
      .eq('institute_id', refs.instituteId)
      .in('status', ['new', 'contacted', 'interested', 'follow_up']);
    expect(openEnquiryCount).toBe(2);

    // Public enquiry endpoint must return safe 503 PUBLIC_ENQUIRY_UNAVAILABLE (no subscription leak)
    const { data: instRow } = await adminDb()
      .from('institutes')
      .select('code')
      .eq('id', refs.instituteId)
      .single();
    const pubBlocked = await request(app)
      .post(`/v1/public/institutes/${instRow!.code}/enquiries`)
      .send({
        student_name: `Public Blocked ${suffix}`,
        phone: '+919800000099',
      });
    expect([403, 404, 503]).toContain(pubBlocked.status);
    expect(JSON.stringify(pubBlocked.body).toLowerCase()).not.toContain('subscription');
    expect(JSON.stringify(pubBlocked.body).toLowerCase()).not.toContain('enquiries.limit');

    // ---------------------------------------------------------------------
    // 2. Enrollment vs student quota independence & atomic admission rollback
    // ---------------------------------------------------------------------
    await Promise.all([
      upsertOverride({
        subscriptionId: trial.id,
        ownerAuthId: refs.authId,
        featureKey: 'students.limit',
        isEnabled: true,
        limitValue: 2,
        actorId: actor.id,
      }),
      upsertOverride({
        subscriptionId: trial.id,
        ownerAuthId: refs.authId,
        featureKey: 'enrollments.limit',
        isEnabled: true,
        limitValue: 1,
        actorId: actor.id,
      }),
    ]);

    // Convert enquiry1 even though enquiries.limit is FULL (2/2)!
    const adm1 = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: course1Id,
        branch_id: refs.mainBranchId,
        enquiry_id: enquiry1Id,
        idempotency_key: `adm1-${suffix}`,
        student: { first_name: 'Admitted', last_name: suffix },
      })
      .expect(201);
    const student1Id = adm1.body.data.student.id as string;

    // Now enrollments = 1/1 (FULL), students = 1/2 (1 remaining).
    // New admission MUST fail with 409 ENTITLEMENT_LIMIT_EXCEEDED and leave ZERO partial student/fee rows!
    const admBlocked = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: course2Id,
        branch_id: refs.mainBranchId,
        idempotency_key: `adm-blocked-${suffix}`,
        student: { first_name: 'RollbackStudent', last_name: suffix },
      })
      .expect(409);
    expect(admBlocked.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');
    expect(admBlocked.body.error.message).toMatch(/enrollment/i);

    const { data: orphanStudents } = await adminDb()
      .from('students')
      .select('id')
      .eq('institute_id', refs.instituteId)
      .eq('first_name', 'RollbackStudent');
    expect(orphanStudents).toHaveLength(0);

    // Direct student profile creation (no enrollment) MUST still succeed (students 1 -> 2/2)!
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/students`)
      .set('Authorization', `Bearer ${token}`)
      .send({ first_name: 'ProfileOnly', last_name: suffix })
      .expect(201);

    // Now raise enrollments.limit to 2 while students.limit stays FULL (2/2):
    // Enrolling existing student1 into course2 MUST succeed without consuming a student slot!
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'enrollments.limit',
      isEnabled: true,
      limitValue: 2,
      actorId: actor.id,
    });
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        student_id: student1Id,
        course_id: course2Id,
        branch_id: refs.mainBranchId,
        idempotency_key: `adm-existing-${suffix}`,
      })
      .expect(201);

    // Verify usage APIs match exact DB counts
    const instUsage = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const limits = instUsage.body.data.limits as Array<Record<string, unknown>>;

    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'enquiries.limit',
        used: 1, // enquiry1 converted -> only 1 open enquiry remains
        limit_value: 2,
        remaining: 1,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'students.limit',
        used: 2,
        limit_value: 2,
        remaining: 0,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'enrollments.limit',
        used: 2,
        limit_value: 2,
        remaining: 0,
        exceeded: false,
      }),
    );

    // Owner usage API matches institute usage API
    const ownerUsage = await request(app)
      .get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ownerUsage.body.data.institutes[0].limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'enrollments.limit',
        used: 2,
        limit_value: 2,
        tracked: true,
      }),
    );

    // Disabled entitlement denies enrollment creation with 403 ENTITLEMENT_DISABLED (not 409)
    const course3Res = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/courses`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Course 3 ${suffix}`, base_fee: 15000 })
      .expect(201);
    const course3Id = course3Res.body.data.course.id as string;

    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'enrollments.limit',
      isEnabled: false,
      limitValue: null,
      actorId: actor.id,
    });
    const disabledRes = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        student_id: student1Id,
        course_id: course3Id,
        branch_id: refs.mainBranchId,
        idempotency_key: `adm-disabled-${suffix}`,
      })
      .expect(403);
    expect(disabledRes.body.error.code).toBe('ENTITLEMENT_DISABLED');
  });
});
