import { createClient } from '@supabase/supabase-js';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import {
  INSTITUTE_JWT_AUDIENCE,
  INSTITUTE_JWT_ISSUER,
} from '../src/middleware/institute-auth.middleware.js';
import {
  createPlatformAuthRouter,
  createPlatformAuthService,
  type PlatformOnboardingNotice,
} from '../src/modules/auth/platform/index.js';
import { signJwt } from '../src/utils/jwt.js';
import { computeTotpCode } from '../src/utils/totp.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('platform plans, features & entitlements (live Supabase integration)', () => {
  const notices: PlatformOnboardingNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdRoleIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdFeatureIds: string[] = [];

  const authService = createPlatformAuthService({
    sendOnboarding: (notice) => {
      notices.push(notice);
    },
  });

  const app = createApp({
    platformAuthRouter: createPlatformAuthRouter({
      sendOnboarding: (notice) => {
        notices.push(notice);
      },
      rateLimitEnabled: false,
    }),
  });

  const provisionAndAuthenticateAdmin = async (
    email: string,
    roleIds: string[],
  ): Promise<{ authId: string; accessToken: string }> => {
    const provisioned = await authService.provisionAccount({
      first_name: 'Plan',
      last_name: 'Admin',
      email,
      phone: null,
      role_ids: roleIds,
    });
    createdAuthIds.push(provisioned.account.id);

    const token = [...notices].reverse().find((n) => n.authId === provisioned.account.id)!.token;
    const onboard = await request(app)
      .post('/v1/auth/platform/onboarding/complete')
      .send({ token, password: 'PlanAdminPass123!' })
      .expect(200);

    const code = computeTotpCode(
      onboard.body.data.secret as string,
      Math.floor(Date.now() / 30000),
    );
    const confirm = await request(app)
      .post('/v1/auth/platform/mfa/enroll/confirm')
      .send({
        mfa_enroll_token: onboard.body.data.mfa_enroll_token,
        code,
      })
      .expect(200);

    return {
      authId: provisioned.account.id,
      accessToken: confirm.body.data.access_token as string,
    };
  };

  afterAll(async () => {
    if (createdPlanIds.length > 0) {
      await adminDb()
        .from('platform_plans')
        .update({ status: 'archived' })
        .in('id', createdPlanIds);
    }
    if (createdFeatureIds.length > 0) {
      await adminDb().from('platform_features').delete().in('id', createdFeatureIds);
    }
    if (createdAuthIds.length > 0) {
      await adminDb().from('platform_auth_roles').delete().in('auth_id', createdAuthIds);
      await adminDb().from('platform_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    }
    if (createdRoleIds.length > 0) {
      await adminDb().from('platform_roles').delete().in('id', createdRoleIds);
    }
  }, 30_000);

  it('verifies seeded features/permission, RBAC enforcement, version immutability, public catalog isolation, and RLS', async () => {
    const suffix = Date.now();

    // 1. Verify plans.manage permission and seeded baseline feature keys exist
    const [{ data: perms }, { data: seededFeatures }, { data: supportRole }] = await Promise.all([
      adminDb().from('platform_permissions').select('id, key'),
      adminDb().from('platform_features').select('id, key, feature_type, unit, status'),
      adminDb().from('platform_roles').select('id').eq('system_key', 'support').single(),
    ]);

    const plansManagePerm = (perms ?? []).find((p) => p.key === 'plans.manage');
    expect(plansManagePerm).toBeDefined();

    const featureKeys = (seededFeatures ?? []).map((f) => f.key);
    expect(featureKeys).toEqual(
      expect.arrayContaining([
        'institutes.limit',
        'branches.limit',
        'students.limit',
        'employees.limit',
        'academic.enabled',
        'fees.enabled',
        'student_portal.enabled',
        'website.enabled',
        'website.custom_domain',
      ]),
    );

    const institutesLimitFeature = seededFeatures!.find((f) => f.key === 'institutes.limit')!;
    const branchesLimitFeature = seededFeatures!.find((f) => f.key === 'branches.limit')!;
    const studentsLimitFeature = seededFeatures!.find((f) => f.key === 'students.limit')!;
    const academicFeature = seededFeatures!.find((f) => f.key === 'academic.enabled')!;

    // 2. Create an ephemeral custom role holding plans.manage + authenticate both privileged and non-privileged staff
    const { data: planManagerRole } = await adminDb()
      .from('platform_roles')
      .insert({
        name: `Plan Manager ${suffix}`,
        description: 'Ephemeral test role for plans.manage',
        status: 'active',
      })
      .select('id')
      .single();
    createdRoleIds.push(planManagerRole!.id);

    await adminDb().from('platform_role_permissions').insert({
      role_id: planManagerRole!.id,
      permission_id: plansManagePerm!.id,
    });

    const [adminSession, supportSession] = await Promise.all([
      provisionAndAuthenticateAdmin(`plan.mgr.${suffix}@example.com`, [planManagerRole!.id]),
      provisionAndAuthenticateAdmin(`plan.support.${suffix}@example.com`, [supportRole!.id]),
    ]);

    // Support user without plans.manage is denied
    await request(app)
      .post('/v1/platform/plans')
      .set('Authorization', `Bearer ${supportSession.accessToken}`)
      .send({ code: `denied_${suffix}`, name: 'Denied Plan' })
      .expect(403);

    // 3. Create custom boolean & limit features
    const customFeatRes = await request(app)
      .post('/v1/platform/features')
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        key: `custom.test_cap_${suffix}`,
        name: 'Custom Test Capability',
        description: 'Temporary test feature',
        feature_type: 'limit',
        unit: 'items',
      })
      .expect(201);
    const customFeatureId = customFeatRes.body.data.feature.id as string;
    createdFeatureIds.push(customFeatureId);

    // 4. Create plan & draft v1 (monthly)
    const planCode = `test_plan_${suffix}`;
    const createPlanRes = await request(app)
      .post('/v1/platform/plans')
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        code: planCode,
        name: `Test Commercial Plan ${suffix}`,
        description: 'Ephemeral test plan',
        sort_order: 99,
      })
      .expect(201);
    const planId = createPlanRes.body.data.plan.id as string;
    createdPlanIds.push(planId);

    // Invalid boolean entitlement with numeric limit_value is rejected
    await request(app)
      .post(`/v1/platform/plans/${planId}/versions`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        billing_interval: 'monthly',
        price: 1999,
        currency: 'INR',
        trial_days: 14,
        entitlements: [{ feature_id: academicFeature.id, is_enabled: true, limit_value: 5 }],
      })
      .expect(400);

    // Valid draft v1 with boolean + finite limit + unlimited (null) limit
    const v1Res = await request(app)
      .post(`/v1/platform/plans/${planId}/versions`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        billing_interval: 'monthly',
        price: 1999,
        currency: 'INR',
        trial_days: 14,
        effective_from: new Date(Date.now() - 60_000).toISOString(),
        entitlements: [
          { feature_id: institutesLimitFeature.id, is_enabled: true, limit_value: 1 },
          { feature_id: branchesLimitFeature.id, is_enabled: true, limit_value: 3 },
          { feature_id: studentsLimitFeature.id, is_enabled: true, limit_value: null },
          { feature_id: academicFeature.id, is_enabled: true, limit_value: null },
        ],
      })
      .expect(201);
    const v1Id = v1Res.body.data.version.id as string;
    expect(v1Res.body.data.version.version_number).toBe(1);
    expect(v1Res.body.data.version.status).toBe('draft');

    // Draft plan is NOT exposed on public /v1/plans
    await request(app).get(`/v1/plans/${planCode}`).expect(404);

    // Draft version terms & entitlements can be updated
    await request(app)
      .patch(`/v1/platform/plans/${planId}/versions/${v1Id}`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({ price: 2499 })
      .expect(200);

    await request(app)
      .put(`/v1/platform/plans/${planId}/versions/${v1Id}/entitlements`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        entitlements: [
          { feature_id: institutesLimitFeature.id, is_enabled: true, limit_value: 2 },
          { feature_id: branchesLimitFeature.id, is_enabled: true, limit_value: 5 },
          { feature_id: studentsLimitFeature.id, is_enabled: true, limit_value: null },
          { feature_id: academicFeature.id, is_enabled: true, limit_value: null },
        ],
      })
      .expect(200);

    // 5. Publish v1 -> becomes visible on public /v1/plans and becomes immutable
    const pubV1Res = await request(app)
      .post(`/v1/platform/plans/${planId}/versions/${v1Id}/publish`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({})
      .expect(200);
    expect(pubV1Res.body.data.version.status).toBe('published');
    expect(pubV1Res.body.data.version.price).toBe('2499.00');

    const publicGetV1 = await request(app).get(`/v1/plans/${planCode}`).expect(200);
    expect(publicGetV1.body.data.plan.versions).toHaveLength(1);
    expect(publicGetV1.body.data.plan.versions[0].price).toBe('2499.00');
    expect(publicGetV1.body.data.plan.versions[0].created_by).toBeUndefined();
    expect(publicGetV1.body.data.plan.versions[0].entitlements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ feature_key: 'institutes.limit', limit_value: 2 }),
        expect.objectContaining({ feature_key: 'students.limit', limit_value: null }),
      ]),
    );

    // Published version commercial terms & entitlements cannot be overwritten
    const mutatePubVersion = await request(app)
      .patch(`/v1/platform/plans/${planId}/versions/${v1Id}`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({ price: 999 });
    expect(mutatePubVersion.status).toBe(409);
    expect(mutatePubVersion.body.error.code).toBe('VERSION_IMMUTABLE');

    const mutatePubEnt = await request(app)
      .put(`/v1/platform/plans/${planId}/versions/${v1Id}/entitlements`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({ entitlements: [] });
    expect(mutatePubEnt.status).toBe(409);
    expect(mutatePubEnt.body.error.code).toBe('ENTITLEMENTS_IMMUTABLE');

    // 6. Create & publish v2 (retiring v1), verify public API shows v2 while admin history preserves both
    const v2Res = await request(app)
      .post(`/v1/platform/plans/${planId}/versions`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        billing_interval: 'monthly',
        price: 2999,
        currency: 'INR',
        trial_days: 7,
        effective_from: new Date(Date.now() - 30_000).toISOString(),
        entitlements: [{ feature_id: institutesLimitFeature.id, is_enabled: true, limit_value: 5 }],
      })
      .expect(201);
    const v2Id = v2Res.body.data.version.id as string;
    expect(v2Res.body.data.version.version_number).toBe(2);

    await request(app)
      .post(`/v1/platform/plans/${planId}/versions/${v2Id}/publish`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({ retire_previous: true })
      .expect(200);

    const publicListRes = await request(app).get('/v1/plans').expect(200);
    const publicMatch = (publicListRes.body.data.plans as Array<{ code: string; versions: Array<{ version_number: number; price: string }> }>).find(
      (p) => p.code === planCode,
    );
    expect(publicMatch).toBeDefined();
    expect(publicMatch!.versions).toHaveLength(1);
    expect(publicMatch!.versions[0]!.version_number).toBe(2);
    expect(publicMatch!.versions[0]!.price).toBe('2999.00');

    const adminDetailRes = await request(app)
      .get(`/v1/platform/plans/${planId}`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .expect(200);
    expect(adminDetailRes.body.data.plan.versions).toHaveLength(2);
    const v1History = adminDetailRes.body.data.plan.versions.find(
      (v: { id: string }) => v.id === v1Id,
    );
    expect(v1History.status).toBe('retired');
    expect(v1History.price).toBe('2499.00');

    // 7. Archiving/retiring v2 removes it from public catalog
    await request(app)
      .post(`/v1/platform/plans/${planId}/versions/${v2Id}/archive`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .expect(200);

    await request(app).get(`/v1/plans/${planCode}`).expect(404);

    // 8. Archive test plan so it stays cleanly out of any active catalog
    await request(app)
      .patch(`/v1/platform/plans/${planId}`)
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({ status: 'archived' })
      .expect(200);

    // 9. Boundary & RLS isolation: anon and institute JWTs have zero direct DB access
    const anonClient = createClient(env.SUPABASE_URL!, env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: anonErr } = await anonClient.from('platform_plans').select('id').limit(1);
    expect(anonErr).not.toBeNull();

    const forgedInstJwt = signJwt(
      {
        sub: adminSession.authId,
        role: 'authenticated',
        aud: INSTITUTE_JWT_AUDIENCE,
        iss: INSTITUTE_JWT_ISSUER,
        session_id: adminSession.authId,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 300,
        app_metadata: { actor_type: 'institute' },
      },
      env.SUPABASE_JWT_SECRET!,
    );
    const { data: instLeakedPlans } = await userDb(forgedInstJwt)
      .from('platform_plans')
      .select('id')
      .limit(5);
    expect(instLeakedPlans ?? []).toEqual([]);
  }, 60_000);

  it('serves the public catalog when the active plan catalog is large', async () => {
    const suffix = `${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
    const rows = Array.from({ length: 160 }, (_, index) => ({
      code: `be07_scale_${suffix}_${index}`,
      name: `BE07 Scale Fixture ${index}`,
      description: null,
      sort_order: 10_000 + index,
      status: 'active',
    }));
    const { data, error } = await adminDb()
      .from('platform_plans')
      .insert(rows)
      .select('id');
    if (error) throw error;
    createdPlanIds.push(...(data ?? []).map((plan) => plan.id));

    const response = await request(app).get('/v1/plans').expect(200);
    expect(response.body.data.plans).toBeInstanceOf(Array);
    expect(response.body.data.plans.length).toBeGreaterThan(0);
  }, 30_000);
});
