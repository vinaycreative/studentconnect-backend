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
import { resolveEffectiveEntitlements } from '../src/modules/platform/subscriptions/subscriptions.repository.js';
import type { PlatformSubscription, PlatformSubscriptionOverride } from '../src/modules/platform/subscriptions/subscriptions.types.js';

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
      for (let offset = 0; offset < createdPlanIds.length; offset += 100) {
        const archived = await adminDb()
          .from('platform_plans')
          .update({ status: 'archived' })
          .in('id', createdPlanIds.slice(offset, offset + 100));
        if (archived.error) throw archived.error;
      }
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

  it('serves the approved annual commercial catalog in deterministic order and preserves the trial', async () => {
    const response = await request(app).get('/v1/plans').expect(200);
    const plans = response.body.data.plans as Array<{
      code: string;
      name: string;
      versions: Array<{
        price: string;
        currency: string;
        price_includes_gst: boolean;
        plan_type: string;
        billing_interval: string;
        trial_days: number;
        entitlements: Array<{ feature_key: string; is_enabled: boolean; limit_value: number | null }>;
      }>;
    }>;
    const commercial = plans.filter((plan) => ['starter', 'growth', 'professional'].includes(plan.code));

    expect(commercial.map((plan) => plan.code)).toEqual(['starter', 'growth', 'professional']);
    expect(commercial.map((plan) => plan.name)).toEqual(['Starter', 'Growth', 'Professional']);
    expect(commercial.map((plan) => plan.versions[0])).toEqual([
      expect.objectContaining({ price: '14999.00', currency: 'INR', price_includes_gst: false, billing_interval: 'annual', trial_days: 0 }),
      expect.objectContaining({ price: '29999.00', currency: 'INR', price_includes_gst: false, billing_interval: 'annual', trial_days: 0 }),
      expect.objectContaining({ price: '59999.00', currency: 'INR', price_includes_gst: false, billing_interval: 'annual', trial_days: 0 }),
    ]);
    expect(commercial.every((plan) => plan.versions.length === 1)).toBe(true);
    const starterLookup = await request(app).get('/v1/plans/starter').expect(200);
    expect(starterLookup.body.data.plan.versions[0]).toEqual(expect.objectContaining({
      price: '14999.00',
      currency: 'INR',
      price_includes_gst: false,
      billing_interval: 'annual',
      trial_days: 0,
    }));
    await request(app).get('/v1/plans/unknown-commercial-plan').expect(404);

    const trial = plans.find((plan) => plan.code === 'trial');
    expect(trial).toBeDefined();
    expect(trial!.name).toBe('30-Day Free Trial');
    expect(trial!.versions[0]).toEqual(expect.objectContaining({
      plan_type: 'trial',
      billing_interval: 'trial',
      price: '0.00',
      trial_days: 30,
    }));
    const trialEntitlements = new Map(trial!.versions[0]!.entitlements.map((item) => [item.feature_key, item]));
    expect(trialEntitlements.get('institutes.limit')).toMatchObject({ is_enabled: true, limit_value: 1 });
    expect(trialEntitlements.get('branches.limit')).toMatchObject({ is_enabled: true, limit_value: 1 });
    expect(trialEntitlements.get('students.limit')).toMatchObject({ is_enabled: true, limit_value: 100 });
    expect(trialEntitlements.get('employees.limit')).toMatchObject({ is_enabled: true, limit_value: 3 });
    for (const key of ['academic.enabled', 'fees.enabled', 'student_portal.enabled', 'website.enabled', 'website.custom_domain']) {
      expect(trialEntitlements.get(key)).toMatchObject({ is_enabled: true, limit_value: null });
    }
    expect(trialEntitlements.has('communication.email.monthly_allowance')).toBe(false);
    expect(trialEntitlements.get('communication.sms.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });
    expect(trialEntitlements.get('communication.whatsapp.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });
    const trialLookup = await request(app).get('/v1/plans/trial').expect(200);
    expect(trialLookup.body.data.plan.versions[0]).toEqual(expect.objectContaining({ plan_type: 'trial', billing_interval: 'trial', trial_days: 30 }));
    const monthlyResponse = await request(app).get('/v1/plans?billing_interval=monthly').expect(200);
    expect(monthlyResponse.body.data.plans).toEqual([]);
    const annualResponse = await request(app).get('/v1/plans?billing_interval=annual').expect(200);
    expect((annualResponse.body.data.plans as Array<{ code: string }>).some((plan) => plan.code === 'trial')).toBe(false);
  }, 30_000);

  it('resolves shared Boolean access for all current approved plans without changing allowance or override semantics', async () => {
    const response = await request(app).get('/v1/plans').expect(200);
    const plans = response.body.data.plans as Array<{
      code: string;
      versions: Array<{
        id: string;
        entitlements: Array<{ feature_key: string; feature_type: string; entitlement_scope: string; is_enabled: boolean; limit_value: number | null }>;
      }>;
    }>;
    const expectedCodes = ['trial', 'starter', 'growth', 'professional'];
    expect(plans.map((plan) => plan.code).sort()).toEqual([...expectedCodes].sort());

    const expectedBooleans = [
      'academic.enabled',
      'fees.enabled',
      'student_portal.enabled',
      'website.enabled',
      'website.custom_domain',
      'communication.email.enabled',
      'communication.email.institute_provider',
      'communication.email.managed_provider',
      'communication.sms.enabled',
      'communication.sms.institute_provider',
      'communication.sms.managed_provider',
      'communication.whatsapp.enabled',
      'communication.whatsapp.institute_provider',
      'communication.whatsapp.managed_provider',
      'communication.prepaid_credits.enabled',
    ];
    const expectedLimits: Record<string, Record<string, number>> = {
      trial: { 'institutes.limit': 1, 'branches.limit': 1, 'students.limit': 100, 'employees.limit': 3 },
      starter: { 'institutes.limit': 1, 'branches.limit': 1, 'students.limit': 200, 'employees.limit': 5 },
      growth: { 'institutes.limit': 1, 'branches.limit': 2, 'students.limit': 400, 'employees.limit': 10 },
      professional: { 'institutes.limit': 1, 'branches.limit': 3, 'students.limit': 500, 'employees.limit': 20 },
    };
    const expectedMonthlyEmail: Record<string, number> = { starter: 500, growth: 1000, professional: 2000 };

    let trialEntitlements: Awaited<ReturnType<typeof resolveEffectiveEntitlements>> | undefined;
    for (const plan of plans) {
      const version = plan.versions[0]!;
      const entitlementByKey = new Map(version.entitlements.map((item) => [item.feature_key, item]));
      const enabledBooleanKeys = version.entitlements
        .filter((item) => item.feature_type === 'boolean' && item.is_enabled)
        .map((item) => item.feature_key)
        .sort();
      expect(enabledBooleanKeys).toEqual([...expectedBooleans].sort());
      expect(version.entitlements.filter((item) => item.feature_type === 'boolean').every((item) => item.entitlement_scope === 'owner' && item.limit_value === null)).toBe(true);
      for (const [key, limit] of Object.entries(expectedLimits[plan.code]!)) {
        expect(entitlementByKey.get(key)).toMatchObject({ feature_type: 'limit', is_enabled: true, limit_value: limit });
        expect(entitlementByKey.get(key)?.entitlement_scope).toBe(key === 'institutes.limit' ? 'owner' : 'institute');
      }
      expect(entitlementByKey.get('communication.sms.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });
      expect(entitlementByKey.get('communication.whatsapp.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });
      expect(entitlementByKey.get('communication.sms.monthly_allowance')?.entitlement_scope).toBe('institute');
      expect(entitlementByKey.get('communication.whatsapp.monthly_allowance')?.entitlement_scope).toBe('institute');
      if (plan.code === 'trial') {
        expect(entitlementByKey.has('communication.email.monthly_allowance')).toBe(false);
      } else {
        expect(entitlementByKey.get('communication.email.monthly_allowance')).toMatchObject({
          is_enabled: true,
          limit_value: expectedMonthlyEmail[plan.code],
        });
      }

      const resolved = await resolveEffectiveEntitlements({
        plan_version_id: version.id,
        effective_status: 'active',
      } as PlatformSubscription, []);
      for (const key of expectedBooleans) {
        expect(resolved.find((item) => item.feature_key === key)).toMatchObject({ is_enabled: true, source: 'plan' });
      }
      expect(resolved.find((item) => item.feature_key === 'communication.sms.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });
      expect(resolved.find((item) => item.feature_key === 'communication.whatsapp.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });
      if (plan.code === 'trial') trialEntitlements = resolved;
    }

    const trialEmailAllowance = trialEntitlements!.find((item) => item.feature_key === 'communication.email.monthly_allowance');
    expect(trialEmailAllowance).toMatchObject({ is_enabled: false, limit_value: null, source: 'default_disabled' });

    const trialWebsite = trialEntitlements!.find((item) => item.feature_key === 'website.enabled')!;
    const explicitDisable = await resolveEffectiveEntitlements(
      { plan_version_id: plans.find((plan) => plan.code === 'trial')!.versions[0]!.id, effective_status: 'active' } as PlatformSubscription,
      [{ feature_id: trialWebsite.feature_id, is_enabled: false, limit_value: null } as PlatformSubscriptionOverride],
    );
    expect(explicitDisable.find((item) => item.feature_key === 'website.enabled')).toMatchObject({ is_enabled: false, source: 'override' });

    for (const state of ['expired', 'scheduled'] as const) {
      const inactive = await resolveEffectiveEntitlements({
        plan_version_id: plans.find((plan) => plan.code === 'trial')!.versions[0]!.id,
        effective_status: state,
      } as PlatformSubscription, []);
      expect(inactive.every((item) => !item.is_enabled && item.source === 'default_disabled')).toBe(true);
    }
    const unsubscribed = await resolveEffectiveEntitlements(null, []);
    expect(unsubscribed.every((item) => !item.is_enabled && item.source === 'default_disabled')).toBe(true);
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

    // Monthly terms remain manageable internally but are not public offerings.
    await request(app).get(`/v1/plans/${planCode}`).expect(404);
    const monthlyPublicList = await request(app).get('/v1/plans?billing_interval=monthly').expect(200);
    expect(monthlyPublicList.body.data.plans).toEqual([]);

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

    // Publishing a monthly version remains an admin operation and does not expose it publicly.
    await request(app).get('/v1/plans').expect(200).then((response) => {
      expect((response.body.data.plans as Array<{ code: string }>).some((plan) => plan.code === planCode)).toBe(false);
    });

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
    const codePrefix = 'be07_scale_page_fixture_';
    const rows = Array.from({ length: 1_100 }, (_, index) => ({
      code: `${codePrefix}${index}`,
      name: `BE07 Scale Fixture ${index}`,
      description: null,
      sort_order: 10_000 + index,
      status: 'active',
    }));
    const existing: Array<{ id: string; code: string }> = [];
    for (let offset = 0; ; offset += 500) {
      const result = await adminDb()
        .from('platform_plans')
        .select('id, code')
        .like('code', `${codePrefix}%`)
        .order('code')
        .range(offset, offset + 499);
      if (result.error) throw result.error;
      existing.push(...(result.data ?? []));
      if ((result.data ?? []).length < 500) break;
    }
    const existingByCode = new Map(existing.map((plan) => [plan.code, plan.id]));
    const newRows = rows.filter((row) => !existingByCode.has(row.code));
    const data: Array<{ id: string; code: string }> = [];
    for (let offset = 0; offset < newRows.length; offset += 500) {
      const result = await adminDb()
        .from('platform_plans')
        .insert(newRows.slice(offset, offset + 500))
        .select('id, code');
      if (result.error) throw result.error;
      data.push(...(result.data ?? []));
    }
    const fixtureIds = rows.map((row) => existingByCode.get(row.code) ?? data.find((plan) => plan.code === row.code)?.id);
    if (fixtureIds.some((id) => !id)) throw new Error('Incomplete platform catalog scale fixture');
    const allFixtureIds = fixtureIds as string[];
    createdPlanIds.push(...allFixtureIds);

    const { data: platformActor, error: actorError } = await adminDb().from('platform_auth').select('id').limit(1).single();
    if (actorError || !platformActor) throw actorError ?? new Error('Platform actor missing for public catalog scale fixtures');
    const existingVersions: Array<{ plan_id: string; version_number: number; billing_interval: string }> = [];
    for (let offset = 0; offset < allFixtureIds.length; offset += 100) {
      const result = await adminDb()
        .from('platform_plan_versions')
        .select('plan_id,version_number,billing_interval')
        .in('plan_id', allFixtureIds.slice(offset, offset + 100));
      if (result.error) throw result.error;
      existingVersions.push(...(result.data ?? []));
    }
    const annualPlanIds = new Set(existingVersions
      .filter((version) => version.billing_interval === 'annual')
      .map((version) => version.plan_id));
    const annualVersionNumbers = new Map<string, number>();
    for (const version of existingVersions) {
      if (version.billing_interval === 'annual') {
        annualVersionNumbers.set(version.plan_id, Math.max(annualVersionNumbers.get(version.plan_id) ?? 0, version.version_number));
      }
    }
    const effectiveFrom = new Date(Date.now() - 60_000).toISOString();
    const versions = allFixtureIds.filter((id) => !annualPlanIds.has(id)).map((id) => ({
      plan_id: id,
      version_number: (annualVersionNumbers.get(id) ?? 0) + 1,
      billing_interval: 'annual',
      price: 100,
      currency: 'INR',
      trial_days: 0,
      effective_from: effectiveFrom,
      status: 'published',
      created_by: platformActor.id,
    }));
    for (let offset = 0; offset < versions.length; offset += 500) {
      const result = await adminDb().from('platform_plan_versions').insert(versions.slice(offset, offset + 500));
      if (result.error) throw result.error;
    }
    for (let offset = 0; offset < allFixtureIds.length; offset += 100) {
      const result = await adminDb().from('platform_plans').update({ status: 'active' }).in('id', allFixtureIds.slice(offset, offset + 100));
      if (result.error) throw result.error;
    }

    const response = await request(app).get('/v1/plans').expect(200);
    expect(response.body.data.plans).toBeInstanceOf(Array);
    const codes = new Set((response.body.data.plans as Array<{ code: string }>).map((plan) => plan.code));
    expect(rows.every((row) => !codes.has(row.code))).toBe(true);
    expect([...codes].every((code) => ['trial', 'starter', 'growth', 'professional'].includes(code))).toBe(true);
    const publicPlans = response.body.data.plans as Array<{ code: string; versions: Array<{ plan_type: string; billing_interval: string }> }>;
    expect(publicPlans.filter((plan) => plan.code !== 'trial').every((plan) =>
      plan.versions.every((version) => version.plan_type === 'paid' && version.billing_interval === 'annual'),
    )).toBe(true);
    expect(publicPlans.find((plan) => plan.code === 'trial')?.versions[0]).toMatchObject({ plan_type: 'trial', billing_interval: 'trial' });
  }, 30_000);
});
