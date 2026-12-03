import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import {
  type ActivationNotice,
  createAuthService,
  createInstituteAuthRouter,
} from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';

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
    const phoneA = `+9198${String(suffix).slice(-8)}`;
    const emailB = `owner.b.${suffix}@example.com`;
    const phoneB = `+9197${String(suffix).slice(-8)}`;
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
    expect(regA.body.data.activation_required).toBe(true);

    const authIdA = regA.body.data.account.id as string;
    const instIdA = regA.body.data.institute.id as string;
    createdAuthIds.push(authIdA);
    createdInstituteIds.push(instIdA);

    expect(regA.body.data.account.status).toBe('pending');
    expect(regA.body.data.account.email).toBe(emailA);
    expect(regA.body.data.account.password_hash).toBeUndefined();
    expect(regA.body.data.account.activation_token_hash).toBeUndefined();

    expect(regA.body.data.institute.status).toBe('pending');
    expect(regA.body.data.institute.code).toMatch(/^INST-[A-Z0-9]{8}$/);
    expect(regA.body.data.institute.city).toBe('Pune');
    expect(regA.body.data.institute.state).toBe('Maharashtra');

    expect(regA.body.data.owner_membership.first_name).toBe('Aarav');
    expect(regA.body.data.owner_membership.last_name).toBe('Sharma');
    expect(regA.body.data.owner_membership.branch_access_type).toBe('all');

    expect(regA.body.data.default_branch.code).toBe('MAIN');
    expect(regA.body.data.default_branch.is_default).toBe(true);
    expect(regA.body.data.default_branch.city).toBe('Pune');

    const roleKeys = (regA.body.data.roles as Array<{ system_key: string }>)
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
    const adminRoleId = (regA.body.data.roles as Array<{ id: string; system_key: string }>).find(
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
    expect(activateRes.body.data.setup_required).toBe(true);
    const accessTokenA = activateRes.body.data.access_token as string;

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

    // 7. Onboarding status shows prefilled pending institute; lightweight setup activates it
    const statusBefore = await request(app)
      .get('/v1/institutes/onboarding/status')
      .set('Authorization', `Bearer ${accessTokenA}`);
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body.data.setup_required).toBe(true);
    expect(statusBefore.body.data.pending_institute.id).toBe(instIdA);
    expect(statusBefore.body.data.pending_institute.city).toBe('Pune');

    const setupRes = await request(app)
      .post(`/v1/institutes/${instIdA}/setup`)
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({ legal_name: 'Apex Coaching Pvt Ltd' });
    expect(setupRes.status).toBe(200);
    expect(setupRes.body.data.institute.status).toBe('active');
    expect(setupRes.body.data.institute.city).toBe('Pune');
    expect(setupRes.body.data.institute.legal_name).toBe('Apex Coaching Pvt Ltd');
    expect(setupRes.body.data.workspace_state).toEqual({
      subscription_status: 'unsubscribed',
      crm_dashboard_access: true,
      business_operations_enabled: false,
    });

    // Duplicate setup rejected
    const dupSetup = await request(app)
      .post(`/v1/institutes/${instIdA}/setup`)
      .set('Authorization', `Bearer ${accessTokenA}`)
      .send({});
    expect(dupSetup.status).toBe(409);
    expect(dupSetup.body.error.code).toBe('SETUP_ALREADY_COMPLETED');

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
      .send({ name: 'Dup Slug', slug: regA.body.data.institute.slug });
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
    const authIdB = regB.body.data.account.id as string;
    createdAuthIds.push(authIdB);
    createdInstituteIds.push(regB.body.data.institute.id);

    const actB = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: latestActivationToken(authIdB), password });
    expect(actB.status).toBe(200);
    const accessTokenB = actB.body.data.access_token as string;

    const listB = await request(app)
      .get('/v1/institutes')
      .set('Authorization', `Bearer ${accessTokenB}`);
    expect(listB.status).toBe(200);
    expect(listB.body.data).toHaveLength(1);
    expect(listB.body.data[0].id).toBe(regB.body.data.institute.id);

    await request(app)
      .get(`/v1/institutes/${instIdA}`)
      .set('Authorization', `Bearer ${accessTokenB}`)
      .expect(404);
  }, 45_000);
});
