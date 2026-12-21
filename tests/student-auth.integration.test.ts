import request from 'supertest';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { signJwt } from '../src/utils/jwt.js';
import { INSTITUTE_JWT_ISSUER } from '../src/middleware/institute-auth.middleware.js';
import { PLATFORM_JWT_ISSUER } from '../src/middleware/platform-auth.middleware.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { createStudentPortalAccessService, type StudentPortalAccessEmailNotice } from '../src/modules/students/index.js';
import { createStudentAuthRouter, type StudentEmailNotice } from '../src/modules/auth/student/student-auth.routes.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const live = Boolean(env.SUPABASE_URL && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const suite = live ? describe : describe.skip;

suite('student authentication API (local Supabase integration)', () => {
  const activations: ActivationNotice[] = []; const emails: StudentEmailNotice[] = [];
  const authService = createAuthService({ sendActivation: (notice) => { activations.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth: authService, sendActivation: (notice) => { activations.push(notice); }, studentPortalAccessService: createStudentPortalAccessService({ sendEmail: (notice: StudentPortalAccessEmailNotice) => { emails.push(notice); } }), rateLimitEnabled: false }), studentAuthRouter: createStudentAuthRouter({ sendEmail: (notice) => { emails.push(notice); } }) });
  const ids: string[] = []; const studentIds: string[] = []; const instituteIds: string[] = []; const staffAuthIds: string[] = []; const staffMemberIds: string[] = [];
  const enrollmentIds: string[] = []; const assignmentIds: string[] = []; const batchIds: string[] = []; const courseIds: string[] = [];
  const notificationIds: string[] = [];
  const emailedToken = (notice: StudentEmailNotice) => new URL(notice.text.match(/https?:\/\/[^\s]+/)![0].replace(/[.,]+$/, '')).searchParams.get('token')!;
  afterAll(async () => { if(notificationIds.length)await adminDb().from('institute_notifications').delete().in('id',notificationIds);if (assignmentIds.length) await adminDb().from('student_batch_assignments').delete().in('id', assignmentIds); if (enrollmentIds.length) await adminDb().from('student_enrollments').delete().in('id', enrollmentIds); if (batchIds.length) await adminDb().from('academic_batches').delete().in('id', batchIds); if (courseIds.length) await adminDb().from('academic_courses').delete().in('id', courseIds); if (studentIds.length) await adminDb().from('students').delete().in('id', studentIds); if (ids.length) await adminDb().from('student_auth').delete().in('id', ids); if (staffMemberIds.length) await adminDb().from('institute_members').delete().in('id', staffMemberIds); if (staffAuthIds.length) await adminDb().from('institute_auth').delete().in('id', staffAuthIds); for (const id of instituteIds) await adminDb().from('institutes').update({ status: 'deactivated' }).eq('id', id); });

  const registerOwner = async (suffix: string) => {
    const email = `student-auth-owner-${suffix}@example.test`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Auth', last_name: 'Owner', email, phone: `+9191${String(Date.now()).slice(-8)}`, institute_name: `Auth test ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email); ids.push(refs.authId); instituteIds.push(refs.instituteId);
    const notice = [...activations].reverse().find((n) => n.authId === refs.authId); expect(notice).toBeTruthy();
    const activated = await request(app).post('/v1/institutes/activate').send({ token: notice!.token, password: 'OwnerPassword123!' }).expect(200);
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('authorization', `Bearer ${activated.body.data.access_token as string}`).send({}).expect(200);
    return { ...refs, token: activated.body.data.access_token as string };
  };

  const createStaffWithoutProfilePermission = async (instituteId: string, suffix: string) => {
    const email = `student-access-reader-${suffix}@example.test`;
    const phone = `+9192${String(Date.now()).slice(-8)}`;
    const { data: auth, error: authError } = await adminDb().from('institute_auth').insert({ email, phone, password_hash: await argon2.hash('Staff-password-123!'), email_verified_at: new Date().toISOString(), status: 'active' }).select('id').single();
    if (authError || !auth) throw authError ?? new Error('Staff account fixture failed');
    staffAuthIds.push(auth.id);
    const { data: member, error: memberError } = await adminDb().from('institute_members').insert({ institute_id: instituteId, auth_id: auth.id, first_name: 'No', last_name: 'Permission', email, phone, branch_access_type: 'all', status: 'active' }).select('id').single();
    if (memberError || !member) throw memberError ?? new Error('Staff member fixture failed');
    staffMemberIds.push(member.id);
    const login = await request(app).post('/v1/auth/institute/login').send({ identifier: email, password: 'Staff-password-123!' }).expect(200);
    return login.body.data.access_token as string;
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
    const cookie = login.headers['set-cookie']?.[0] ?? '';
    expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('SameSite=Lax'); expect(cookie).toContain('Path=/v1/auth/student');
    await request(app).get('/v1/auth/institute/me').set('authorization', `Bearer ${access}`).expect(401);
    await request(app).get('/v1/auth/platform/me').set('authorization', `Bearer ${access}`).expect(401);
    const forgedScopeToken = (issuer: string, actor: string) => signJwt({ sub: account!.id, aud: 'authenticated', role: 'authenticated', iss: issuer, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60, session_id: randomUUID(), app_metadata: { actor_type: actor } }, env.SUPABASE_JWT_SECRET!);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${forgedScopeToken(INSTITUTE_JWT_ISSUER, 'institute_member')}`).expect(401);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${forgedScopeToken(PLATFORM_JWT_ISSUER, 'platform_admin')}`).expect(401);
    const me = await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${access}`).expect(200);
    expect(me.body.data.auth_id).toBe(account!.id);
    const emailLogin = await request(app).post('/v1/auth/student/login').send({ identifier: `student-${suffix}@example.test`, password: 'Student-password-123!' }).expect(200);
    await request(app).post('/v1/auth/student/change-password').set('authorization', `Bearer ${emailLogin.body.data.access_token as string}`).send({ current_password: 'Student-password-123!', new_password: 'Student-password-456!' }).expect(200);
    const updatedLogin = await request(app).post('/v1/auth/student/login').send({ identifier: `SC${suffix}`, password: 'Student-password-456!' }).expect(200);
    await request(app).post('/v1/auth/student/refresh').set('Cookie', `${env.STUDENT_REFRESH_COOKIE_NAME}=${updatedLogin.body.data.refresh_token as string}`).set('Origin', 'https://attacker.example').expect(403);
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
    const db = adminDb(); const today = new Date().toISOString().slice(0, 10);
    const { data: courses, error: coursesError } = await db.from('academic_courses').insert([{ institute_id: ownerA.instituteId, code: `SP1-${suffix}`, name: 'Portal Course One', base_fee: 100, branch_availability_type: 'all', status: 'active' }, { institute_id: ownerA.instituteId, code: `SP2-${suffix}`, name: 'Portal Course Two', base_fee: 100, branch_availability_type: 'all', status: 'active' }]).select('id,code');
    if (coursesError || !courses) throw coursesError ?? new Error('Course fixtures could not be created'); courseIds.push(...courses.map((row) => row.id));
    const { data: batches, error: batchesError } = await db.from('academic_batches').insert(courses.map((course, index) => ({ institute_id: ownerA.instituteId, branch_id: ownerA.mainBranchId, course_id: course.id, code: `SPB${index}-${suffix}`, name: `Portal Batch ${index}`, status: 'active' }))).select('id,course_id');
    if (batchesError || !batches) throw batchesError ?? new Error('Batch fixtures could not be created'); batchIds.push(...batches.map((row) => row.id));
    const { data: enrollments, error: enrollmentError } = await db.from('student_enrollments').insert(courses.map((course, index) => ({ institute_id: ownerA.instituteId, student_id: studentId, course_id: course.id, branch_id: ownerA.mainBranchId, enrollment_code: `SPE${index}-${suffix}`, admission_date: today, start_date: today, status: 'active', admitted_by: ownerA.ownerMemberId, idempotency_key: `${suffix}-${index}` }))).select('id');
    if (enrollmentError || !enrollments) throw enrollmentError ?? new Error('Enrollment fixtures could not be created'); enrollmentIds.push(...enrollments.map((row) => row.id));
    const { data: assignments, error: assignmentError } = await db.from('student_batch_assignments').insert([{ institute_id: ownerA.instituteId, enrollment_id: enrollments[0]!.id, batch_id: batches[0]!.id, start_date: today, assigned_by: ownerA.ownerMemberId }]).select('id');
    if (assignmentError || !assignments) throw assignmentError ?? new Error('Assignment fixture could not be created'); assignmentIds.push(...assignments.map((row) => row.id));
    const accessUrl = `/v1/institutes/${ownerA.instituteId}/students/${studentId}/access`;
    const legacyUrl = `/v1/auth/student/manage/${ownerA.instituteId}/students/${studentId}/access`;
    const removedRoute = await request(app).get(legacyUrl).set('authorization', `Bearer ${ownerA.token}`).expect(404);
    expect(removedRoute.body.error.code).toBe('NOT_FOUND');
    const activationResponse = await request(app).post(`${accessUrl}/activate`).set('authorization', `Bearer ${ownerA.token}`).send({}).expect(201);
    expect(activationResponse.body.data.account_status).toBe('pending');
    const loginCode = activationResponse.body.data.login_code as string;
    const account = await adminDb().from('students').select('auth_id').eq('id', studentId).single();
    const authId = account.data!.auth_id!; ids.push(authId);
    const readStatus = await request(app).get(accessUrl).set('authorization', `Bearer ${ownerA.token}`);
    expect(readStatus.status, JSON.stringify(readStatus.body)).toBe(200);
    expect(readStatus.body.data.student_auth.status).toBe('pending');
    const crossInstitute = await request(app).get(`/v1/institutes/${ownerB.instituteId}/students/${studentId}/access`).set('authorization', `Bearer ${ownerB.token}`).expect(404);
    expect(crossInstitute.body.error.code).toBe('STUDENT_NOT_FOUND');
    const unauthorizedStaffToken = await createStaffWithoutProfilePermission(ownerA.instituteId, suffix);
    const permissionDenied = await request(app).get(accessUrl).set('authorization', `Bearer ${unauthorizedStaffToken}`).expect(403);
    expect(permissionDenied.body.error.code).toBe('PERMISSION_DENIED');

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
    const studentTokenDenied = await request(app).get(accessUrl).set('authorization', `Bearer ${studentAccess}`).expect(401);
    expect(studentTokenDenied.body.error.code).toBe('INVALID_TOKEN');
    const memberships = await request(app).get('/v1/student/institutes').set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(memberships.body.data.institutes).toHaveLength(1);
    expect(memberships.body.data.institutes[0]).toMatchObject({ institute_id: ownerA.instituteId, student_id: studentId, student_code: `PORTAL-${suffix}` });
    const contextResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/context`).set('authorization', `Bearer ${studentAccess}`);
    expect(contextResponse.status, JSON.stringify(contextResponse.body)).toBe(200);
    expect(contextResponse.body.data).toMatchObject({ institute: { id: ownerA.instituteId }, student: { id: studentId } });
    expect(contextResponse.body.data.enrollments).toHaveLength(2);
    expect(contextResponse.body.data.enrollments[0].batches).toHaveLength(1);

    await request(app).patch(`${accessUrl}/restriction`).set('authorization', `Bearer ${ownerA.token}`).send({ restricted: true }).expect(200);
    await request(app).get('/v1/auth/student/me').set('authorization', `Bearer ${studentAccess}`).expect(200);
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
    const noEmailUrl = `/v1/institutes/${ownerA.instituteId}/students/${noEmailId}/access`;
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
    const sharedLogin = await request(app).post('/v1/auth/student/login').send({ identifier: noEmailActivation.body.data.login_code as string, password: 'Student-password-456!' }).expect(200);
    const sharedAccess = sharedLogin.body.data.access_token as string;
    const twoMemberships = await request(app).get('/v1/student/institutes').set('authorization', `Bearer ${sharedAccess}`).expect(200);
    expect(twoMemberships.body.data.institutes).toHaveLength(2);
    expect(new Set(twoMemberships.body.data.institutes.map((item: { student_id: string }) => item.student_id))).toEqual(new Set([noEmailId, sharedProfileId]));
    await adminDb().from('institutes').update({ branding: { logo_url: 'https://example.test/logo.png', primary_color: '#123456', secondary_color: '#abcdef', internal_secret: 'must-not-leak' } }).eq('id', ownerA.instituteId);
    const contextA = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
    expect(contextA.body.data.institute.branding).toEqual({ logo_url: 'https://example.test/logo.png', primary_color: '#123456', secondary_color: '#abcdef' });
    const contextB = await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
    expect(contextB.body.data.student.id).toBe(sharedProfileId);
    const {data:notifications,error:notificationInsertError}=await adminDb().from('institute_notifications').insert([
      {institute_id:ownerA.instituteId,student_id:noEmailId,notification_type:'security_test',title:'A notification',message:'A',event_key:`spbe05:${suffix}:a`},
      {institute_id:ownerB.instituteId,student_id:sharedProfileId,notification_type:'security_test',title:'B notification',message:'B',event_key:`spbe05:${suffix}:b`},
    ]).select('id');expect(notificationInsertError).toBeNull();notificationIds.push(...(notifications??[]).map(row=>row.id));expect(notificationIds).toHaveLength(2);
    const directBeforeRestriction=await userDb(sharedAccess).from('institute_notifications').select('id,institute_id').in('id',notificationIds);expect(directBeforeRestriction.error).toBeNull();expect(directBeforeRestriction.data).toHaveLength(2);
    const apiNotificationList=await request(app).get('/v1/student/notifications').set('authorization',`Bearer ${sharedAccess}`).expect(200);expect(apiNotificationList.body.data.notifications).toHaveLength(2);
    expect((await request(app).get('/v1/student/notifications/unread-count').set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(2);
    await request(app).patch(`/v1/student/notifications/${notificationIds[0]}/read`).set('authorization',`Bearer ${sharedAccess}`).expect(200);
    expect((await request(app).post('/v1/student/notifications/read').set('authorization',`Bearer ${sharedAccess}`).send({notification_ids:notificationIds}).expect(200)).body.data.updated_count).toBe(1);
    expect((await request(app).get('/v1/student/notifications/unread-count').set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(0);
    await adminDb().from('institute_notifications').update({read_at:null}).in('id',notificationIds);
    expect((await request(app).post('/v1/student/notifications/read-all').set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.updated_count).toBe(2);
    await adminDb().from('institute_notifications').update({read_at:null}).in('id',notificationIds);
    await adminDb().from('students').update({status:'inactive'}).eq('id',sharedProfileId);
    const directWhileRestricted=await userDb(sharedAccess).from('institute_notifications').select('id').in('id',notificationIds);expect(directWhileRestricted.error).toBeNull();expect(directWhileRestricted.data?.map(row=>row.id)).toEqual([notificationIds[0]]);
    const apiWhileRestricted=await request(app).get('/v1/student/notifications').set('authorization',`Bearer ${sharedAccess}`).expect(200);expect(apiWhileRestricted.body.data.notifications.map((row:{id:string})=>row.id)).toEqual([notificationIds[0]]);
    await request(app).patch(`/v1/student/notifications/${notificationIds[1]}/read`).set('authorization',`Bearer ${sharedAccess}`).expect(404);
    expect((await request(app).post('/v1/student/notifications/read').set('authorization',`Bearer ${sharedAccess}`).send({notification_ids:[notificationIds[1]]}).expect(200)).body.data.updated_count).toBe(0);
    await adminDb().from('students').update({status:'active'}).eq('id',sharedProfileId);
    const restored=await userDb(sharedAccess).from('institute_notifications').select('id').in('id',notificationIds);expect(restored.data).toHaveLength(2);
    await adminDb().from('institutes').update({ status: 'suspended' }).eq('id', ownerB.instituteId);
    const directInactiveInstitute=await userDb(sharedAccess).from('institute_notifications').select('id').in('id',notificationIds);expect(directInactiveInstitute.data?.map(row=>row.id)).toEqual([notificationIds[0]]);
    await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(403);
    await adminDb().from('institutes').update({ status: 'active' }).eq('id', ownerB.instituteId);
    await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
    await request(app).get(`/v1/student/institutes/${randomUUID()}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(404);
    await request(app).patch(`${noEmailUrl}/restriction`).set('authorization', `Bearer ${ownerA.token}`).send({ restricted: true }).expect(200);
    await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(403);
    await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
    await request(app).patch(`${noEmailUrl}/restriction`).set('authorization', `Bearer ${ownerA.token}`).send({ restricted: false }).expect(200);
    await retireTrialForFixture(ownerB.authId);
    const subscriptionDenied = await request(app).get(`/v1/institutes/${ownerB.instituteId}/students/${sharedProfileId}/access`).set('authorization', `Bearer ${ownerB.token}`).expect(403);
    expect(subscriptionDenied.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
    const switchedMemberships = await request(app).get('/v1/student/institutes').set('authorization', `Bearer ${sharedAccess}`).expect(200);
    expect(switchedMemberships.body.data.institutes.find((item: { institute_id: string }) => item.institute_id === ownerB.instituteId).portal_access_eligible).toBe(false);
    await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/context`).set('authorization', `Bearer ${sharedAccess}`).expect(403);
  }, 30_000);

  it('rate limits student credential endpoints when protection is enabled', async () => {
    const limitedApp = createApp({ studentAuthRouter: createStudentAuthRouter({ rateLimitEnabled: true }) });
    for (let index = 0; index < 10; index += 1) await request(limitedApp).post('/v1/auth/student/activate').send({ token: 'invalid-token-value-123456', password: 'Student-password-123!' }).expect(400);
    await request(limitedApp).post('/v1/auth/student/activate').send({ token: 'invalid-token-value-123456', password: 'Student-password-123!' }).expect(429);
  });

  it('prevents concurrent portal activation from creating duplicate institute profiles', async () => {
    const suffix = `${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
    const owner = await registerOwner(`${suffix}race`);
    const { data: student, error } = await adminDb().from('students').insert({ institute_id: owner.instituteId, student_code: `RACE-${suffix}`, first_name: 'Race', status: 'active' }).select('id').single();
    if (error || !student) throw error ?? new Error('Concurrent activation student fixture failed'); studentIds.push(student.id);
    const endpoint = `/v1/institutes/${owner.instituteId}/students/${student.id}/access/activate`;
    const responses = await Promise.all([1, 2].map(() => request(app).post(endpoint).set('authorization', `Bearer ${owner.token}`).send({})));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const { data: stored, error: lookupError } = await adminDb().from('students').select('auth_id').eq('id', student.id).single();
    expect(lookupError).toBeNull(); expect(stored?.auth_id).toBeTruthy(); ids.push(stored!.auth_id!);
    const { count, error: countError } = await adminDb().from('students').select('id', { count: 'exact', head: true }).eq('institute_id', owner.instituteId).eq('auth_id', stored!.auth_id!);
    expect(countError).toBeNull(); expect(count).toBe(1);
  });
});
