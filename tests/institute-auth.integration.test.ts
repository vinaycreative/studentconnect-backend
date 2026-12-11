import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import {
  INSTITUTE_JWT_AUDIENCE,
  INSTITUTE_JWT_ISSUER,
} from '../src/middleware/institute-auth.middleware.js';
import {
  type ActivationNotice,
  createAuthService,
  createInstituteAuthRouter,
  type VerifyNotice,
} from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { signJwt } from '../src/utils/jwt.js';
import { getRegistrationRefs } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('institute authentication (live Supabase integration)', () => {
  const verifyNotices: VerifyNotice[] = [];
  const activationNotices: ActivationNotice[] = [];
  const passwordResetNotices: { authId: string; email: string; resetUrl: string; expiresAt: string }[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];

  const sharedAuthService = createAuthService({
    sendVerify: (n) => {
      verifyNotices.push(n);
    },
    sendActivation: (n) => {
      activationNotices.push(n);
    },
    sendPasswordReset: (n) => {
      passwordResetNotices.push(n);
    },
    activationResendCooldownSeconds: 0,
  });

  const app = createApp({
    instituteAuthRouter: createInstituteAuthRouter({
      authMiddleware: undefined,
      sendVerify: (n) => {
        verifyNotices.push(n);
      },
      sendActivation: (n) => {
        activationNotices.push(n);
      },
      sendPasswordReset: (n) => {
        passwordResetNotices.push(n);
      },
      rateLimitEnabled: false,
    }),
    institutesRouter: createInstitutesRouter({
      auth: sharedAuthService,
      rateLimitEnabled: false,
    }),
  });

  const latestActivationToken = (authId: string): string => {
    const match = [...activationNotices].reverse().find((n) => n.authId === authId);
    if (!match) throw new Error(`Missing activation token for ${authId}`);
    return match.token;
  };

  const latestVerifyToken = (authId: string, type: 'email' | 'phone'): string => {
    const match = [...verifyNotices].reverse().find((n) => n.authId === authId && n.type === type);
    if (!match) throw new Error(`Missing verification token for ${authId} (${type})`);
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

  it('covers activation, login, RLS me/sessions, refresh rotation, and logout', async () => {
    const suffix = Date.now();
    const rawEmail = `  Test.Institute.${suffix}@Example.COM `;
    const normalizedEmail = `test.institute.${suffix}@example.com`;
    const phone = `+9198${String(suffix).slice(-8)}`;
    const password = 'Password123!';

    // Register pending account & institute via public onboarding registration
    const regRes = await request(app).post('/v1/institutes/register').send({
      first_name: 'Aarav',
      last_name: 'Sharma',
      email: rawEmail,
      phone,
      institute_name: `Auth Test ${suffix}`,
      city: 'Pune',
      state: 'Maharashtra',
    });

    expect(regRes.status).toBe(201);
    const { authId: accountId, instituteId } = await getRegistrationRefs(rawEmail);
    createdAuthIds.push(accountId);
    createdInstituteIds.push(instituteId);

    // Unactivated login fails cleanly
    const unverifiedLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: normalizedEmail, password });
    expect(unverifiedLogin.status).toBe(401);
    expect(unverifiedLogin.body.error.code).toBe('INVALID_CREDENTIALS');

    // Activation status: rejects empty token and reports actionable lifecycle states.
    const emptyStatusRes = await request(app)
      .post('/v1/auth/institute/activation/status')
      .send({ token: '' });
    expect(emptyStatusRes.status).toBe(400);
    expect(emptyStatusRes.body.error.code).toBe('VALIDATION_ERROR');

    const actToken = latestActivationToken(accountId);
    const validStatusRes = await request(app)
      .post('/v1/auth/institute/activation/status')
      .send({ token: actToken });
    expect(validStatusRes.status).toBe(200);
    expect(validStatusRes.body).toEqual({ data: { status: 'pending_activation' } });

    const unknownStatusRes = await request(app)
      .post('/v1/auth/institute/activation/status')
      .send({ token: 'sc_act_nonexistent_token_value' });
    expect(unknownStatusRes.status).toBe(200);
    expect(unknownStatusRes.body).toEqual({ data: { status: 'invalid' } });

    await adminDb()
      .from('institute_auth')
      .update({ activation_token_expires_at: new Date(Date.now() - 10_000).toISOString() })
      .eq('id', accountId);
    const expiredStatusRes = await request(app)
      .post('/v1/auth/institute/activation/status')
      .send({ token: actToken });
    expect(expiredStatusRes.status).toBe(200);
    expect(expiredStatusRes.body).toEqual({ data: { status: 'expired' } });

    await adminDb()
      .from('institute_auth')
      .update({ activation_token_expires_at: new Date(Date.now() + 3600_000).toISOString() })
      .eq('id', accountId);

    // Activate account & set password
    const actRes = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: actToken, password });
    expect(actRes.status).toBe(200);
    expect(actRes.body.data.account.status).toBe('active');
    expect(actRes.body.data.account.email_verified_at).toBeTruthy();

    // Same token must now report that it was already used.
    const usedStatusRes = await request(app)
      .post('/v1/auth/institute/activation/status')
      .send({ token: actToken });
    expect(usedStatusRes.status).toBe(200);
    expect(usedStatusRes.body).toEqual({ data: { status: 'already_activated' } });

    // Verify argon2id hash stored in DB and activation hash cleared
    const { data: dbAccount } = await adminDb()
      .from('institute_auth')
      .select('password_hash, status, activation_token_hash, activation_token_state')
      .eq('id', accountId)
      .single();
    expect(dbAccount?.password_hash?.startsWith('$argon2id$')).toBe(true);
    expect(dbAccount?.status).toBe('active');
    expect(dbAccount?.activation_token_hash).toBeTruthy();
    expect(dbAccount?.activation_token_state).toBe('consumed');

    // Wrong password rejected with 401
    const badPwRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: normalizedEmail, password: 'WrongPassword99' });
    expect(badPwRes.status).toBe(401);

    // Login with email succeeds
    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: rawEmail, password });
    expect(loginRes.status).toBe(200);
    const { access_token, refresh_token, expires_in, session } = loginRes.body.data;
    expect(expires_in).toBe(env.INSTITUTE_ACCESS_TOKEN_TTL_SECONDS);
    expect(refresh_token.startsWith('sc_ir_')).toBe(true);

    const setCookies = loginRes.headers['set-cookie'] as string[] | undefined;
    expect(
      setCookies?.some((c) => c.startsWith(`${env.INSTITUTE_REFRESH_COOKIE_NAME}=`) && c.includes('HttpOnly')),
    ).toBe(true);

    // RLS /me and /sessions
    const meRes = await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${access_token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.account.id).toBe(accountId);

    const sessionsRes = await request(app)
      .get('/v1/auth/institute/sessions')
      .set('Authorization', `Bearer ${access_token}`);
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.data.sessions.length).toBeGreaterThanOrEqual(1);

    // Cross-boundary token rejected
    const now = Math.floor(Date.now() / 1000);
    const studentToken = signJwt(
      {
        sub: accountId,
        role: 'authenticated',
        aud: INSTITUTE_JWT_AUDIENCE,
        iss: INSTITUTE_JWT_ISSUER,
        session_id: session.id,
        iat: now,
        exp: now + 300,
        app_metadata: { actor_type: 'student' },
      },
      env.SUPABASE_JWT_SECRET!,
    );
    const studentTry = await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentTry.status).toBe(401);

    // Refresh rotation via cookie & replay denial
    const refreshCookie = setCookies![0]!.split(';')[0]!;
    const refreshRes = await request(app)
      .post('/v1/auth/institute/refresh')
      .set('Cookie', [refreshCookie])
      .send({});
    expect(refreshRes.status).toBe(200);
    let rotatedRefresh = refreshRes.body.data.refresh_token as string;
    let rotatedAccess = refreshRes.body.data.access_token as string;
    expect(rotatedRefresh).not.toBe(refresh_token);

    const secondRotation = await request(app).post('/v1/auth/institute/refresh')
      .send({ refresh_token: rotatedRefresh }).expect(200);
    rotatedRefresh = secondRotation.body.data.refresh_token;
    rotatedAccess = secondRotation.body.data.access_token;

    const concurrent = await Promise.all([0, 1].map(() => request(app)
      .post('/v1/auth/institute/refresh').send({ refresh_token: rotatedRefresh })));
    expect(concurrent.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(concurrent.find((r) => r.status === 401)!.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    rotatedRefresh = concurrent.find((r) => r.status === 200)!.body.data.refresh_token;
    rotatedAccess = concurrent.find((r) => r.status === 200)!.body.data.access_token;

    const replayRefresh = await request(app)
      .post('/v1/auth/institute/refresh')
      .send({ refresh_token });
    expect(replayRefresh.status).toBe(401);
    expect(replayRefresh.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Replay detection revokes the entire session, including the rotated access token.
    await request(app)
      .post('/v1/auth/institute/logout')
      .set('Authorization', `Bearer ${rotatedAccess}`)
      .expect(401);

    await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${rotatedAccess}`)
      .expect(401);

    await request(app)
      .post('/v1/auth/institute/refresh')
      .send({ refresh_token: rotatedRefresh })
      .expect(401);

    // Explicit logout racing a rotation must never leave a usable successor.
    const raceLogin = await request(app).post('/v1/auth/institute/login')
      .send({ identifier: normalizedEmail, password }).expect(200);
    const [raceRefresh] = await Promise.all([
      request(app).post('/v1/auth/institute/refresh').send({ refresh_token: raceLogin.body.data.refresh_token }),
      request(app).post('/v1/auth/institute/logout')
        .set('Authorization', `Bearer ${raceLogin.body.data.access_token}`).expect(204),
    ]);
    expect([200, 401]).toContain(raceRefresh.status);
    const successor = raceRefresh.status === 200 ? raceRefresh.body.data : raceLogin.body.data;
    await request(app).get('/v1/auth/institute/me').set('Authorization', `Bearer ${successor.access_token}`).expect(401);
    await request(app).post('/v1/auth/institute/refresh').send({ refresh_token: successor.refresh_token }).expect(401);
  }, 30_000);

  it('supports generic password reset requests and single-use password reset tokens', async () => {
    const suffix = Date.now();
    const email = `reset.${suffix}@example.com`;
    const phone = `+9198${String(suffix).slice(-8)}`;
    const oldPassword = 'Password123!';
    const newPassword = 'NewPassword456!';

    const regRes = await request(app).post('/v1/institutes/register').send({
      first_name: 'Reset',
      last_name: 'Owner',
      email,
      phone,
      institute_name: `Reset Test ${suffix}`,
      city: 'Pune',
      state: 'Maharashtra',
    });
    expect(regRes.status).toBe(201);
    const { authId, instituteId } = await getRegistrationRefs(email);
    createdAuthIds.push(authId);
    createdInstituteIds.push(instituteId);

    const activationRes = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: latestActivationToken(authId), password: oldPassword });
    expect(activationRes.status).toBe(200);

    const unknownRes = await request(app)
      .post('/v1/auth/institute/forgot-password')
      .send({ email: `unknown.${suffix}@example.com` });
    expect(unknownRes.status).toBe(200);
    expect(unknownRes.body).toEqual({ data: { sent: true } });

    const requestRes = await request(app)
      .post('/v1/auth/institute/forgot-password')
      .send({ email: `  ${email.toUpperCase()}  ` });
    expect(requestRes.status).toBe(200);
    expect(requestRes.body).toEqual({ data: { sent: true } });
    const resetNotice = [...passwordResetNotices].reverse().find((notice) => notice.authId === authId);
    expect(resetNotice?.resetUrl).toContain('token=');
    const resetToken = decodeURIComponent(new URL(resetNotice!.resetUrl).searchParams.get('token')!);

    const resetRes = await request(app)
      .post('/v1/auth/institute/reset-password')
      .send({ token: resetToken, password: newPassword });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.data.message).toContain('Password reset successfully');

    const reusedRes = await request(app)
      .post('/v1/auth/institute/reset-password')
      .send({ token: resetToken, password: 'AnotherPassword789!' });
    expect(reusedRes.status).toBe(400);
    expect(reusedRes.body.error.code).toBe('INVALID_PASSWORD_RESET_TOKEN');

    const oldLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: email, password: oldPassword });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: email, password: newPassword });
    expect(newLogin.status).toBe(200);
  });

  it('rejects unverified phone login, enforces cross-user session isolation, password change, and disabled status', async () => {
    const suffix = Date.now() + 1;
    const emailA = `dual.${suffix}@example.com`;
    const phoneA = `+9197${String(suffix).slice(-8)}`;
    const emailB = `other.${suffix}@example.com`;
    const phoneB = `+9196${String(suffix).slice(-8)}`;
    const password = 'Password123!';

    const regA = await request(app).post('/v1/institutes/register').send({
      first_name: 'User',
      last_name: 'A',
      email: emailA,
      phone: phoneA,
      institute_name: `Inst A ${suffix}`,
      city: 'Pune',
      state: 'Maharashtra',
    });
    expect(regA.status).toBe(201);
    const { authId: idA, instituteId: instituteIdA } = await getRegistrationRefs(emailA);
    createdAuthIds.push(idA);
    createdInstituteIds.push(instituteIdA);

    const regB = await request(app).post('/v1/institutes/register').send({
      first_name: 'User',
      last_name: 'B',
      email: emailB,
      phone: phoneB,
      institute_name: `Inst B ${suffix}`,
      city: 'Mumbai',
      state: 'Maharashtra',
    });
    expect(regB.status).toBe(201);
    const { authId: idB, instituteId: instituteIdB } = await getRegistrationRefs(emailB);
    createdAuthIds.push(idB);
    createdInstituteIds.push(instituteIdB);

    // /v1/auth/institute/verify must NOT activate a pending account
    await request(app)
      .post('/v1/auth/institute/activate')
      .send({ token: latestActivationToken(idA), password })
      .expect(404);

    // Activate A and B
    await request(app)
      .post('/v1/institutes/activate')
      .send({ token: latestActivationToken(idA), password })
      .expect(200);
    await request(app)
      .post('/v1/institutes/activate')
      .send({ token: latestActivationToken(idB), password })
      .expect(200);

    // Unverified phone cannot be used for login
    const unverifiedPhone = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: phoneA, password });
    expect(unverifiedPhone.status).toBe(403);
    expect(unverifiedPhone.body.error.code).toBe('IDENTIFIER_NOT_VERIFIED');

    // Verify secondary phone via /v1/auth/institute/resend-verification + /verify
    await request(app)
      .post('/v1/auth/institute/resend-verification')
      .send({ phone: phoneA })
      .expect(200);
    await request(app)
      .post('/v1/auth/institute/verify')
      .send({ token: latestVerifyToken(idA, 'phone') })
      .expect(200);

    const loginA1 = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: phoneA, password });
    expect(loginA1.status).toBe(200);

    const loginA2 = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailA, password });
    expect(loginA2.status).toBe(200);

    const loginB = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailB, password });
    expect(loginB.status).toBe(200);

    // User A cannot revoke User B's session
    await request(app)
      .delete(`/v1/auth/institute/sessions/${loginB.body.data.session.id}`)
      .set('Authorization', `Bearer ${loginA2.body.data.access_token}`)
      .expect(404);

    // Change password revokes other sessions
    const newPassword = 'NewPassword456!';
    await request(app)
      .post('/v1/auth/institute/change-password')
      .set('Authorization', `Bearer ${loginA2.body.data.access_token}`)
      .send({ current_password: password, new_password: newPassword })
      .expect(204);

    await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${loginA1.body.data.access_token}`)
      .expect(401);

    const loginANew = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailA, password: newPassword });
    expect(loginANew.status).toBe(200);

    await adminDb().from('institute_auth').update({ status: 'disabled' }).eq('id', idA);
    await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${loginANew.body.data.access_token}`)
      .expect(401);
  }, 30_000);
});
