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
  createInstituteAuthRouter,
  type VerificationNotification,
} from '../src/modules/auth/institute/index.js';
import { signHs256Jwt } from '../src/utils/jwt.js';
import { generateUuidV7 } from '../src/utils/uuid.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('institute authentication (live Supabase integration)', () => {
  const notifications: VerificationNotification[] = [];
  const createdAuthIds: string[] = [];

  const app = createApp({
    instituteAuthRouter: createInstituteAuthRouter({
      notifier: {
        sendVerification(n) {
          notifications.push(n);
        },
      },
      rateLimitEnabled: false,
    }),
  });

  function popLatestToken(authId: string, identifierType: 'email' | 'phone'): string {
    const found = [...notifications]
      .reverse()
      .find((n) => n.authId === authId && n.identifierType === identifierType);
    if (!found) {
      throw new Error(`Missing verification token for ${authId} (${identifierType})`);
    }
    return found.token;
  }

  afterAll(async () => {
    if (createdAuthIds.length > 0) {
      await adminDb().from('institute_auth').delete().in('id', createdAuthIds);
    }
  }, 15_000);

  it('covers registration, verification, login, RLS me/sessions, refresh rotation, and logout', async () => {
    const suffix = Date.now();
    const rawEmail = `  Test.Institute.${suffix}@Example.COM `;
    const normalizedEmail = `test.institute.${suffix}@example.com`;
    const password = 'Password123!';

    // 1. Register pending account
    const regRes = await request(app)
      .post('/v1/auth/institute/register')
      .send({ email: rawEmail, password });

    expect(regRes.status).toBe(201);
    expect(regRes.body.data.verification_required).toBe(true);
    const accountId = regRes.body.data.account.id as string;
    createdAuthIds.push(accountId);
    expect(regRes.body.data.account.email).toBe(normalizedEmail);
    expect(regRes.body.data.account.status).toBe('pending');
    expect(regRes.body.data.account.email_verified_at).toBeNull();
    expect(regRes.body.data.account.password_hash).toBeUndefined();

    // Verify argon2id hash stored in DB
    const { data: dbAccount } = await adminDb()
      .from('institute_auth')
      .select('password_hash, status')
      .eq('id', accountId)
      .single();
    expect(dbAccount?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(dbAccount?.status).toBe('pending');

    // 2. Duplicate registration rejected with 409
    const dupRes = await request(app)
      .post('/v1/auth/institute/register')
      .send({ email: normalizedEmail.toUpperCase(), password });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('ACCOUNT_ALREADY_EXISTS');

    // 3. Unverified login rejected with 403 IDENTIFIER_NOT_VERIFIED
    const unverifiedLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: normalizedEmail, password });
    expect(unverifiedLogin.status).toBe(403);
    expect(unverifiedLogin.body.error.code).toBe('IDENTIFIER_NOT_VERIFIED');

    // 4. Resend verification & verify identifier
    const resendRes = await request(app)
      .post('/v1/auth/institute/resend-verification')
      .send({ email: normalizedEmail });
    expect(resendRes.status).toBe(200);
    expect(resendRes.body).toEqual({ data: { sent: true } });

    const resendUnknown = await request(app)
      .post('/v1/auth/institute/resend-verification')
      .send({ email: `nonexistent.${suffix}@example.com` });
    expect(resendUnknown.status).toBe(200);

    const verifyToken = popLatestToken(accountId, 'email');
    const verifyRes = await request(app)
      .post('/v1/auth/institute/verify')
      .send({ token: verifyToken });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.account.status).toBe('active');
    expect(verifyRes.body.data.account.email_verified_at).toBeTruthy();

    // Replay verification token rejected (single-use)
    const replayVerify = await request(app)
      .post('/v1/auth/institute/verify')
      .send({ token: verifyToken });
    expect(replayVerify.status).toBe(409);
    expect(replayVerify.body.error.code).toBe('ALREADY_VERIFIED');

    // 5. Wrong password rejected with 401
    const badPwRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: normalizedEmail, password: 'WrongPassword99' });
    expect(badPwRes.status).toBe(401);
    expect(badPwRes.body.error.code).toBe('INVALID_CREDENTIALS');

    // 6. Verified login issues access JWT, refresh token, and HttpOnly cookie
    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: rawEmail, password });
    expect(loginRes.status).toBe(200);
    const { access_token, refresh_token, expires_in, session, account } = loginRes.body.data;
    expect(typeof access_token).toBe('string');
    expect(typeof refresh_token).toBe('string');
    expect(refresh_token.startsWith('sc_ir_')).toBe(true);
    expect(expires_in).toBe(env.INSTITUTE_ACCESS_TOKEN_TTL_SECONDS);
    expect(account.id).toBe(accountId);
    expect(account.last_login_at).toBeTruthy();
    expect(session.id).toBeTruthy();
    expect(session.refresh_token_hash).toBeUndefined();

    const setCookies = loginRes.headers['set-cookie'] as string[] | undefined;
    expect(setCookies?.some((c) => c.startsWith(`${env.INSTITUTE_REFRESH_COOKIE_NAME}=`) && c.includes('HttpOnly'))).toBe(
      true,
    );

    // 7. Using access token as verification token fails domain separation
    const crossUseVerify = await request(app)
      .post('/v1/auth/institute/verify')
      .send({ token: access_token });
    expect(crossUseVerify.status).toBe(400);
    expect(crossUseVerify.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');

    // 8. Authenticated /me & /sessions hit real userDb(access_token) + Supabase RLS
    const meRes = await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${access_token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.account.id).toBe(accountId);
    expect(meRes.body.data.account.password_hash).toBeUndefined();

    const sessionsRes = await request(app)
      .get('/v1/auth/institute/sessions')
      .set('Authorization', `Bearer ${access_token}`);
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.body.data.sessions).toHaveLength(1);
    expect(sessionsRes.body.data.sessions[0].id).toBe(session.id);
    expect(sessionsRes.body.data.sessions[0].is_current).toBe(true);

    // 9. Cross-boundary JWT (actor_type: 'student') signed with same secret is rejected
    const now = Math.floor(Date.now() / 1000);
    const studentToken = signHs256Jwt(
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
    expect(studentTry.body.error.code).toBe('INVALID_TOKEN');

    // 10. Refresh rotation via cookie works & invalidates previous refresh token
    const refreshCookie = setCookies![0]!.split(';')[0]!;
    const refreshRes = await request(app)
      .post('/v1/auth/institute/refresh')
      .set('Cookie', [refreshCookie])
      .send({});
    expect(refreshRes.status).toBe(200);
    const rotatedRefreshToken = refreshRes.body.data.refresh_token as string;
    const rotatedAccessToken = refreshRes.body.data.access_token as string;
    expect(rotatedRefreshToken).not.toBe(refresh_token);

    // Replaying previous refresh token fails
    const replayRefresh = await request(app)
      .post('/v1/auth/institute/refresh')
      .send({ refresh_token });
    expect(replayRefresh.status).toBe(401);
    expect(replayRefresh.body.error.code).toBe('INVALID_REFRESH_TOKEN');

    // 11. Logout revokes current session & invalidates both access & refresh tokens
    const logoutRes = await request(app)
      .post('/v1/auth/institute/logout')
      .set('Authorization', `Bearer ${rotatedAccessToken}`);
    expect(logoutRes.status).toBe(204);

    const afterLogoutMe = await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${rotatedAccessToken}`);
    expect(afterLogoutMe.status).toBe(401);
    expect(afterLogoutMe.body.error.code).toBe('SESSION_REVOKED');

    const afterLogoutRefresh = await request(app)
      .post('/v1/auth/institute/refresh')
      .send({ refresh_token: rotatedRefreshToken });
    expect(afterLogoutRefresh.status).toBe(401);
    expect(afterLogoutRefresh.body.error.code).toBe('SESSION_REVOKED');
  }, 30_000);

  it('enforces identifier-specific verification, cross-user session isolation, password change, and disabled status', async () => {
    const suffix = Date.now() + 1;
    const emailA = `dual.${suffix}@example.com`;
    const phoneA = `+9198${String(suffix).slice(-8)}`;
    const emailB = `other.${suffix}@example.com`;
    const password = 'Password123!';

    // Register User A with both email & phone
    const regA = await request(app)
      .post('/v1/auth/institute/register')
      .send({ email: emailA, phone: phoneA, password });
    expect(regA.status).toBe(201);
    const idA = regA.body.data.account.id as string;
    createdAuthIds.push(idA);

    // Register User B
    const regB = await request(app)
      .post('/v1/auth/institute/register')
      .send({ email: emailB, password });
    expect(regB.status).toBe(201);
    const idB = regB.body.data.account.id as string;
    createdAuthIds.push(idB);

    // Verify only User A's email
    await request(app)
      .post('/v1/auth/institute/verify')
      .send({ token: popLatestToken(idA, 'email') })
      .expect(200);

    // Logging in with unverified phone is still rejected even though account is active
    const unverifiedPhoneLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: phoneA, password });
    expect(unverifiedPhoneLogin.status).toBe(403);
    expect(unverifiedPhoneLogin.body.error.code).toBe('IDENTIFIER_NOT_VERIFIED');

    // Verify phone -> login with phone succeeds
    await request(app)
      .post('/v1/auth/institute/verify')
      .send({ token: popLatestToken(idA, 'phone') })
      .expect(200);

    const loginA1 = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: phoneA, password });
    expect(loginA1.status).toBe(200);

    const loginA2 = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailA, password });
    expect(loginA2.status).toBe(200);

    // Verify & login User B
    await request(app)
      .post('/v1/auth/institute/verify')
      .send({ token: popLatestToken(idB, 'email') })
      .expect(200);
    const loginB = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailB, password });
    expect(loginB.status).toBe(200);

    // User A cannot revoke User B's session (IDOR protection)
    const crossRevoke = await request(app)
      .delete(`/v1/auth/institute/sessions/${loginB.body.data.session.id}`)
      .set('Authorization', `Bearer ${loginA2.body.data.access_token}`);
    expect(crossRevoke.status).toBe(404);
    expect(crossRevoke.body.error.code).toBe('SESSION_NOT_FOUND');

    // Non-UUID sessionId returns 400
    const badParam = await request(app)
      .delete(`/v1/auth/institute/sessions/${generateUuidV7().slice(0, 8)}`)
      .set('Authorization', `Bearer ${loginA2.body.data.access_token}`);
    expect(badParam.status).toBe(400);

    // Change password on session A2 revokes session A1
    const newPassword = 'NewPassword456!';
    const changeRes = await request(app)
      .post('/v1/auth/institute/change-password')
      .set('Authorization', `Bearer ${loginA2.body.data.access_token}`)
      .send({ current_password: password, new_password: newPassword });
    expect(changeRes.status).toBe(204);

    // Session A1 is now revoked
    const a1Me = await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${loginA1.body.data.access_token}`);
    expect(a1Me.status).toBe(401);
    expect(a1Me.body.error.code).toBe('SESSION_REVOKED');

    // Old password rejected, new password works
    await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailA, password })
      .expect(401);

    const loginANew = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailA, password: newPassword });
    expect(loginANew.status).toBe(200);

    // Disabling account blocks login, /me (via RLS), and refresh
    await adminDb().from('institute_auth').update({ status: 'disabled' }).eq('id', idA);

    const disabledMe = await request(app)
      .get('/v1/auth/institute/me')
      .set('Authorization', `Bearer ${loginANew.body.data.access_token}`);
    expect(disabledMe.status).toBe(401);

    const disabledLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: emailA, password: newPassword });
    expect(disabledLogin.status).toBe(403);
    expect(disabledLogin.body.error.code).toBe('ACCOUNT_DISABLED');

    const disabledRefresh = await request(app)
      .post('/v1/auth/institute/refresh')
      .send({ refresh_token: loginANew.body.data.refresh_token });
    expect(disabledRefresh.status).toBe(403);
    expect(disabledRefresh.body.error.code).toBe('ACCOUNT_DISABLED');
  }, 30_000);
});
