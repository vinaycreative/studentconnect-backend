import { createClient } from '@supabase/supabase-js';
import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { requireInstituteAuth } from '../src/middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../src/middleware/institute-context.middleware.js';
import {
  requireActiveSubscription,
  requireFeatureEntitlement,
} from '../src/middleware/subscription.middleware.js';
import {
  createPlatformAuthRouter,
  createPlatformAuthService,
  type PlatformOnboardingNotice,
} from '../src/modules/auth/platform/index.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { subscriptionsService } from '../src/modules/platform/subscriptions/index.js';
import { computeTotpCode } from '../src/utils/totp.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Task 07 — owner-level subscriptions & entitlement enforcement (live Supabase)', () => {
  const platformNotices: PlatformOnboardingNotice[] = [];
  const instituteNotices: ActivationNotice[] = [];

  const createdPlatformAuthIds: string[] = [];
  const createdPlatformRoleIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdInstituteAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdSubscriptionIds: string[] = [];

  const platformAuthService = createPlatformAuthService({
    sendOnboarding: (n) => {
      platformNotices.push(n);
    },
  });

  const instituteAuthService = createAuthService({
    sendActivation: (n) => {
      instituteNotices.push(n);
    },
  });

  const app = createApp({
    platformAuthRouter: createPlatformAuthRouter({
      sendOnboarding: (n) => {
        platformNotices.push(n);
      },
      rateLimitEnabled: false,
    }),
    institutesRouter: createInstitutesRouter({
      auth: instituteAuthService,
      rateLimitEnabled: false,
    }),
  });

  // Test app mounting real requireActiveSubscription + requireFeatureEntitlement
  const protectedOpsApp = express();
  protectedOpsApp.post(
    '/v1/institutes/:instituteId/ops/academics',
    requireInstituteAuth,
    requireInstituteContext,
    requireActiveSubscription,
    requireFeatureEntitlement('academic.enabled'),
    (req, res) => {
      res.status(200).json({
        data: {
          instituteId: req.instituteContext?.instituteId,
          subscriptionContext: req.subscriptionContext,
        },
      });
    },
  );
  protectedOpsApp.post(
    '/v1/institutes/:instituteId/ops/fees',
    requireInstituteAuth,
    requireInstituteContext,
    requireActiveSubscription,
    requireFeatureEntitlement('fees.enabled'),
    (req, res) => {
      res.status(200).json({ data: { instituteId: req.instituteContext?.instituteId } });
    },
  );
  protectedOpsApp.use(errorHandler);

  const provisionPlatformAdmin = async (
    email: string,
    roleIds: string[],
  ): Promise<{ authId: string; accessToken: string }> => {
    const provisioned = await platformAuthService.provisionAccount({
      first_name: 'Sub',
      last_name: 'Admin',
      email,
      phone: null,
      role_ids: roleIds,
    });
    createdPlatformAuthIds.push(provisioned.account.id);

    const token = [...platformNotices].reverse().find((n) => n.authId === provisioned.account.id)!.token;
    const onboard = await request(app)
      .post('/v1/auth/platform/onboarding/complete')
      .send({ token, password: 'SubAdminPassword123!' })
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

  const registerAndSetupOwner = async (
    email: string,
    phone: string,
    instituteName: string,
    keepTrial = false,
  ): Promise<{ authId: string; instituteId: string; accessToken: string }> => {
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Owner',
        last_name: 'Test',
        email,
        phone,
        institute_name: instituteName,
        city: 'Pune',
        state: 'Maharashtra',
      })
      .expect(201);

    const { authId, instituteId } = await getRegistrationRefs(email);
    createdInstituteAuthIds.push(authId);
    createdInstituteIds.push(instituteId);

    const actToken = [...instituteNotices].reverse().find((n) => n.authId === authId)!.token;
    const act = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: actToken, password: 'OwnerPassword123!' })
      .expect(200);

    const accessToken = act.body.data.access_token as string;
    if (!keepTrial) await retireTrialForFixture(authId);
    // Activation completes onboarding setup atomically; do not replay the one-time setup route.

    return { authId, instituteId, accessToken };
  };

  afterAll(async () => {
    // Cleanup in reverse dependency order
    if (createdSubscriptionIds.length > 0) {
      await adminDb()
        .from('platform_subscriptions')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          cancellation_reason: 'Integration test cleanup',
        })
        .in('id', createdSubscriptionIds)
        .in('status', ['active', 'scheduled']);
    }
    if (createdInstituteIds.length > 0) {
      await adminDb()
        .from('institutes')
        .update({ status: 'deactivated' })
        .in('id', createdInstituteIds);
    }
    if (createdInstituteAuthIds.length > 0) {
      await adminDb()
        .from('institute_auth')
        .update({ status: 'disabled' })
        .in('id', createdInstituteAuthIds);
    }
    if (createdPlanIds.length > 0) {
      await adminDb()
        .from('platform_plans')
        .update({ status: 'archived' })
        .in('id', createdPlanIds);
    }
    if (createdPlatformAuthIds.length > 0) {
      await adminDb().from('platform_auth_roles').delete().in('auth_id', createdPlatformAuthIds);
      await adminDb()
        .from('platform_auth')
        .update({ status: 'disabled' })
        .in('id', createdPlatformAuthIds);
    }
    if (createdPlatformRoleIds.length > 0) {
      await adminDb().from('platform_role_permissions').delete().in('role_id', createdPlatformRoleIds);
      await adminDb().from('platform_roles').delete().in('id', createdPlatformRoleIds);
    }
  }, 30_000);

  it('enforces owner-level subscription lifecycle, multi-institute coverage, primary-owner resolution, overrides, and concurrency limits', async () => {
    const suffix = Date.now();

    // 1. Setup ephemeral custom Platform Admin & Reader roles (avoids activating super_admin)
    const { data: perms } = await adminDb()
      .from('platform_permissions')
      .select('id, key')
      .in('key', ['plans.manage', 'subscriptions.read', 'subscriptions.manage']);

    const permByKey = new Map((perms ?? []).map((p) => [p.key, p.id]));
    expect(permByKey.has('subscriptions.read')).toBe(true);
    expect(permByKey.has('subscriptions.manage')).toBe(true);

    const [{ data: mgrRole }, { data: readRole }] = await Promise.all([
      adminDb()
        .from('platform_roles')
        .insert({
          name: `Sub Manager ${suffix}`,
          description: 'Ephemeral test role for plans + subscriptions',
          status: 'active',
        })
        .select('id')
        .single(),
      adminDb()
        .from('platform_roles')
        .insert({
          name: `Sub Reader ${suffix}`,
          description: 'Read-only subscription test role',
          status: 'active',
        })
        .select('id')
        .single(),
    ]);
    createdPlatformRoleIds.push(mgrRole!.id, readRole!.id);

    await adminDb().from('platform_role_permissions').insert([
      { role_id: mgrRole!.id, permission_id: permByKey.get('plans.manage')! },
      { role_id: mgrRole!.id, permission_id: permByKey.get('subscriptions.read')! },
      { role_id: mgrRole!.id, permission_id: permByKey.get('subscriptions.manage')! },
      { role_id: readRole!.id, permission_id: permByKey.get('subscriptions.read')! },
    ]);

    const [admin, readerAdmin, ownerA, ownerB] = await Promise.all([
      provisionPlatformAdmin(`sub.admin.${suffix}@studentconnect.test`, [mgrRole!.id]),
      provisionPlatformAdmin(`sub.reader.${suffix}@studentconnect.test`, [readRole!.id]),
      registerAndSetupOwner(
        `owner.a.${suffix}@example.com`,
        `+9193${String(suffix).slice(-8)}`,
        `Alpha Coaching ${suffix}`,
      ),
      registerAndSetupOwner(
        `owner.b.${suffix}@example.com`,
        `+9192${String(suffix).slice(-8)}`,
        `Beta Classes ${suffix}`,
      ),
    ]);

    // 2. Create & publish commercial plan via Platform Admin APIs
    const { data: features } = await adminDb()
      .from('platform_features')
      .select('id, key, entitlement_scope')
      .in('key', [
        'institutes.limit',
        'branches.limit',
        'employees.limit',
        'students.limit',
        'academic.enabled',
        'fees.enabled',
      ]);
    const featByKey = new Map((features ?? []).map((f) => [f.key, f]));
    expect(featByKey.get('institutes.limit')?.entitlement_scope).toBe('owner');
    expect(featByKey.get('branches.limit')?.entitlement_scope).toBe('institute');

    const planRes = await request(app)
      .post('/v1/platform/plans')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        code: `growth-${suffix}`,
        name: 'Growth Plan',
        sort_order: 1,
        status: 'active',
      })
      .expect(201);
    const planId = planRes.body.data.plan.id as string;
    createdPlanIds.push(planId);

    const verRes = await request(app)
      .post(`/v1/platform/plans/${planId}/versions`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        billing_interval: 'monthly',
        price: 2999,
        currency: 'INR',
        trial_days: 0,
        entitlements: [
          { feature_id: featByKey.get('institutes.limit')!.id, is_enabled: true, limit_value: 2 },
          { feature_id: featByKey.get('branches.limit')!.id, is_enabled: true, limit_value: 2 },
          { feature_id: featByKey.get('employees.limit')!.id, is_enabled: true, limit_value: 1 },
          { feature_id: featByKey.get('students.limit')!.id, is_enabled: true, limit_value: 500 },
          { feature_id: featByKey.get('academic.enabled')!.id, is_enabled: true, limit_value: null },
          { feature_id: featByKey.get('fees.enabled')!.id, is_enabled: false, limit_value: null },
        ],
      })
      .expect(201);
    const planVersionId = verRes.body.data.version.id as string;

    await request(app)
      .post(`/v1/platform/plans/${planId}/versions/${planVersionId}/publish`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ retire_previous: true })
      .expect(200);

    // 3. Owner A and Owner B unsubscribed state (registered in step 1)

    // Unsubscribed state: dashboard accessible, business ops & additional institute blocked
    const unsubCurrent = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(unsubCurrent.body.data.subscription_status).toBe('expired');
    expect(unsubCurrent.body.data.current_subscription).toBeNull();

    const blockedOps = await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerA.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`);
    expect(blockedOps.status).toBe(403);
    expect(blockedOps.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

    const blockedAddInst = await request(app)
      .post('/v1/institutes')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: `Alpha Second ${suffix}` });
    expect(blockedAddInst.status).toBe(403);
    expect(blockedAddInst.body.error.code).toBe('SUBSCRIPTION_ENTITLEMENT_REQUIRED');

    // Prevent client-controlled subscription activation & anon access
    await request(app)
      .post('/v1/subscriptions')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ plan_version_id: planVersionId })
      .expect(404);

    const anonClient = createClient(env.SUPABASE_URL!, env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: anonErr } = await anonClient.from('platform_subscriptions').select('id').limit(1);
    expect(anonErr).toBeTruthy();

    // 4. Platform RBAC & payment-confirmation enforcement
    const readOnlyDenied = await request(app)
      .post('/v1/platform/subscriptions')
      .set('Authorization', `Bearer ${readerAdmin.accessToken}`)
      .send({
        owner_auth_id: ownerA.authId,
        plan_version_id: planVersionId,
        payment_confirmed: true,
        payment_reference: 'PAY-NO-PERM',
      });
    expect(readOnlyDenied.status).toBe(403);
    expect(readOnlyDenied.body.error.code).toBe('PLATFORM_PERMISSION_DENIED');

    const unconfirmedDenied = await request(app)
      .post('/v1/platform/subscriptions')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        owner_auth_id: ownerA.authId,
        plan_version_id: planVersionId,
        payment_confirmed: false,
        payment_reference: 'PAY-UNCONFIRMED',
      });
    expect(unconfirmedDenied.status).toBe(400);

    // 5. Activate Owner A subscription after confirmed payment
    const actSubRes = await request(app)
      .post('/v1/platform/subscriptions')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        owner_auth_id: ownerA.authId,
        plan_version_id: planVersionId,
        payment_confirmed: true,
        payment_reference: `PAY-INIT-${suffix}`,
      })
      .expect(201);

    const subA1 = actSubRes.body.data.subscription;
    createdSubscriptionIds.push(subA1.id);
    expect(subA1.status).toBe('active');
    expect(subA1.owner_auth_id).toBe(ownerA.authId);
    expect(subA1.auto_renew).toBe(false);
    expect(subA1.trial_ends_at).toBeNull();
    expect(subA1.grace_ends_at).toBeNull();

    // Cannot create overlapping second active subscription
    const dupSubRes = await request(app)
      .post('/v1/platform/subscriptions')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        owner_auth_id: ownerA.authId,
        plan_version_id: planVersionId,
        payment_confirmed: true,
        payment_reference: `PAY-DUP-${suffix}`,
      });
    expect(dupSubRes.status).toBe(409);
    expect(dupSubRes.body.error.code).toBe('ACTIVE_SUBSCRIPTION_EXISTS');

    // Owner A can now perform academic ops on institute 1, while fees.enabled is still denied
    await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerA.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);

    const feesDenied = await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerA.instituteId}/ops/fees`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`);
    expect(feesDenied.status).toBe(403);
    expect(feesDenied.body.error.code).toBe('ENTITLEMENT_DISABLED');

    // 6. Owner A creates 2nd institute within purchased institutes.limit = 2 -> covered immediately!
    const addInst2Res = await request(app)
      .post('/v1/institutes')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: `Alpha Branch Institute ${suffix}` })
      .expect(201);
    const instA2Id = addInst2Res.body.data.institute.id as string;
    createdInstituteIds.push(instA2Id);
    expect(addInst2Res.body.data.workspace_state).toEqual({
      subscription_status: 'active',
      crm_dashboard_access: true,
      business_operations_enabled: true,
    });

    // Both institutes covered by the single owner subscription
    await request(protectedOpsApp)
      .post(`/v1/institutes/${instA2Id}/ops/academics`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);

    // Creating 3rd institute denied because limit is 2
    const addInst3Denied = await request(app)
      .post('/v1/institutes')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: `Alpha Third ${suffix}` });
    expect(addInst3Denied.status).toBe(403);
    expect(addInst3Denied.body.error.code).toBe('SUBSCRIPTION_ENTITLEMENT_REQUIRED');

    // 7. Override: raise institutes.limit to 3 and enable fees.enabled
    const ovrInstRes = await request(app)
      .put(`/v1/platform/subscriptions/${subA1.id}/overrides/${featByKey.get('institutes.limit')!.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        is_enabled: true,
        limit_value: 3,
        reason: 'Enterprise expansion approved',
      })
      .expect(200);
    expect(ovrInstRes.body.data.override.limit_value).toBe(3);

    await request(app)
      .put(`/v1/platform/subscriptions/${subA1.id}/overrides/${featByKey.get('fees.enabled')!.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        is_enabled: true,
        limit_value: null,
        reason: 'Enable fees module',
      })
      .expect(200);

    // Override applies across ALL institutes owned by Owner A
    await request(protectedOpsApp)
      .post(`/v1/institutes/${instA2Id}/ops/fees`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);

    // Deleting an override requires a reason and reverts entitlement back to plan value (false)
    await request(app)
      .delete(`/v1/platform/subscriptions/${subA1.id}/overrides/${featByKey.get('fees.enabled')!.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'Trial add-on ended' })
      .expect(204);

    const feesReverted = await request(protectedOpsApp)
      .post(`/v1/institutes/${instA2Id}/ops/fees`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`);
    expect(feesReverted.status).toBe(403);
    expect(feesReverted.body.error.code).toBe('ENTITLEMENT_DISABLED');

    // 8. Concurrency test (owner-level institutes.limit = 3, currently 2 owned -> 1 slot left)
    const [concInst1, concInst2] = await Promise.all([
      request(app)
        .post('/v1/institutes')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({ name: `Alpha Concurrent One ${suffix}` }),
      request(app)
        .post('/v1/institutes')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({ name: `Alpha Concurrent Two ${suffix}` }),
    ]);
    const instStatuses = [concInst1.status, concInst2.status].sort();
    expect(instStatuses).toEqual([201, 403]);
    const wonInst = concInst1.status === 201 ? concInst1.body.data.institute : concInst2.body.data.institute;
    createdInstituteIds.push(wonInst.id);

    // 9. Concurrency test (institute-level branches.limit = 2 on instA1, currently 1 MAIN -> 1 slot left)
    const [branchRes1, branchRes2] = await Promise.all([
      adminDb().from('institute_branches').insert({
        institute_id: ownerA.instituteId,
        code: 'BR-C1',
        name: 'Branch C1',
        is_default: false,
        status: 'active',
      }),
      adminDb().from('institute_branches').insert({
        institute_id: ownerA.instituteId,
        code: 'BR-C2',
        name: 'Branch C2',
        is_default: false,
        status: 'active',
      }),
    ]);
    const branchErrors = [branchRes1.error, branchRes2.error].filter(Boolean);
    expect(branchErrors).toHaveLength(1);
    expect(branchErrors[0]!.message).toContain('ENTITLEMENT_LIMIT_EXCEEDED');

    // Institute-level limits are independent per institute: instA2 can still add its own 2nd branch!
    const instA2Branch = await adminDb().from('institute_branches').insert({
      institute_id: instA2Id,
      code: 'BR-A2-2',
      name: 'Inst A2 Branch 2',
      is_default: false,
      status: 'active',
    });
    expect(instA2Branch.error).toBeNull();

    // 10. Primary owner resolution vs logged-in member isolation
    // Add unsubscribed Owner B as an active member (non-owner) of Owner A's instA1
    const { data: memberBInA, error: memInsertErr } = await adminDb()
      .from('institute_members')
      .insert({
        institute_id: ownerA.instituteId,
        auth_id: ownerB.authId,
        first_name: 'Maya',
        last_name: 'Member',
        branch_access_type: 'all',
        status: 'active',
      })
      .select('id')
      .single();
    expect(memInsertErr).toBeNull();

    // Also test employee limit = 1 on instA1 (1st employee succeeds, 2nd blocked)
    const emp1 = await adminDb().from('institute_employees').insert({
      institute_id: ownerA.instituteId,
      member_id: memberBInA!.id,
      employee_code: `EMP-1-${suffix}`,
      designation: 'Professor',
      employment_type: 'full_time',
      status: 'active',
    });
    expect(emp1.error).toBeNull();

    const { data: extraMember } = await adminDb()
      .from('institute_members')
      .insert({
        institute_id: ownerA.instituteId,
        auth_id: null,
        first_name: 'Extra',
        last_name: 'Staff',
        branch_access_type: 'selected',
        status: 'active',
      })
      .select('id')
      .single();

    const emp2 = await adminDb().from('institute_employees').insert({
      institute_id: ownerA.instituteId,
      member_id: extraMember!.id,
      employee_code: `EMP-2-${suffix}`,
      designation: 'Counselor',
      employment_type: 'full_time',
      status: 'active',
    });
    expect(emp2.error).toBeTruthy();
    expect(emp2.error!.message).toContain('ENTITLEMENT_LIMIT_EXCEEDED');

    // Switch Owner B into Owner A's instA1 -> allowed to operate on instA1 via Owner A's subscription
    const switchBToA = await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({ institute_id: ownerA.instituteId })
      .expect(200);
    const scopedTokenBInA = switchBToA.body.data.access_token as string;

    await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerA.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${scopedTokenBInA}`)
      .expect(200);

    // Non-owner member can inspect instA1 entitlements/usage without seeing Owner A's commercial price or other institutes
    const instEntB = await request(app)
      .get(`/v1/institutes/${ownerA.instituteId}/entitlements`)
      .set('Authorization', `Bearer ${scopedTokenBInA}`)
      .expect(200);
    expect(instEntB.body.data.subscription_status).toBe('active');
    expect(instEntB.body.data.subscription.agreed_price).toBeUndefined();
    expect(instEntB.body.data.subscription.subscription_code).toBeUndefined();

    // Non-owner member with workspace-scoped token CANNOT view Owner A's /v1/subscriptions/*
    const subDeniedForMember = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${scopedTokenBInA}`);
    expect(subDeniedForMember.status).toBe(403);
    expect(subDeniedForMember.body.error.code).toBe('OWNER_REQUIRED');

    // Owner B with unscoped token only sees Owner B's own unsubscribed state, NEVER Owner A's
    const ownerBOwnSub = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(200);
    expect(ownerBOwnSub.body.data.subscription_status).toBe('expired');
    expect(ownerBOwnSub.body.data.current_subscription).toBeNull();

    // Owner B's own institute (instB1) remains blocked despite Owner B's membership in instA1
    await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerB.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(403);

    // 11. Early renewal extends from current subscription expiry
    const renewRes = await request(app)
      .post(`/v1/platform/subscriptions/${subA1.id}/renew`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        payment_confirmed: true,
        payment_reference: `PAY-RENEW-${suffix}`,
      })
      .expect(201);
    const scheduledSub = renewRes.body.data.subscription;
    createdSubscriptionIds.push(scheduledSub.id);
    expect(scheduledSub.status).toBe('scheduled');
    expect(scheduledSub.previous_subscription_id).toBe(subA1.id);
    expect(new Date(scheduledSub.starts_at).toISOString()).toBe(
      new Date(subA1.ends_at).toISOString(),
    );

    // Owner A views current subscription, history, entitlements, and usage
    const ownerCurrent = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(ownerCurrent.body.data.current_subscription.id).toBe(subA1.id);
    expect(ownerCurrent.body.data.upcoming_subscriptions).toHaveLength(1);
    expect(ownerCurrent.body.data.usage.owner_limits[0].used).toBe(3);

    const ownerHistory = await request(app)
      .get('/v1/subscriptions/history')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect(ownerHistory.body.data.subscriptions).toHaveLength(3);

    // Platform reader admin can view owner overview
    const platformOwnerView = await request(app)
      .get(`/v1/platform/owners/${ownerA.authId}/subscription`)
      .set('Authorization', `Bearer ${readerAdmin.accessToken}`)
      .expect(200);
    expect(platformOwnerView.body.data.current_subscription.id).toBe(subA1.id);

    // 12. Real-time expiry enforcement without deleting customer data (using a dedicated Owner C)
    const ownerC = await registerAndSetupOwner(
      `owner.c.${suffix}@example.com`,
      `+9191${String(suffix).slice(-8)}`,
      `Gamma Institute ${suffix}`,
    );

    const nearExpiryStart = new Date(Date.now() + 4000);
    nearExpiryStart.setUTCMonth(nearExpiryStart.getUTCMonth() - 1);

    const expiringSub = await subscriptionsService.confirmPaymentAndActivateSubscription({
      owner_auth_id: ownerC.authId,
      plan_version_id: planVersionId,
      payment_confirmed: true,
      payment_reference: `PAY-C-${suffix}`,
      starts_at: nearExpiryStart.toISOString(),
    });
    createdSubscriptionIds.push(expiringSub.id);

    // Active right before expiry
    await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerC.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${ownerC.accessToken}`)
      .expect(200);

    // Wait for natural expiry (no grace period)
    await new Promise((resolve) => setTimeout(resolve, 4800));

    // Immediately restricted after expiry without deleting Owner C's institute!
    const expiredOps = await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerC.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${ownerC.accessToken}`);
    expect(expiredOps.status).toBe(403);
    expect(expiredOps.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

    const instCAfterExpiry = await request(app)
      .get(`/v1/institutes/${ownerC.instituteId}`)
      .set('Authorization', `Bearer ${ownerC.accessToken}`)
      .expect(200);
    expect(instCAfterExpiry.body.data.institute.status).toBe('active');
    expect(instCAfterExpiry.body.data.institute.workspace_state).toEqual({
      subscription_status: 'expired',
      crm_dashboard_access: true,
      business_operations_enabled: false,
    });

    // Lifecycle sync transitions DB row to 'expired', and renewal restores access immediately
    const syncRes = await request(app)
      .post('/v1/platform/subscriptions/lifecycle/sync')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ owner_auth_id: ownerC.authId })
      .expect(200);
    expect(syncRes.body.data.expired_count).toBe(1);

    const reactivated = await request(app)
      .post(`/v1/platform/subscriptions/${expiringSub.id}/renew`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        payment_confirmed: true,
        payment_reference: `PAY-C-RENEW-${suffix}`,
      })
      .expect(201);
    const reactivatedSub = reactivated.body.data.subscription;
    createdSubscriptionIds.push(reactivatedSub.id);
    expect(reactivatedSub.status).toBe('active');

    await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerC.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${ownerC.accessToken}`)
      .expect(200);

    // Cancellation requires reason and immediately restricts paid ops without deleting data
    const cancelRes = await request(app)
      .post(`/v1/platform/subscriptions/${reactivatedSub.id}/cancel`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'Customer requested cancellation' })
      .expect(200);
    expect(cancelRes.body.data.subscription.status).toBe('cancelled');

    const cancelledOps = await request(protectedOpsApp)
      .post(`/v1/institutes/${ownerC.instituteId}/ops/academics`)
      .set('Authorization', `Bearer ${ownerC.accessToken}`);
    expect(cancelledOps.status).toBe(403);
    expect(cancelledOps.body.error.code).toBe('SUBSCRIPTION_READ_ONLY');

    // Trial -> paid renewal remains adjacent and scheduled, without activating early.
    const ownerD = await registerAndSetupOwner(
      `owner.d.${suffix}@example.com`,
      `+9189${String(suffix).slice(-8)}`,
      `Delta Coaching ${suffix}`,
      true,
    );
    const { data: trialVersion } = await adminDb()
      .from('platform_subscriptions')
      .select('id, plan_version_id, starts_at, ends_at, trial_ends_at')
      .eq('owner_auth_id', ownerD.authId)
      .single();
    const { data: starterPlan } = await adminDb()
      .from('platform_plans')
      .select('platform_plan_versions!inner(id, billing_interval, status, trial_days)')
      .eq('code', 'starter')
      .eq('platform_plan_versions.billing_interval', 'annual')
      .eq('platform_plan_versions.status', 'published')
      .eq('platform_plan_versions.trial_days', 0)
      .single();
    const paidVersionId = (starterPlan?.platform_plan_versions as Array<{ id: string }>)[0]?.id;
    expect(paidVersionId).toBeTruthy();
    const successorResult = await adminDb().rpc('service_renew_owner_subscription', {
      p_subscription_id: trialVersion!.id,
      p_plan_version_id: paidVersionId!,
      p_payment_confirmed: true,
      p_payment_reference: `SYNTHETIC-TRIAL-RENEW-${suffix}`,
    });
    expect(successorResult.error).toBeNull();
    const successor = successorResult.data as { id: string; status: string; starts_at: string; previous_subscription_id: string };
    createdSubscriptionIds.push(successor.id);
    expect(successor.status).toBe('scheduled');
    expect(successor.previous_subscription_id).toBe(trialVersion!.id);
    expect(new Date(successor.starts_at).toISOString()).toBe(new Date(trialVersion!.ends_at).toISOString());
    const ownerDCurrent = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${ownerD.accessToken}`)
      .expect(200);
    expect(ownerDCurrent.body.data.current_subscription.id).toBe(trialVersion!.id);
    expect(ownerDCurrent.body.data.upcoming_subscriptions.map((item: { id: string }) => item.id)).toContain(successor.id);
  }, 240_000);
});
