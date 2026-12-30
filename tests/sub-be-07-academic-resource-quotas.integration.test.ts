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
      reason: `SUB-BE-07 fixture override for ${params.featureKey}`,
      created_by: params.actorId,
    },
    { onConflict: 'subscription_id,feature_id' },
  );
  if (error) throw error;
};

describeLive('SUB-BE-07 academic resource quota enforcement (local Supabase)', () => {
  it('configures approved academic resource limits across all four published plans', async () => {
    const expected: Record<string, Record<string, number | null>> = {
      trial: {
        'academic_sessions.limit': 10,
        'courses.limit': 3,
        'subjects.limit': 3,
        'batches.limit': 1,
        'classrooms.limit': 1,
        'assignments.limit': 5,
        'examinations.limit': 1,
      },
      starter: {
        'academic_sessions.limit': 20,
        'courses.limit': null,
        'subjects.limit': null,
        'batches.limit': 10,
        'classrooms.limit': 10,
        'assignments.limit': null,
        'examinations.limit': null,
      },
      growth: {
        'academic_sessions.limit': 30,
        'courses.limit': null,
        'subjects.limit': null,
        'batches.limit': null,
        'classrooms.limit': null,
        'assignments.limit': null,
        'examinations.limit': null,
      },
      professional: {
        'academic_sessions.limit': 40,
        'courses.limit': null,
        'subjects.limit': null,
        'batches.limit': null,
        'classrooms.limit': null,
        'assignments.limit': null,
        'examinations.limit': null,
      },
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

      if (planCode === 'trial') {
        expect(version.price).toBe(0);
        expect(version.trial_days).toBe(30);
      }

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

  it('enforces all 7 academic quotas atomically under concurrency and reports accurate usage', async () => {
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
    const email = `sub-be-07.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Academic',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Academic Institute ${suffix}`,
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

    // Set finite override of 1 on academic_sessions and verify concurrency + usage
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'academic_sessions.limit',
      isEnabled: true,
      limitValue: 1,
      actorId: actor.id,
    });

    const [ses1, ses2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `2026-27 A ${suffix}`, start_date: '2026-04-01', end_date: '2027-03-31' }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `2026-27 B ${suffix}`, start_date: '2027-04-01', end_date: '2028-03-31' }),
    ]);
    expect([ses1.status, ses2.status].sort((a, b) => a - b)).toEqual([201, 403]);
    expect((ses1.status === 403 ? ses1 : ses2).body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');
    const sesWinId = (ses1.status === 201 ? ses1 : ses2).body.data.session.id as string;

    // Courses (trial limit = 3): 2 created, then race 2 more -> [201, 403]
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/courses`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Course 1 ${suffix}`, base_fee: 10000 })
      .expect(201);
    const c2 = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/courses`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Course 2 ${suffix}`, base_fee: 12000 })
      .expect(201);
    const course2Id = c2.body.data.course.id as string;

    const [cRace1, cRace2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/courses`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Course 3A ${suffix}`, base_fee: 15000 }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/courses`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Course 3B ${suffix}`, base_fee: 15000 }),
    ]);
    expect([cRace1.status, cRace2.status].sort((a, b) => a - b)).toEqual([201, 403]);
    expect((cRace1.status === 403 ? cRace1 : cRace2).body.error.code).toBe(
      'ENTITLEMENT_LIMIT_EXCEEDED',
    );

    // Status-neutral course edit succeeds at full capacity
    await request(app)
      .patch(`/v1/institutes/${refs.instituteId}/courses/${course2Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ description: 'Updated at capacity' })
      .expect(200);

    // Unlimited override allows 4th course
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'courses.limit',
      isEnabled: true,
      limitValue: null,
      actorId: actor.id,
    });
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/courses`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Course 4 Unlimited ${suffix}`, base_fee: 20000 })
      .expect(201);

    // Subjects (trial limit = 3): 2 created, then race 2 more -> [201, 403]
    const sub1Res = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/subjects`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Physics ${suffix}` })
      .expect(201);
    const sub1Id = sub1Res.body.data.subject.id as string;
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/subjects`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Chemistry ${suffix}` })
      .expect(201);

    // Associating same subject to a course must NOT consume extra subject quota
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/courses/${course2Id}/subjects`)
      .set('Authorization', `Bearer ${token}`)
      .send({ subject_id: sub1Id })
      .expect(201);

    const [sRace1, sRace2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/subjects`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Maths ${suffix}` }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/subjects`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Biology ${suffix}` }),
    ]);
    expect([sRace1.status, sRace2.status].sort((a, b) => a - b)).toEqual([201, 403]);

    // Batches (trial limit = 1): concurrent race -> [201, 403]
    const [bRace1, bRace2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/batches`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          branch_id: refs.mainBranchId,
          course_id: course2Id,
          session_id: sesWinId,
          name: `Batch A ${suffix}`,
          capacity: 30,
        }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/batches`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          branch_id: refs.mainBranchId,
          course_id: course2Id,
          session_id: sesWinId,
          name: `Batch B ${suffix}`,
          capacity: 30,
        }),
    ]);
    expect([bRace1.status, bRace2.status].sort((a, b) => a - b)).toEqual([201, 403]);

    // Classrooms (trial limit = 1): concurrent race -> [201, 403]
    const [clRace1, clRace2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/classrooms`)
        .set('Authorization', `Bearer ${token}`)
        .send({ branch_id: refs.mainBranchId, name: `Room 101 ${suffix}`, capacity: 40 }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/classrooms`)
        .set('Authorization', `Bearer ${token}`)
        .send({ branch_id: refs.mainBranchId, name: `Room 102 ${suffix}`, capacity: 40 }),
    ]);
    expect([clRace1.status, clRace2.status].sort((a, b) => a - b)).toEqual([201, 403]);

    // Assignments (override limit = 1): concurrent DB draft insert race -> exactly 1 succeeds
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'assignments.limit',
      isEnabled: true,
      limitValue: 1,
      actorId: actor.id,
    });
    const [aRace1, aRace2] = await Promise.all([
      adminDb().from('academic_assignments').insert({
        institute_id: refs.instituteId,
        subject_id: sub1Id,
        title: `Assignment A ${suffix}`,
        submission_mode: 'online',
        status: 'draft',
        created_by: refs.ownerMemberId,
      }),
      adminDb().from('academic_assignments').insert({
        institute_id: refs.instituteId,
        subject_id: sub1Id,
        title: `Assignment B ${suffix}`,
        submission_mode: 'online',
        status: 'draft',
        created_by: refs.ownerMemberId,
      }),
    ]);
    expect([aRace1.error, aRace2.error].filter(Boolean)).toHaveLength(1);
    expect([aRace1.error, aRace2.error].find(Boolean)!.message).toContain(
      'ENTITLEMENT_LIMIT_EXCEEDED',
    );

    // Examinations (trial limit = 1): concurrent DB draft insert race -> exactly 1 succeeds
    const [eRace1, eRace2] = await Promise.all([
      adminDb().from('academic_exams').insert({
        institute_id: refs.instituteId,
        name: `Exam A ${suffix}`,
        exam_type: 'unit_test',
        start_date: '2026-06-01',
        end_date: '2026-06-02',
        status: 'draft',
        created_by: refs.ownerMemberId,
      }),
      adminDb().from('academic_exams').insert({
        institute_id: refs.instituteId,
        name: `Exam B ${suffix}`,
        exam_type: 'unit_test',
        start_date: '2026-07-01',
        end_date: '2026-07-02',
        status: 'draft',
        created_by: refs.ownerMemberId,
      }),
    ]);
    expect([eRace1.error, eRace2.error].filter(Boolean)).toHaveLength(1);
    expect([eRace1.error, eRace2.error].find(Boolean)!.message).toContain(
      'ENTITLEMENT_LIMIT_EXCEEDED',
    );

    // Verify GET /v1/institutes/:instituteId/usage matches exact DB counts
    const instUsage = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const limits = instUsage.body.data.limits as Array<Record<string, unknown>>;

    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'academic_sessions.limit',
        used: 1,
        limit_value: 1,
        remaining: 0,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'courses.limit',
        used: 4,
        limit_value: null,
        unlimited: true,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'subjects.limit',
        used: 3,
        limit_value: 3,
        remaining: 0,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'batches.limit',
        used: 1,
        limit_value: 1,
        remaining: 0,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'classrooms.limit',
        used: 1,
        limit_value: 1,
        remaining: 0,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'assignments.limit',
        used: 1,
        limit_value: 1,
        remaining: 0,
        exceeded: false,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'examinations.limit',
        used: 1,
        limit_value: 1,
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
        feature_key: 'batches.limit',
        used: 1,
        limit_value: 1,
        tracked: true,
      }),
    );
  });
});
