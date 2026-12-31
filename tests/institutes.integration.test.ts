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
  type ActivationNotice,
  createAuthService,
  createInstituteAuthRouter,
} from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Task 03 — self-service registration, activation, setup & additional institutes (live Supabase)', () => {
  const activationNotices: ActivationNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  let allowAdditionalForTest = false;

  const sharedAuth = createAuthService({
    sendActivation: (notice) => {
      activationNotices.push(notice);
    },
    activationResendCooldownSeconds: 60,
  });

  const app = createApp({
    instituteAuthRouter: createInstituteAuthRouter({
      rateLimitEnabled: false,
    }),
    institutesRouter: createInstitutesRouter({
      auth: sharedAuth,
      canCreateAdditionalWorkspace: () => allowAdditionalForTest,
      rateLimitEnabled: false,
    }),
  });

  const latestActivationToken = (authId: string): string => {
    const match = [...activationNotices].reverse().find((n) => n.authId === authId);
    if (!match) throw new Error(`Missing activation token for ${authId}`);
    return match.token;
  };

  afterAll(async () => {
    if (createdInstituteIds.length > 0) {
      await adminDb()
        .from('institutes')
        .update({ status: 'deactivated' })
        .in('id', createdInstituteIds);
    }
    if (createdAuthIds.length > 0) {
      await adminDb().from('institute_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    }
  }, 15_000);

  it('executes public registration -> email activation -> prefilled setup -> unsubscribed state -> entitled additional institutes', async () => {
    const suffix = Date.now();
    const emailA = `owner.a.${suffix}@example.com`;
    const phoneA = `+9195${String(suffix).slice(-8)}`;
    const emailB = `owner.b.${suffix}@example.com`;
    const phoneB = `+9194${String(suffix).slice(-8)}`;
    const password = 'Password123!';

    // 1. Registration rejects passwords and operational/branch details
    const rejectPw = await request(app).post('/v1/institutes/register').send({
      first_name: 'Aarav',
      last_name: 'Sharma',
      email: emailA,
      phone: phoneA,
      institute_name: 'Apex Academy',
      city: 'Pune',
      state: 'Maharashtra',
      password,
    });
    expect(rejectPw.status).toBe(400);

    // 2. Public registration atomically creates pending auth + pending institute + owner + branch + roles + permissions
    const regA = await request(app).post('/v1/institutes/register').send({
      first_name: '  Aarav ',
      last_name: ' Sharma ',
      email: `  ${emailA.toUpperCase()} `,
      phone: phoneA,
      institute_name: `Apex Coaching ${suffix}`,
      city: 'Pune',
      state: 'Maharashtra',
    });
    expect(regA.status).toBe(201);
    expect(regA.body.data.message).toBe(
      'Registration successful. Please check your email to activate your account.',
    );

    const { authId: authIdA, instituteId: instIdA } = await getRegistrationRefs(emailA);
    createdAuthIds.push(authIdA);
    createdInstituteIds.push(instIdA);

    const { data: accountA } = await adminDb()
      .from('institute_auth')
      .select('status, email, password_hash, activation_token_hash')
      .eq('id', authIdA)
      .single();
    expect(accountA?.status).toBe('pending');
    expect(accountA?.email).toBe(emailA);
    expect(accountA?.password_hash).toBeNull();
    expect(accountA?.activation_token_hash).toBeTruthy();
    const { count: claimsBeforeVerification } = await adminDb()
      .from('platform_subscription_trial_claims')
      .select('id', { count: 'exact', head: true })
      .eq('owner_auth_id', authIdA);
    expect(claimsBeforeVerification).toBe(0);

    const { data: instituteA } = await adminDb()
      .from('institutes')
      .select('status, code, city, state, slug')
      .eq('id', instIdA)
      .single();
    expect(instituteA?.status).toBe('pending');
    expect(instituteA?.code).toMatch(/^INST-[A-Z0-9]{8}$/);
    expect(instituteA?.city).toBe('Pune');
    expect(instituteA?.state).toBe('Maharashtra');

    const { data: ownerA } = await adminDb()
      .from('institute_members')
      .select('first_name, last_name, branch_access_type')
      .eq('auth_id', authIdA)
      .eq('institute_id', instIdA)
      .single();
    expect(ownerA).toMatchObject({ first_name: 'Aarav', last_name: 'Sharma', branch_access_type: 'all' });

    const { data: branchA } = await adminDb()
      .from('institute_branches')
      .select('code, is_default, city')
      .eq('institute_id', instIdA)
      .eq('is_default', true)
      .single();
    expect(branchA).toMatchObject({ code: 'MAIN', is_default: true, city: 'Pune' });

    const { data: rolesA } = await adminDb()
      .from('institute_roles')
      .select('id, system_key')
      .eq('institute_id', instIdA);
    const roleKeys = (rolesA ?? [])
      .map((r) => r.system_key)
      .sort();
    expect(roleKeys).toEqual([
      'accountant',
      'administrator',
      'counselor',
      'professor',
      'receptionist',
    ]);

    // Verify Administrator role received Foundation permission mappings
    const adminRoleId = (rolesA ?? []).find(
      (r) => r.system_key === 'administrator',
    )!.id;
    const { data: rolePerms } = await adminDb()
      .from('institute_role_permissions')
      .select('permission_id')
      .eq('role_id', adminRoleId);
    expect((rolePerms ?? []).length).toBeGreaterThanOrEqual(6);

    // 3. Duplicate registration is rejected with 409 ACCOUNT_ALREADY_EXISTS
    const dupReg = await request(app).post('/v1/institutes/register').send({
      first_name: 'Other',
      last_name: 'Person',
      email: emailA,
      phone: '+919111111111',
      institute_name: 'Dup Institute',
      city: 'Delhi',
      state: 'Delhi',
    });
    expect(dupReg.status).toBe(409);
    expect(dupReg.body.error.code).toBe('ACCOUNT_ALREADY_EXISTS');

    // 4. Resend cooldown enforced; overriding cooldown tests token rotation invalidating prior token
    const firstToken = latestActivationToken(authIdA);
    const earlyResend = await request(app)
      .post('/v1/institutes/resend-activation')
      .send({ email: emailA });
    expect(earlyResend.status).toBe(429);
    expect(earlyResend.body.error.code).toBe('ACTIVATION_RESEND_COOLDOWN');

    // Simulate elapsed cooldown in DB -> resend rotates token and invalidates firstToken
    await adminDb()
      .from('institute_auth')
      .update({ activation_sent_at: new Date(Date.now() - 120_000).toISOString() })
      .eq('id', authIdA);

    await request(app).post('/v1/institutes/resend-activation').send({ email: emailA }).expect(200);
    const secondToken = latestActivationToken(authIdA);
    expect(secondToken).not.toBe(firstToken);

    const useOldToken = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: firstToken, password });
    expect(useOldToken.status).toBe(400);
    expect(useOldToken.body.error.code).toBe('INVALID_ACTIVATION_TOKEN');

    // 5. Expired activation token rejected
    await adminDb()
      .from('institute_auth')
      .update({ activation_token_expires_at: new Date(Date.now() - 10_000).toISOString() })
      .eq('id', authIdA);

    const expiredActivate = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: secondToken, password });
    expect(expiredActivate.status).toBe(400);
    expect(expiredActivate.body.error.code).toBe('ACTIVATION_TOKEN_EXPIRED');

    // Restore valid expiry -> activate sets password, verifies email, issues session
    await adminDb()
      .from('institute_auth')
      .update({ activation_token_expires_at: new Date(Date.now() + 3600_000).toISOString() })
      .eq('id', authIdA);

    const activateRes = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: secondToken, password });
    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.account.status).toBe('active');
    expect(activateRes.body.data.account.email_verified_at).toBeTruthy();
    expect(activateRes.body.data.setup_required).toBe(false);
    expect(activateRes.body.data.trial.activated).toBe(true);
    expect(activateRes.body.data.trial.trial_ends_at).toBeTruthy();
    const { data: claimedTrial } = await adminDb()
      .from('platform_subscriptions')
      .select('id, plan_version_id, starts_at, ends_at, trial_ends_at, agreed_price, auto_renew, platform_plan_versions!inner(version_number, trial_days, platform_plans!inner(code))')
      .eq('owner_auth_id', authIdA)
      .single();
    expect(claimedTrial).toMatchObject({
      agreed_price: 0,
      auto_renew: false,
      platform_plan_versions: { trial_days: 30, platform_plans: { code: 'trial' } },
    });
    expect(claimedTrial?.platform_plan_versions.version_number).toBeGreaterThanOrEqual(2);
    expect(claimedTrial?.trial_ends_at).toBe(claimedTrial?.ends_at);
    expect(new Date(claimedTrial!.ends_at).getTime() - new Date(claimedTrial!.starts_at).getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    const { data: repeatedClaim, error: repeatError } = await adminDb().rpc('service_claim_owner_trial', { p_owner_auth_id: authIdA });
    expect(repeatError).toBeNull();
    expect(repeatedClaim).toMatchObject({ already_claimed: true, subscription_id: claimedTrial!.id, trial_ends_at: claimedTrial!.trial_ends_at });
    const accessTokenA = activateRes.body.data.access_token as string;
    const currentTrial = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .expect(200);
    expect(currentTrial.body.data.current_subscription).toMatchObject({
      id: claimedTrial!.id,
      status: 'trial',
      effective_status: 'active',
      plan_version_id: claimedTrial!.plan_version_id,
    });
    const trialEntitlementResponse = await request(app)
      .get('/v1/subscriptions/entitlements')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .expect(200);
    const trialEntitlementByKey = new Map(
      trialEntitlementResponse.body.data.entitlements.map((item: { feature_key: string; is_enabled: boolean }) => [item.feature_key, item]),
    );
    for (const key of [
      'academic.enabled', 'fees.enabled', 'student_portal.enabled', 'website.enabled', 'website.custom_domain',
      'communication.email.enabled', 'communication.email.institute_provider', 'communication.email.managed_provider',
      'communication.sms.enabled', 'communication.sms.institute_provider', 'communication.sms.managed_provider',
      'communication.whatsapp.enabled', 'communication.whatsapp.institute_provider', 'communication.whatsapp.managed_provider',
      'communication.prepaid_credits.enabled',
    ]) {
      expect(trialEntitlementByKey.get(key)).toMatchObject({ is_enabled: true, source: 'plan' });
    }
    expect(trialEntitlementByKey.get('communication.sms.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });
    expect(trialEntitlementByKey.get('communication.whatsapp.monthly_allowance')).toMatchObject({ is_enabled: true, limit_value: 0 });

    const instituteTrialEntitlements = await request(app)
      .get(`/v1/institutes/${instIdA}/entitlements`)
      .set('Authorization', `Bearer ${accessTokenA}`)
      .expect(200);
    expect(instituteTrialEntitlements.body.data.subscription_status).toBe('active');
    expect(instituteTrialEntitlements.body.data.entitlements.find((item: { feature_key: string }) => item.feature_key === 'academic.enabled'))
      .toMatchObject({ is_enabled: true, source: 'plan' });
    await retireTrialForFixture(authIdA);
    const refreshTokenA = activateRes.body.data.refresh_token as string;

    // Single-use: replaying activation token fails
    const replayActivate = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: secondToken, password });
    expect(replayActivate.status).toBe(400);
    expect(replayActivate.body.error.code).toBe('INVALID_ACTIVATION_TOKEN');

    // 6. Unverified phone cannot log in
    const phoneLoginDenied = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: phoneA, password });
    expect(phoneLoginDenied.status).toBe(403);
    expect(phoneLoginDenied.body.error.code).toBe('IDENTIFIER_NOT_VERIFIED');

    // 7. Email activation completes initial institute setup in the same API operation
    const statusBefore = await request(app)
      .get('/v1/institutes/onboarding/status')
      .set('Authorization', `Bearer ${accessTokenA}`);
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body.data.setup_required).toBe(false);
    expect(statusBefore.body.data.pending_institute).toBeNull();
    expect(statusBefore.body.data.onboarding_completed).toBe(true);

    const { data: activatedInstitute } = await adminDb()
      .from('institutes')
      .select('status, city, settings')
      .eq('id', instIdA)
      .single();
    expect(activatedInstitute?.status).toBe('active');
    expect(activatedInstitute?.city).toBe('Pune');
    expect(activatedInstitute?.settings).toMatchObject({ onboarding: { completed: true } });

    const setupRes = await request(app)
      .post(`/v1/institutes/${instIdA}/setup`)
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ legal_name: 'Apex Coaching Pvt Ltd' });
    expect(setupRes.status).toBe(409);
    expect(setupRes.body.error.code).toBe('SETUP_ALREADY_COMPLETED');

    // 8. Additional institutes restricted by default, allowed when entitled
    allowAdditionalForTest = false;
    const deniedAdd = await request(app)
      .post('/v1/institutes')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ name: 'Second Academy' });
    expect(deniedAdd.status).toBe(403);
    expect(deniedAdd.body.error.code).toBe('SUBSCRIPTION_ENTITLEMENT_REQUIRED');

    allowAdditionalForTest = true;
    const addRes = await request(app)
      .post('/v1/institutes')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ name: `Second Academy ${suffix}` });
    expect(addRes.status).toBe(201);
    createdInstituteIds.push(addRes.body.data.institute.id);
    expect(addRes.body.data.institute.status).toBe('active');
    expect(addRes.body.data.owner_membership.first_name).toBe('Aarav');

    // Duplicate slug rolls back cleanly
    const dupSlug = await request(app)
      .post('/v1/institutes')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ name: 'Dup Slug', slug: instituteA!.slug });
    expect(dupSlug.status).toBe(409);
    expect(dupSlug.body.error.code).toBe('INSTITUTE_SLUG_TAKEN');

    // 9. Tenant isolation with User B
    const regB = await request(app).post('/v1/institutes/register').send({
      first_name: 'Maya',
      last_name: 'Verma',
      email: emailB,
      phone: phoneB,
      institute_name: `Maya Classes ${suffix}`,
      city: 'Jaipur',
      state: 'Rajasthan',
    });
    expect(regB.status).toBe(201);
    const { authId: authIdB, instituteId: instIdB } = await getRegistrationRefs(emailB);
    createdAuthIds.push(authIdB);
    createdInstituteIds.push(instIdB);

    const actB = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: latestActivationToken(authIdB), password });
    expect(actB.status).toBe(200);
    const accessTokenB = actB.body.data.access_token as string;

    await request(app)
      .get(`/v1/institutes/${instIdA}`)
      .set('Authorization', `Bearer ${accessTokenB}`)
      .expect(403);

    // 10. Institute switching, workspace-scoped RLS, requireInstituteContext, and membership revocation isolation
    const instIdA2 = addRes.body.data.institute.id as string;

    // Owner A cannot switch to unrelated User B's institute
    const switchForbidden = await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ institute_id: instIdB });
    expect(switchForbidden.status).toBe(403);
    expect(switchForbidden.body.error.code).toBe('INSTITUTE_ACCESS_DENIED');

    // Owner A switches to first institute (instIdA) -> receives workspace-scoped JWT
    const switchA1 = await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ institute_id: instIdA });
    expect(switchA1.status).toBe(200);
    expect(switchA1.body.data.institute_id).toBe(instIdA);
    expect(switchA1.body.data.membership.is_owner).toBe(true);
    const scopedTokenA1 = switchA1.body.data.access_token as string;

    // With instIdA-scoped JWT, Supabase RLS narrows GET /v1/institutes to only instIdA and hides instIdA2
    const scopedListA1 = await request(app)
      .get('/v1/institutes')
      .set('Authorization', `Bearer ${scopedTokenA1}`);
    expect(scopedListA1.status).toBe(200);
    expect(scopedListA1.body.data.institutes).toHaveLength(1);
    expect(scopedListA1.body.data.institutes[0].id).toBe(instIdA);

    await request(app)
      .get(`/v1/institutes/${instIdA2}`)
      .set('Authorization', `Bearer ${scopedTokenA1}`)
      .expect(403);

    // Mount a protected test route using requireInstituteAuth + requireInstituteContext
    const tenantApp = express();
    tenantApp.get('/v1/test-tenant/:instituteId', requireInstituteAuth, requireInstituteContext, (req, res) => {
      res.json({ data: req.instituteContext });
    });
    tenantApp.use(errorHandler);

    const ctxOk = await request(tenantApp)
      .get(`/v1/test-tenant/${instIdA}`)
      .set('Authorization', `Bearer ${scopedTokenA1}`);
    expect(ctxOk.status).toBe(200);
    expect(ctxOk.body.data.instituteId).toBe(instIdA);
    expect(ctxOk.body.data.isOwner).toBe(true);

    const ctxCross = await request(tenantApp)
      .get(`/v1/test-tenant/${instIdA2}`)
      .set('Authorization', `Bearer ${scopedTokenA1}`);
    expect(ctxCross.status).toBe(403);
    expect(ctxCross.body.error.code).toBe('CROSS_TENANT_ACCESS_DENIED');

    // Owner A can switch from instIdA-scoped JWT directly to instIdA2, or refresh with institute_id
    const switchA2 = await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${scopedTokenA1}`)
      .send({ institute_id: instIdA2 });
    expect(switchA2.status).toBe(200);
    expect(switchA2.body.data.institute_id).toBe(instIdA2);

    const refreshScoped = await request(app)
      .post('/v1/auth/institute/refresh')
      .send({ refresh_token: refreshTokenA, institute_id: instIdA2 });
    expect(refreshScoped.status).toBe(200);
    const refreshedScopedToken = refreshScoped.body.data.access_token as string;

    const listA2 = await request(app)
      .get('/v1/institutes')
      .set('Authorization', `Bearer ${refreshedScopedToken}`);
    expect(listA2.status).toBe(200);
    expect(listA2.body.data.institutes).toHaveLength(1);
    expect(listA2.body.data.institutes[0].id).toBe(instIdA2);

    // Deactivating a non-owner membership in instIdA2 blocks instIdA2 while keeping instIdA accessible
    // (Use User B invited as non-owner member in instIdA and instIdA2 to test membership revocation isolation)
    await adminDb().from('institute_members').insert([
      {
        institute_id: instIdA,
        auth_id: authIdB,
        first_name: 'Maya',
        last_name: 'Verma',
        branch_access_type: 'selected',
        status: 'active',
      },
      {
        institute_id: instIdA2,
        auth_id: authIdB,
        first_name: 'Maya',
        last_name: 'Verma',
        branch_access_type: 'selected',
        status: 'inactive',
      },
    ]);

    const switchBToA1 = await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${accessTokenB}`)
      .send({ institute_id: instIdA });
    expect(switchBToA1.status).toBe(200);
    expect(switchBToA1.body.data.membership.is_owner).toBe(false);
    expect(switchBToA1.body.data.membership.branch_access_type).toBe('selected');

    const switchBToInactive = await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${accessTokenB}`)
      .send({ institute_id: instIdA2 });
    expect(switchBToInactive.status).toBe(403);
    expect(switchBToInactive.body.error.code).toBe('INSTITUTE_ACCESS_DENIED');

    // User B still retains full access to instIdA and User B's own institute (instIdB)
    const ctxBOnA1 = await request(tenantApp)
      .get(`/v1/test-tenant/${instIdA}`)
      .set('Authorization', `Bearer ${switchBToA1.body.data.access_token}`);
    expect(ctxBOnA1.status).toBe(200);
    expect(ctxBOnA1.body.data.isOwner).toBe(false);
    expect(ctxBOnA1.body.data.branchAccessType).toBe('selected');

    const listB = await request(app)
      .get('/v1/institutes')
      .set('Authorization', `Bearer ${accessTokenB}`);
    expect(listB.status).toBe(200);
    const bIds = (listB.body.data.institutes as Array<{ id: string }>).map((i) => i.id);
    expect(bIds).toContain(instIdB);
    expect(bIds).toContain(instIdA);
    expect(bIds).not.toContain(instIdA2);

    await request(tenantApp)
      .get(`/v1/test-tenant/${instIdA2}`)
      .set('Authorization', `Bearer ${accessTokenB}`)
      .expect(403);
  }, 120_000);
});
