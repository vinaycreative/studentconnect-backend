import request from 'supertest';
import argon2 from 'argon2';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { createStudentAuthRouter, type StudentEmailNotice } from '../src/modules/auth/student/student-auth.routes.js';
import { getRegistrationRefs } from './helpers/registration.js';

const live = Boolean(env.SUPABASE_URL && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const suite = live ? describe : describe.skip;

suite('student authentication API (local Supabase integration)', () => {
  const activations: ActivationNotice[] = []; const emails: StudentEmailNotice[] = [];
  const authService = createAuthService({ sendActivation: (notice) => { activations.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth: authService, sendActivation: (notice) => { activations.push(notice); }, rateLimitEnabled: false }), studentAuthRouter: createStudentAuthRouter({ sendEmail: (notice) => { emails.push(notice); } }) });
  const ids: string[] = []; const studentIds: string[] = []; const instituteIds: string[] = [];
  const emailedToken = (notice: StudentEmailNotice) => new URL(notice.text.match(/https?:\/\/[^\s]+/)![0].replace(/[.,]+$/, '')).searchParams.get('token')!;
  afterAll(async () => { if (studentIds.length) await adminDb().from('students').delete().in('id', studentIds); if (ids.length) await adminDb().from('student_auth').delete().in('id', ids); for (const id of instituteIds) await adminDb().from('institutes').update({ status: 'deactivated' }).eq('id', id); });

  const registerOwner = async (suffix: string) => {
    const email = `student-auth-owner-${suffix}@example.test`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Auth', last_name: 'Owner', email, phone: `+9191${String(Date.now()).slice(-8)}`, institute_name: `Auth test ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email); ids.push(refs.authId); instituteIds.push(refs.instituteId);
    const notice = [...activations].reverse().find((n) => n.authId === refs.authId); expect(notice).toBeTruthy();
    const activated = await request(app).post('/v1/institutes/activate').send({ token: notice!.token, password: 'OwnerPassword123!' }).expect(200);
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('authorization', `Bearer ${activated.body.data.access_token as string}`).send({}).expect(200);
    return { ...refs, token: activated.body.data.access_token as string };
  };

  it('logs in with login code, authenticates identity, rotates refresh, rejects reuse and logs out', async () => {
    const suffix = `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
    const { data: account, error } = await adminDb().from('student_auth').insert({ login_code: `SC${suffix}`, email: `student-${suffix}@example.test`, password_hash: await argon2.hash('Student-password-123!'), email_verified_at: new Date().toISOString(), status: 'active' }).select('id').single();
    expect(error).toBeNull(); expect(account).toBeTruthy(); ids.push(account!.id);
    const { data: institute, error: instituteError } = await adminDb().from('institutes').select('id').limit(1).single();
    expect(instituteError).toBeNull();
    const { data: student, error: studentError } = await adminDb().from('students').insert({ institute_id: institute!.id, student_code: `AUTH-${suffix}`, first_name: 'Auth', status: 'active', auth_id: account!.id }).select('id').single();
    expect(studentError).toBeNull(); studentIds.push(student!.id);
    const login = await request(app).post('/v1/auth/student/login').send({ identifier: `SC${suffix}`, password: 'Student-password-123!' }).expect(200);
    const access = login.body.data.access_token as string;
    const me = await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${access}`).expect(200);
    expect(me.body.data.auth_id).toBe(account!.id);
    const emailLogin = await request(app).post('/v1/auth/student/login').send({ identifier: `student-${suffix}@example.test`, password: 'Student-password-123!' }).expect(200);
    await request(app).post('/v1/auth/student/change-password').set('authorization', `Bearer ${emailLogin.body.data.access_token as string}`).send({ current_password: 'Student-password-123!', new_password: 'Student-password-456!' }).expect(200);
    const updatedLogin = await request(app).post('/v1/auth/student/login').send({ identifier: `SC${suffix}`, password: 'Student-password-456!' }).expect(200);
    const rotated = await request(app).post('/v1/auth/student/refresh').send({ refresh_token: updatedLogin.body.data.refresh_token as string }).expect(200);
    await request(app).post('/v1/auth/student/logout').set('authorization', `Bearer ${rotated.body.data.access_token as string}`).expect(200);
    await request(app).post('/v1/auth/student/refresh').send({ refresh_token: updatedLogin.body.data.refresh_token as string }).expect(401);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${rotated.body.data.access_token as string}`).expect(401);
  });

  it('verifies CRM activation, recovery, membership restrictions, tenant isolation, and shared identity protection', async () => {
    const suffix = `${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
    const ownerA = await registerOwner(`${suffix}a`); const ownerB = await registerOwner(`${suffix}b`);
    const makeStudent = async (instituteId: string, code: string, email: string | null) => {
      const { data, error } = await adminDb().from('students').insert({ institute_id: instituteId, student_code: code, first_name: 'Portal', email, status: 'active' }).select('id').single();
      if (error || !data) throw error ?? new Error('Student fixture creation failed'); studentIds.push(data.id); return data.id;
    };
    const studentId = await makeStudent(ownerA.instituteId, `PORTAL-${suffix}`, `portal-${suffix}@example.test`);
    const accessUrl = `/v1/auth/student/manage/${ownerA.instituteId}/students/${studentId}/access`;
    const activationResponse = await request(app).post(`${accessUrl}/activate`).set('authorization', `Bearer ${ownerA.token}`).send({}).expect(201);
    expect(activationResponse.body.data.account_status).toBe('pending');
    const loginCode = activationResponse.body.data.login_code as string;
    const account = await adminDb().from('students').select('auth_id').eq('id', studentId).single();
    const authId = account.data!.auth_id!; ids.push(authId);
    const readStatus = await request(app).get(accessUrl).set('authorization', `Bearer ${ownerA.token}`);
    expect(readStatus.status, JSON.stringify(readStatus.body)).toBe(200);
    expect(readStatus.body.data.student_auth.status).toBe('pending');
    await request(app).get(`/v1/auth/student/manage/${ownerB.instituteId}/students/${studentId}/access`).set('authorization', `Bearer ${ownerB.token}`).expect(404);

    const initialToken = emailedToken(emails.at(-1)!);
    await adminDb().from('student_auth').update({ activation_expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', authId);
    await request(app).post('/v1/auth/student/activate').send({ token: initialToken, password: 'Student-password-123!' }).expect(400);
    await request(app).post(`${accessUrl}/activation/regenerate`).set('authorization', `Bearer ${ownerA.token}`).send({}).expect(200);
    const replacementToken = emailedToken(emails.at(-1)!);
    await request(app).post('/v1/auth/student/activate').send({ token: initialToken, password: 'Student-password-123!' }).expect(400);
    await request(app).post('/v1/auth/student/activate').send({ token: replacementToken, password: 'Student-password-123!' }).expect(200);
    await request(app).post('/v1/auth/student/activate').send({ token: replacementToken, password: 'Student-password-123!' }).expect(400);
    const login = await request(app).post('/v1/auth/student/login').send({ identifier: loginCode, password: 'Student-password-123!' }).expect(200);
    const studentAccess = login.body.data.access_token as string;

    await request(app).patch(`${accessUrl}/restriction`).set('authorization', `Bearer ${ownerA.token}`).send({ restricted: true }).expect(200);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${studentAccess}`).expect(401);
    await request(app).patch(`${accessUrl}/restriction`).set('authorization', `Bearer ${ownerA.token}`).send({ restricted: false }).expect(200);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${studentAccess}`).expect(200);

    const beforeReset = await request(app).post('/v1/auth/student/login').send({ identifier: `portal-${suffix}@example.test`, password: 'Student-password-123!' }).expect(200);
    const resetSessionAccess = beforeReset.body.data.access_token as string;
    await request(app).post('/v1/auth/student/forgot-password').send({ email: `portal-${suffix}@example.test` }).expect(200);
    const resetToken = emailedToken(emails.at(-1)!);
    await adminDb().from('student_auth').update({ password_reset_expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', authId);
    await request(app).post('/v1/auth/student/reset-password').send({ token: resetToken, password: 'Student-password-789!' }).expect(400);
    await request(app).post('/v1/auth/student/forgot-password').send({ email: `portal-${suffix}@example.test` }).expect(200);
    const validResetToken = emailedToken(emails.at(-1)!);
    const resetResponse = await request(app).post('/v1/auth/student/reset-password').send({ token: validResetToken, password: 'Student-password-789!' });
    expect(resetResponse.status, JSON.stringify(resetResponse.body)).toBe(200);
    await request(app).post('/v1/auth/student/reset-password').send({ token: validResetToken, password: 'Student-password-789!' }).expect(400);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${resetSessionAccess}`).expect(401);
    await request(app).post('/v1/auth/student/login').send({ identifier: loginCode, password: 'Student-password-789!' }).expect(200);

    const noEmailId = await makeStudent(ownerA.instituteId, `NOEMAIL-${suffix}`, null);
    const noEmailUrl = `/v1/auth/student/manage/${ownerA.instituteId}/students/${noEmailId}/access`;
    const noEmailActivation = await request(app).post(`${noEmailUrl}/activate`).set('authorization', `Bearer ${ownerA.token}`).send({}).expect(201);
    const noEmailAuthId = (await adminDb().from('students').select('auth_id').eq('id', noEmailId).single()).data!.auth_id!; ids.push(noEmailAuthId);
    await request(app).post('/v1/auth/student/activate').send({ token: noEmailActivation.body.data.activation_token as string, password: 'Student-password-123!' }).expect(200);
    const noEmailLogin = await request(app).post('/v1/auth/student/login').send({ identifier: noEmailActivation.body.data.login_code as string, password: 'Student-password-123!' }).expect(200);
    const assisted = await request(app).post(`${noEmailUrl}/recovery`).set('authorization', `Bearer ${ownerA.token}`).send({}).expect(200);
    await request(app).post('/v1/auth/student/reset-password').send({ token: assisted.body.data.credential as string, password: 'Student-password-456!' }).expect(200);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${noEmailLogin.body.data.access_token as string}`).expect(401);

    const sharedProfileId = await makeStudent(ownerB.instituteId, `SHARED-${suffix}`, null);
    await adminDb().from('students').update({ auth_id: noEmailAuthId }).eq('id', sharedProfileId);
    await request(app).post(`${noEmailUrl}/recovery`).set('authorization', `Bearer ${ownerA.token}`).send({}).expect(409);
  }, 30_000);
});
