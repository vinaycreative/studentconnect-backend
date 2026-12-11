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
  createPlatformRbacRouter,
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

describeLive('platform auth & RBAC (live Supabase integration)', () => {
  const onboardingNotices: PlatformOnboardingNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdRoleIds: string[] = [];
  let touchedSeededSuperadminId: string | null = null;

  const platformService = createPlatformAuthService({
    sendOnboarding: (notice) => {
      onboardingNotices.push(notice);
    },
  });

  const app = createApp({
    platformAuthRouter: createPlatformAuthRouter({
      sendOnboarding: (notice) => {
        onboardingNotices.push(notice);
      },
      rateLimitEnabled: false,
    }),
    platformRbacRouter: createPlatformRbacRouter({
      service: platformService,
    }),
  });

  const latestOnboardingToken = (authId: string): string => {
    const match = [...onboardingNotices].reverse().find((n) => n.authId === authId);
    if (!match) throw new Error(`Missing onboarding token for ${authId}`);
    return match.token;
  };

  afterAll(async () => {
    if (touchedSeededSuperadminId) {
      await adminDb()
        .from('platform_auth')
        .update({
          activation_token_hash: null,
          activation_token_expires_at: null,
          activation_sent_at: null,
        })
        .eq('id', touchedSeededSuperadminId)
        .eq('status', 'pending');
    }
    if (createdAuthIds.length > 0) {
      await adminDb().from('platform_auth').delete().in('id', createdAuthIds);
    }
    if (createdRoleIds.length > 0) {
      await adminDb().from('platform_roles').delete().in('id', createdRoleIds);
    }
  }, 15_000);

  it('verifies seeded roles/permissions, bootstrap superadmin token issuance, and full auth + MFA + RBAC lifecycle', async () => {
    const suffix = Date.now();

    // 1. Verify seeded predefined roles & initial permissions exist in DB
    const [{ data: seededRoles }, { data: seededPerms }] = await Promise.all([
      adminDb().from('platform_roles').select('id, name, system_key, status'),
      adminDb().from('platform_permissions').select('id, key, module'),
    ]);

    const systemKeys = (seededRoles ?? []).map((r) => r.system_key).filter(Boolean);
    expect(systemKeys).toEqual(
      expect.arrayContaining(['super_admin', 'sales', 'support', 'finance', 'operations']),
    );
    const permKeys = (seededPerms ?? []).map((p) => p.key);
    expect(permKeys).toEqual(
      expect.arrayContaining(['platform.auth.manage', 'platform.roles.manage']),
    );

    const salesRole = (seededRoles ?? []).find((r) => r.system_key === 'sales')!;
    const supportRole = (seededRoles ?? []).find((r) => r.system_key === 'support')!;
    const superAdminRole = (seededRoles ?? []).find((r) => r.system_key === 'super_admin')!;

    // 2. Controlled bootstrapSuperadmin issues an onboarding token for the seeded pending superadmin
    const bootstrapResult = await platformService.bootstrapSuperadmin();
    expect(bootstrapResult.onboarding_token.startsWith('sc_pon_')).toBe(true);
    touchedSeededSuperadminId = bootstrapResult.auth_id;

    // 3. Provision a test Platform Admin via an ephemeral custom admin role (keeps seeded superadmin pending & clean)
    const { data: testAdminRole, error: roleCreateErr } = await adminDb()
      .from('platform_roles')
      .insert({
        name: `Test Admin ${suffix}`,
        description: 'Ephemeral integration test admin role',
        status: 'active',
      })
      .select('id')
      .single();
    expect(roleCreateErr).toBeNull();
    createdRoleIds.push(testAdminRole!.id);

    const authManagePerm = (seededPerms ?? []).find((p) => p.key === 'platform.auth.manage')!;
    const rolesManagePerm = (seededPerms ?? []).find((p) => p.key === 'platform.roles.manage')!;

    const { error: rpErr } = await adminDb().from('platform_role_permissions').insert([
      { role_id: testAdminRole!.id, permission_id: authManagePerm.id },
      { role_id: testAdminRole!.id, permission_id: rolesManagePerm.id },
    ]);
    expect(rpErr).toBeNull();

    const adminEmail = `platform.admin.${suffix}@example.com`;
    const adminPassword = 'PlatformPass123!';
    const provisionedAdmin = await platformService.provisionAccount({
      first_name: 'Priya',
      last_name: 'Nair',
      email: adminEmail,
      phone: null,
      role_ids: [testAdminRole!.id],
    });
    const adminAuthId = provisionedAdmin.account.id;
    createdAuthIds.push(adminAuthId);
    expect(provisionedAdmin.account.status).toBe('pending');

    // Pending account cannot log in
    const pendingLogin = await request(app).post('/v1/auth/platform/login').send({
      email: adminEmail,
      password: adminPassword,
    });
    expect(pendingLogin.status).toBe(401);

    // 4. Complete onboarding -> get TOTP secret & mfa_enroll_token (single-use onboarding token)
    const adminToken = latestOnboardingToken(adminAuthId);
    const onboardRes = await request(app).post('/v1/auth/platform/onboarding/complete').send({
      token: adminToken,
      password: adminPassword,
    });
    expect(onboardRes.status).toBe(200);
    expect(onboardRes.body.data.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(onboardRes.body.data.otpauth_uri).toContain('otpauth://totp/');
    const adminSecret = onboardRes.body.data.secret as string;
    const mfaEnrollToken = onboardRes.body.data.mfa_enroll_token as string;

    // Reusing onboarding token fails
    const reuseOnboard = await request(app).post('/v1/auth/platform/onboarding/complete').send({
      token: adminToken,
      password: adminPassword,
    });
    expect(reuseOnboard.status).toBe(400);
    expect(reuseOnboard.body.error.code).toBe('INVALID_ONBOARDING_TOKEN');

    // Wrong TOTP fails enrollment confirmation
    const badConfirm = await request(app).post('/v1/auth/platform/mfa/enroll/confirm').send({
      mfa_enroll_token: mfaEnrollToken,
      code: '000000',
    });
    if (computeTotpCode(adminSecret, Math.floor(Date.now() / 30000)) !== '000000') {
      expect(badConfirm.status).toBe(401);
      expect(badConfirm.body.error.code).toBe('INVALID_MFA_CODE');
    }

    // Valid TOTP activates account & issues initial session
    const validEnrollCode = computeTotpCode(adminSecret, Math.floor(Date.now() / 30000));
    const confirmRes = await request(app).post('/v1/auth/platform/mfa/enroll/confirm').send({
      mfa_enroll_token: mfaEnrollToken,
      code: validEnrollCode,
    });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.account.status).toBe('active');
    expect(confirmRes.body.data.account.mfa_enabled_at).toBeTruthy();
    expect(confirmRes.body.data.permissions).toEqual([
      'platform.auth.manage',
      'platform.roles.manage',
    ]);
    expect(confirmRes.body.data.account.password_hash).toBeUndefined();
    expect(confirmRes.body.data.account.mfa_secret_encrypted).toBeUndefined();

    // 5. Login requires mandatory MFA before issuing session
    const loginRes = await request(app).post('/v1/auth/platform/login').send({
      email: adminEmail,
      password: adminPassword,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.mfa_required).toBe(true);
    expect(loginRes.body.data.access_token).toBeUndefined();

    const mfaCode = computeTotpCode(adminSecret, Math.floor(Date.now() / 30000));
    const verifyRes = await request(app).post('/v1/auth/platform/mfa/verify').send({
      mfa_token: loginRes.body.data.mfa_token,
      code: mfaCode,
    });
    expect(verifyRes.status).toBe(200);
    const setCookieHeader = verifyRes.headers['set-cookie'];
    const cookieStr = Array.isArray(setCookieHeader) ? setCookieHeader.join(';') : (setCookieHeader ?? '');
    expect(cookieStr).toContain('sc_platform_refresh=');

    const accessToken = verifyRes.body.data.access_token as string;
    const refreshToken1 = verifyRes.body.data.refresh_token as string;

    // 6. GET /me & GET /sessions via RLS
    const meRes = await request(app)
      .get('/v1/auth/platform/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.account.email).toBe(adminEmail);
    expect(meRes.body.data.permissions).toEqual(['platform.auth.manage', 'platform.roles.manage']);

    const sessionsRes = await request(app)
      .get('/v1/auth/platform/sessions')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.data.sessions.length).toBeGreaterThanOrEqual(2);

    // 7. Refresh rotation via cookie & replay denial + explicit session revocation
    const refreshCookie = (Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader ?? '')
      .split(';')[0]!;
    const refreshRes = await request(app)
      .post('/v1/auth/platform/refresh')
      .set('Cookie', [refreshCookie])
      .send({});
    expect(refreshRes.status).toBe(200);
    let accessToken2 = refreshRes.body.data.access_token as string;
    let refreshToken2 = refreshRes.body.data.refresh_token as string;
    const session2Id = refreshRes.body.data.session.id as string;
    expect(refreshToken2).not.toBe(refreshToken1);

    const secondRotation = await request(app).post('/v1/auth/platform/refresh')
      .send({ refresh_token: refreshToken2 }).expect(200);
    accessToken2 = secondRotation.body.data.access_token;
    refreshToken2 = secondRotation.body.data.refresh_token;

    const concurrent = await Promise.all([0, 1].map(() => request(app)
      .post('/v1/auth/platform/refresh').send({ refresh_token: refreshToken2 })));
    expect(concurrent.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(concurrent.find((r) => r.status === 401)!.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    accessToken2 = concurrent.find((r) => r.status === 200)!.body.data.access_token;
    refreshToken2 = concurrent.find((r) => r.status === 200)!.body.data.refresh_token;

    // Replay of old refresh token is rejected
    const replayRes = await request(app)
      .post('/v1/auth/platform/refresh')
      .send({ refresh_token: refreshToken1 });
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Replay-revoked sessions cannot manage sessions or use access/refresh tokens.
    await request(app)
      .delete(`/v1/auth/platform/sessions/${session2Id}`)
      .set('Authorization', `Bearer ${accessToken2}`)
      .expect(401);

    const revokedMe = await request(app)
      .get('/v1/auth/platform/me')
      .set('Authorization', `Bearer ${accessToken2}`);
    expect(revokedMe.status).toBe(401);
    expect(revokedMe.body.error.code).toBe('SESSION_REVOKED');

    await request(app)
      .post('/v1/auth/platform/refresh')
      .send({ refresh_token: refreshToken2 })
      .expect(401);

    // Use the first enrollment session token for RBAC tests
    const adminTokenForRbac = confirmRes.body.data.access_token as string;

    // 8. Provision a limited-privilege support staff account via HTTP RBAC API
    const supportEmail = `support.staff.${suffix}@example.com`;
    const provisionSupportRes = await request(app)
      .post('/v1/platform/rbac/accounts')
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({
        first_name: 'Rohan',
        last_name: 'Verma',
        email: supportEmail,
        role_ids: [supportRole.id],
      });
    expect(provisionSupportRes.status).toBe(201);
    const supportAuthId = provisionSupportRes.body.data.account.id as string;
    createdAuthIds.push(supportAuthId);

    const supportOnboard = await request(app)
      .post('/v1/auth/platform/onboarding/complete')
      .send({
        token: latestOnboardingToken(supportAuthId),
        password: 'SupportPass123!',
      });
    expect(supportOnboard.status).toBe(200);
    const supportCode = computeTotpCode(
      supportOnboard.body.data.secret as string,
      Math.floor(Date.now() / 30000),
    );
    const supportConfirm = await request(app)
      .post('/v1/auth/platform/mfa/enroll/confirm')
      .send({
        mfa_enroll_token: supportOnboard.body.data.mfa_enroll_token,
        code: supportCode,
      });
    expect(supportConfirm.status).toBe(200);
    const supportAccessToken = supportConfirm.body.data.access_token as string;

    // Support user is denied RBAC management operations
    const supportCreateRole = await request(app)
      .post('/v1/platform/rbac/roles')
      .set('Authorization', `Bearer ${supportAccessToken}`)
      .send({ name: `Unauthorized Role ${suffix}` });
    expect(supportCreateRole.status).toBe(403);
    expect(supportCreateRole.body.error.code).toBe('PLATFORM_PERMISSION_DENIED');

    // 9. Admin creates custom role, updates permissions, and assigns to support user
    const customRoleRes = await request(app)
      .post('/v1/platform/rbac/roles')
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({
        name: `Auditor ${suffix}`,
        description: 'Custom role',
        permission_ids: [authManagePerm.id],
      });
    expect(customRoleRes.status).toBe(201);
    const customRoleId = customRoleRes.body.data.role.id as string;
    createdRoleIds.push(customRoleId);

    // H2: a delegated manager cannot acquire or delegate permissions they lack.
    const plansPerm = (seededPerms ?? []).find((p) => p.key === 'plans.manage')!;
    const delegatedDb = userDb(adminTokenForRbac);
    await request(app).put(`/v1/platform/rbac/roles/${customRoleId}/permissions`)
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({ permission_ids: [plansPerm.id] }).expect(403);
    const escalation = await delegatedDb.rpc('set_platform_role_permissions', {
      p_role_id: customRoleId, p_permission_ids: [plansPerm.id],
    });
    expect(escalation.error?.message).toContain('PRIVILEGE_ESCALATION');
    await request(app).put(`/v1/platform/rbac/accounts/${supportAuthId}/roles`)
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({ role_ids: [superAdminRole.id] }).expect(403);
    expect((await delegatedDb.rpc('set_platform_auth_roles', {
      p_auth_id: supportAuthId, p_role_ids: [superAdminRole.id],
    })).error?.message).toContain('SUPER_ADMIN_PROTECTED');
    expect((await delegatedDb.from('platform_auth_roles').insert({ auth_id: supportAuthId, role_id: superAdminRole.id })).error).not.toBeNull();
    expect((await delegatedDb.from('platform_role_permissions').insert({ role_id: customRoleId, permission_id: plansPerm.id })).error).not.toBeNull();
    expect((await delegatedDb.rpc('set_platform_role_permissions', {
      p_role_id: superAdminRole.id, p_permission_ids: [],
    })).error?.message).toContain('SUPER_ADMIN_PROTECTED');
    const protectedAccount = await adminDb().from('platform_auth_roles').select('auth_id').eq('role_id', superAdminRole.id).limit(1).single();
    expect(protectedAccount.error).toBeNull();
    expect((await delegatedDb.rpc('set_platform_auth_roles', {
      p_auth_id: protectedAccount.data!.auth_id, p_role_ids: [],
    })).error?.message).toContain('SUPER_ADMIN_PROTECTED');
    expect((await delegatedDb.rpc('create_platform_account', {
      p_first_name: 'Forged', p_last_name: 'Actor', p_email: `forged.${suffix}@example.com`,
      p_phone: '', p_role_ids: [superAdminRole.id], p_activation_token_hash: 'not-a-token',
      p_activation_expires_at: new Date(Date.now() + 60_000).toISOString(),
      p_actor_auth_id: protectedAccount.data!.auth_id,
    })).error?.code).toBe('42501');
    const forgedActor = await request(app).post('/v1/platform/rbac/accounts')
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({ first_name: 'Forged', last_name: 'Actor', email: `forged.${suffix}@example.com`,
        role_ids: [superAdminRole.id], actor_auth_id: protectedAccount.data!.auth_id }).expect(403);
    expect(forgedActor.body.error.code).toBe('SUPER_ADMIN_PROTECTED');

    const assignRoleRes = await request(app)
      .put(`/v1/platform/rbac/accounts/${supportAuthId}/roles`)
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({ role_ids: [customRoleId] });
    expect(assignRoleRes.status).toBe(200);

    // 10. System role & super_admin permission safeguards enforced
    const archiveSystemRole = await request(app)
      .patch(`/v1/platform/rbac/roles/${salesRole.id}`)
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({ status: 'archived' });
    expect(archiveSystemRole.status).toBe(403);
    expect(archiveSystemRole.body.error.code).toBe('SYSTEM_ROLE_PROTECTED');

    const stripSuperAdminPerms = await request(app)
      .put(`/v1/platform/rbac/roles/${superAdminRole.id}/permissions`)
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({ permission_ids: [] });
    expect(stripSuperAdminPerms.status).toBe(403);
    expect(stripSuperAdminPerms.body.error.code).toBe('SUPER_ADMIN_PROTECTED');

    // 11. Cross-boundary isolation: platform token cannot access institute endpoints or RLS data
    const platformOnInstituteEndpoint = await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${adminTokenForRbac}`);
    expect(platformOnInstituteEndpoint.status).toBe(401);

    const platformOnInstitutesList = await request(app)
      .get('/v1/institutes')
      .set('Authorization', `Bearer ${adminTokenForRbac}`);
    expect(platformOnInstitutesList.status).toBe(401);

    const { data: leakedInstitutes } = await userDb(adminTokenForRbac)
      .from('institutes')
      .select('id')
      .limit(5);
    expect(leakedInstitutes ?? []).toEqual([]);

    // Institute token cannot access platform endpoints or platform tables
    const forgedInstituteJwt = signJwt(
      {
        sub: adminAuthId,
        role: 'authenticated',
        aud: INSTITUTE_JWT_AUDIENCE,
        iss: INSTITUTE_JWT_ISSUER,
        session_id: confirmRes.body.data.session.id,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 300,
        app_metadata: { actor_type: 'institute' },
      },
      env.SUPABASE_JWT_SECRET!,
    );

    const instituteOnPlatformEndpoint = await request(app)
      .get('/v1/auth/platform/me')
      .set('Authorization', `Bearer ${forgedInstituteJwt}`);
    expect(instituteOnPlatformEndpoint.status).toBe(401);

    const { data: leakedPlatformAuth } = await userDb(forgedInstituteJwt)
      .from('platform_auth')
      .select('id')
      .limit(5);
    expect(leakedPlatformAuth ?? []).toEqual([]);

    // 12. Change password revokes other sessions and enforces new password on login
    const newAdminPassword = 'PlatformPass456!';
    await request(app)
      .post('/v1/auth/platform/change-password')
      .set('Authorization', `Bearer ${adminTokenForRbac}`)
      .send({
        current_password: adminPassword,
        new_password: newAdminPassword,
      })
      .expect(204);

    await request(app)
      .post('/v1/auth/platform/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(401);

    const newLoginRes = await request(app)
      .post('/v1/auth/platform/login')
      .send({ email: adminEmail, password: newAdminPassword })
      .expect(200);
    expect(newLoginRes.body.data.mfa_required).toBe(true);

    // 13. Logout racing refresh revokes the session and any rotated successor.
    const [raceRefresh] = await Promise.all([
      request(app).post('/v1/auth/platform/refresh').send({ refresh_token: confirmRes.body.data.refresh_token }),
      request(app).post('/v1/auth/platform/logout')
        .set('Authorization', `Bearer ${adminTokenForRbac}`).expect(204),
    ]);
    expect([200, 401]).toContain(raceRefresh.status);
    const successor = raceRefresh.status === 200 ? raceRefresh.body.data : confirmRes.body.data;
    await request(app).get('/v1/auth/platform/me').set('Authorization', `Bearer ${successor.access_token}`).expect(401);
    await request(app).post('/v1/auth/platform/refresh').send({ refresh_token: successor.refresh_token }).expect(401);

    const afterLogoutMe = await request(app)
      .get('/v1/auth/platform/me')
      .set('Authorization', `Bearer ${adminTokenForRbac}`);
    expect(afterLogoutMe.status).toBe(401);
    expect(afterLogoutMe.body.error.code).toBe('SESSION_REVOKED');
  }, 60_000);
});
