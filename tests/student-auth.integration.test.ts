import request from 'supertest';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { afterAll, describe, expect, it, vi } from 'vitest';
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
import { subscriptionsService } from '../src/modules/platform/subscriptions/index.js';

const live = Boolean(env.SUPABASE_URL && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const suite = live ? describe : describe.skip;

suite('student authentication API (local Supabase integration)', () => {
  const activations: ActivationNotice[] = []; const emails: StudentEmailNotice[] = [];
  const authService = createAuthService({ sendActivation: (notice) => { activations.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth: authService, sendActivation: (notice) => { activations.push(notice); }, studentPortalAccessService: createStudentPortalAccessService({ sendEmail: (notice: StudentPortalAccessEmailNotice) => { emails.push(notice); } }), rateLimitEnabled: false }), studentAuthRouter: createStudentAuthRouter({ sendEmail: (notice) => { emails.push(notice); } }) });
  const ids: string[] = []; const studentIds: string[] = []; const instituteIds: string[] = []; const staffAuthIds: string[] = []; const staffMemberIds: string[] = [];
  const enrollmentIds: string[] = []; const assignmentIds: string[] = []; const batchIds: string[] = []; const courseIds: string[] = [];
  const lectureIds: string[] = []; const timetableIds: string[] = []; const holidayIds: string[] = []; const subjectIds: string[] = []; const professorIds: string[] = []; const professorAssignmentIds: string[] = [];
  const notificationIds: string[] = [];
  const attendanceSessionIds: string[] = []; const studentAttendanceIds: string[] = []; const attendanceVisitIds: string[] = [];
  const cardIds: string[] = [];
  const emailedToken = (notice: StudentEmailNotice) => new URL(notice.text.match(/https?:\/\/[^\s]+/)![0].replace(/[.,]+$/, '')).searchParams.get('token')!;
  afterAll(async () => { if(cardIds.length)await adminDb().from('student_id_cards').delete().in('id',cardIds);if(notificationIds.length)await adminDb().from('institute_notifications').delete().in('id',notificationIds);if(attendanceVisitIds.length)await adminDb().from('institute_attendance_visits').delete().in('id',attendanceVisitIds);if(studentAttendanceIds.length)await adminDb().from('academic_student_attendance').delete().in('id',studentAttendanceIds);if(attendanceSessionIds.length)await adminDb().from('academic_attendance_sessions').delete().in('id',attendanceSessionIds);if(lectureIds.length)await adminDb().from('academic_lectures').delete().in('id',lectureIds);if(timetableIds.length)await adminDb().from('academic_timetables').delete().in('id',timetableIds);if(holidayIds.length)await adminDb().from('academic_holidays').delete().in('id',holidayIds);if(professorAssignmentIds.length)await adminDb().from('academic_professor_batch_assignments').delete().in('id',professorAssignmentIds);if(subjectIds.length)await adminDb().from('academic_course_subjects').delete().in('subject_id',subjectIds);if(professorIds.length)await adminDb().from('institute_professors').delete().in('id',professorIds);if (assignmentIds.length) await adminDb().from('student_batch_assignments').delete().in('id', assignmentIds); if (enrollmentIds.length) await adminDb().from('student_enrollments').delete().in('id', enrollmentIds); if (batchIds.length) await adminDb().from('academic_batches').delete().in('id', batchIds); if (courseIds.length) await adminDb().from('academic_courses').delete().in('id', courseIds); if (studentIds.length) await adminDb().from('students').delete().in('id', studentIds); if (ids.length) await adminDb().from('student_auth').delete().in('id', ids); if (staffMemberIds.length) await adminDb().from('institute_members').delete().in('id', staffMemberIds); if (staffAuthIds.length) await adminDb().from('institute_auth').delete().in('id', staffAuthIds); for (const id of instituteIds) await adminDb().from('institutes').update({ status: 'deactivated' }).eq('id', id); });

  const registerOwner = async (suffix: string) => {
    const email = `student-auth-owner-${suffix}@example.test`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Auth', last_name: 'Owner', email, phone: `+9191${String(Date.now()).slice(-8)}`, institute_name: `Auth test ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email); ids.push(refs.authId); instituteIds.push(refs.instituteId);
    const notice = [...activations].reverse().find((n) => n.authId === refs.authId); expect(notice).toBeTruthy();
    const activated = await request(app).post('/v1/institutes/activate').send({ token: notice!.token, password: 'OwnerPassword123!' }).expect(200);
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
    const owner = await registerOwner(`${suffix}-login`);
    const { data: student, error: studentError } = await adminDb().from('students').insert({ institute_id: owner.instituteId, student_code: `AUTH-${suffix}`, first_name: 'Auth', status: 'active', auth_id: account!.id }).select('id').single();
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
    const [{ data: subA }, { data: batchFeat }, { data: platformActor }] = await Promise.all([
      adminDb().from('platform_subscriptions').select('id').eq('owner_auth_id', ownerA.authId).in('status', ['trial', 'active']).single().throwOnError(),
      adminDb().from('platform_features').select('id').eq('key', 'batches.limit').single().throwOnError(),
      adminDb().from('platform_auth').insert({
        email: `student-auth-admin-${suffix}@example.test`,
        password_hash: 'unused-hash',
        first_name: 'Student Auth Fixture',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError(),
    ]);
    await adminDb().from('platform_subscription_overrides').insert({
      owner_auth_id: ownerA.authId, subscription_id: subA.id, feature_id: batchFeat.id,
      is_enabled: true, limit_value: 5, reason: 'student-auth multi-batch fixture', created_by: platformActor.id,
    }).throwOnError();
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
    const yesterday = new Date(Date.parse(`${today}T00:00:00.000Z`) - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const { error: historicalEnrollmentError } = await db.from('student_enrollments').update({ start_date: yesterday }).eq('id', enrollments[1]!.id);
    if (historicalEnrollmentError) throw historicalEnrollmentError;
    const { data: assignments, error: assignmentError } = await db.from('student_batch_assignments').insert([{ institute_id: ownerA.instituteId, enrollment_id: enrollments[0]!.id, batch_id: batches[0]!.id, start_date: today, assigned_by: ownerA.ownerMemberId }]).select('id');
    if (assignmentError || !assignments) throw assignmentError ?? new Error('Assignment fixture could not be created'); assignmentIds.push(...assignments.map((row) => row.id));
    const { data: historicAssignments, error: historicAssignmentError } = await db.from('student_batch_assignments').insert([{ institute_id: ownerA.instituteId, enrollment_id: enrollments[1]!.id, batch_id: batches[1]!.id, start_date: yesterday, end_date: yesterday, assigned_by: ownerA.ownerMemberId }]).select('id');
    if (historicAssignmentError || !historicAssignments) throw historicAssignmentError ?? new Error('Historical assignment fixture could not be created'); assignmentIds.push(...historicAssignments.map((row) => row.id));
    const { data: subject, error: subjectError } = await db.from('academic_subjects').insert({ institute_id: ownerA.instituteId, code: `SPS-${suffix}`, name: 'Portal Subject', status: 'active' }).select('id').single();
    if (subjectError || !subject) throw subjectError ?? new Error('Subject fixture could not be created'); subjectIds.push(subject.id);
    const { error: courseSubjectError } = await db.from('academic_course_subjects').insert({ institute_id: ownerA.instituteId, course_id: courses[0]!.id, subject_id: subject.id, sort_order: 1 });
    if (courseSubjectError) throw courseSubjectError;
    const { data: professor, error: professorError } = await db.from('institute_professors').insert({ institute_id: ownerA.instituteId, member_id: ownerA.ownerMemberId, professor_code: `SPP-${suffix}`, status: 'active' }).select('id').single();
    if (professorError || !professor) throw professorError ?? new Error('Professor fixture could not be created'); professorIds.push(professor.id);
    const { data: historicLecture, error: historicLectureError } = await db.from('academic_lectures').insert({ institute_id: ownerA.instituteId, batch_id: batches[1]!.id, professor_id: professor.id, title: 'Historical portal lecture', starts_at: `${yesterday}T15:00:00.000Z`, ends_at: `${yesterday}T16:00:00.000Z`, status: 'completed' }).select('id').single();
    if (historicLectureError || !historicLecture) throw historicLectureError ?? new Error('Historical lecture fixture could not be created'); lectureIds.push(historicLecture.id);
    const { data: professorAssignment, error: professorAssignmentError } = await db.from('academic_professor_batch_assignments').insert({ institute_id: ownerA.instituteId, professor_id: professor.id, batch_id: batches[0]!.id, subject_id: subject.id, start_date: today, status: 'active' }).select('id').single();
    if (professorAssignmentError || !professorAssignment) throw professorAssignmentError ?? new Error('Professor assignment fixture could not be created'); professorAssignmentIds.push(professorAssignment.id);
    const { data: timetable, error: timetableError } = await db.from('academic_timetables').insert({ institute_id: ownerA.instituteId, batch_id: batches[0]!.id, professor_id: professor.id, subject_id: subject.id, day_of_week: 1, start_time: '09:00', end_time: '10:00', effective_from: today, status: 'active', created_by: ownerA.ownerMemberId }).select('id').single();
    if (timetableError || !timetable) throw timetableError ?? new Error('Timetable fixture could not be created'); timetableIds.push(timetable.id);
    const lectureStart = `${today}T15:00:00.000Z`;
    const { data: lecture, error: lectureError } = await db.from('academic_lectures').insert({ institute_id: ownerA.instituteId, timetable_id: timetable.id, batch_id: batches[0]!.id, professor_id: professor.id, subject_id: subject.id, title: 'Portal lecture', starts_at: lectureStart, ends_at: `${today}T16:00:00.000Z`, original_starts_at: lectureStart, original_local_date: today, status: 'scheduled' }).select('id').single();
    if (lectureError || !lecture) throw lectureError ?? new Error('Lecture fixture could not be created'); lectureIds.push(lecture.id);
    const { data: cancelledLecture, error: cancelledLectureError } = await db.from('academic_lectures').insert({ institute_id: ownerA.instituteId, batch_id: batches[0]!.id, professor_id: professor.id, subject_id: subject.id, title: 'Cancelled portal lecture', starts_at: `${today}T17:00:00.000Z`, ends_at: `${today}T18:00:00.000Z`, status: 'cancelled', cancellation_reason: 'Schedule change' }).select('id').single();
    if (cancelledLectureError || !cancelledLecture) throw cancelledLectureError ?? new Error('Cancelled lecture fixture could not be created'); lectureIds.push(cancelledLecture.id);
    const { data: rescheduledTimetable, error: rescheduledTimetableError } = await db.from('academic_timetables').insert({ institute_id: ownerA.instituteId, batch_id: batches[0]!.id, professor_id: professor.id, subject_id: subject.id, day_of_week: 2, start_time: '18:00', end_time: '19:00', effective_from: today, status: 'active', created_by: ownerA.ownerMemberId }).select('id').single();
    if (rescheduledTimetableError || !rescheduledTimetable) throw rescheduledTimetableError ?? new Error('Rescheduled timetable fixture could not be created'); timetableIds.push(rescheduledTimetable.id);
    const { data: rescheduledLecture, error: rescheduledLectureError } = await db.from('academic_lectures').insert({ institute_id: ownerA.instituteId, timetable_id: rescheduledTimetable.id, batch_id: batches[0]!.id, professor_id: professor.id, subject_id: subject.id, title: 'Rescheduled portal lecture', starts_at: `${today}T19:00:00.000Z`, ends_at: `${today}T20:00:00.000Z`, original_starts_at: `${today}T18:00:00.000Z`, original_local_date: today, status: 'scheduled' }).select('id').single();
    if (rescheduledLectureError || !rescheduledLecture) throw rescheduledLectureError ?? new Error('Rescheduled lecture fixture could not be created'); lectureIds.push(rescheduledLecture.id);
    const { data: holidays, error: holidayError } = await db.from('academic_holidays').insert([{ institute_id: ownerA.instituteId, name: `Institute holiday ${suffix}`, start_date: today, end_date: today, created_by: ownerA.ownerMemberId }, { institute_id: ownerA.instituteId, branch_id: ownerA.mainBranchId, name: `Branch holiday ${suffix}`, start_date: today, end_date: today, created_by: ownerA.ownerMemberId }]).select('id');
    if (holidayError || !holidays) throw holidayError ?? new Error('Holiday fixtures could not be created'); holidayIds.push(...holidays.map((row) => row.id));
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
    const { data: attendanceSessions, error: attendanceSessionError } = await db.from('academic_attendance_sessions').insert([
      { institute_id: ownerA.instituteId, batch_id: batches[0]!.id, lecture_id: lecture.id, attendance_date: today, attendance_type: 'lecture', status: 'finalized', marked_by: ownerA.ownerMemberId, finalized_by: ownerA.ownerMemberId, finalized_at: new Date().toISOString() },
      { institute_id: ownerA.instituteId, batch_id: batches[0]!.id, attendance_date: today, attendance_type: 'daily', status: 'finalized', marked_by: ownerA.ownerMemberId, finalized_by: ownerA.ownerMemberId, finalized_at: new Date().toISOString() },
    ]).select('id,attendance_type');
    if (attendanceSessionError || !attendanceSessions) throw attendanceSessionError ?? new Error('Attendance session fixture could not be created'); attendanceSessionIds.push(...attendanceSessions.map((row) => row.id));
    const { data: attendanceMarks, error: attendanceMarkError } = await db.from('academic_student_attendance').insert(attendanceSessions.map((session) => ({ institute_id: ownerA.instituteId, attendance_session_id: session.id, batch_assignment_id: assignments[0]!.id, status: session.attendance_type === 'lecture' ? 'late' : 'present', marked_by: ownerA.ownerMemberId }))).select('id');
    if (attendanceMarkError || !attendanceMarks) throw attendanceMarkError ?? new Error('Attendance mark fixture could not be created'); studentAttendanceIds.push(...attendanceMarks.map((row) => row.id));
    const { data: attendanceVisit, error: attendanceVisitError } = await db.from('institute_attendance_visits').insert({ institute_id: ownerA.instituteId, branch_id: ownerA.mainBranchId, student_id: studentId, attendance_date: today, checked_in_at: `${today}T08:00:00.000Z`, checked_out_at: `${today}T12:00:00.000Z`, status: 'closed', source: 'manual', checked_in_by: ownerA.ownerMemberId, checked_out_by: ownerA.ownerMemberId }).select('id').single();
    if (attendanceVisitError || !attendanceVisit) throw attendanceVisitError ?? new Error('Attendance visit fixture could not be created'); attendanceVisitIds.push(attendanceVisit.id);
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
    const attendanceSummary = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/attendance-summary?from_date=${today}&to_date=${today}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(attendanceSummary.body.data.lectures).toMatchObject({ total_eligible_lectures: 1, attended_lectures: 1, missed_lectures: 0, attendance_percentage: 100 });
    expect(attendanceSummary.body.data.courses).toContainEqual(expect.objectContaining({ id: courses[0]!.id, attended: 1, attendance_percentage: 100 }));
    expect(attendanceSummary.body.data.subjects).toContainEqual(expect.objectContaining({ id: subject.id, attended: 1, attendance_percentage: 100 }));
    const dailyAttendance = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/daily-attendance?from_date=${today}&to_date=${today}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(dailyAttendance.body.data.attendance).toContainEqual(expect.objectContaining({ attendance_date: today, status: 'present', check_in_at: `${today}T08:00:00+00:00`, check_out_at: `${today}T12:00:00+00:00`, branch: expect.objectContaining({ id: ownerA.mainBranchId }) }));
    const lectureAttendance = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/lecture-attendance?from_date=${today}&to_date=${today}&course_id=${courses[0]!.id}&batch_id=${batches[0]!.id}&subject_id=${subject.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(lectureAttendance.body.pagination.total).toBe(1);
    expect(lectureAttendance.body.data.attendance[0]).toMatchObject({ status: 'late', lecture: { id: lecture.id, subject: { id: subject.id } } });
    const ownProfile=await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/profile`).set('authorization',`Bearer ${studentAccess}`).expect(200);
    expect(ownProfile.body.data.profile).toMatchObject({id:studentId,student_code:`PORTAL-${suffix}`});expect(ownProfile.body.data.branches.some((branch:{id:string})=>branch.id===ownerA.mainBranchId)).toBe(true);expect(ownProfile.body.data.profile).not.toHaveProperty('notes');
    const coursesResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/courses`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(coursesResponse.body.data.enrollments).toHaveLength(2);
    expect(coursesResponse.body.data.enrollments[0].batches).toHaveLength(1);
    const courseResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/courses/${courses[0]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(courseResponse.body.data.subjects).toContainEqual(expect.objectContaining({ id: subject.id, code: expect.any(String) }));
    expect(courseResponse.body.data.enrollments[0].batches[0].faculty).toContainEqual(expect.objectContaining({ id: professor.id, subject_id: subject.id }));
    const crossInstituteCourse = await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/courses/${courses[0]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(404);
    expect(crossInstituteCourse.body.error.code).toBe('STUDENT_MEMBERSHIP_NOT_FOUND');
    const batchesResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/batches?course_id=${courses[0]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(batchesResponse.body.data.assignments).toHaveLength(1);
    expect(batchesResponse.body.data.assignments[0].batch.id).toBe(batches[0]!.id);
    const batchResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/batches/${batches[0]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(batchResponse.body.data.faculty).toContainEqual(expect.objectContaining({ id: professor.id }));
    const tomorrow = new Date(Date.parse(`${today}T00:00:00.000Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const queryRange = `from_date=${today}&to_date=${tomorrow}`;
    const timetableResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/timetables?${queryRange}&course_id=${courses[0]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(timetableResponse.body.data.timetables).toContainEqual(expect.objectContaining({ id: timetable.id, day_of_week: 1 }));
    const lectureResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/lectures?${queryRange}&course_id=${courses[0]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(lectureResponse.body.data.lectures).toContainEqual(expect.objectContaining({ id: lecture.id, status: 'scheduled', subject: { id: subject.id, code: `SPS-${suffix}`, name: 'Portal Subject' } }));
    expect(lectureResponse.body.data.lectures).toContainEqual(expect.objectContaining({ id: cancelledLecture.id, status: 'cancelled' }));
    const rescheduled = lectureResponse.body.data.lectures.find((row: { id: string }) => row.id === rescheduledLecture.id);
    expect(rescheduled).toBeDefined();
    expect(Date.parse(rescheduled.starts_at)).toBeGreaterThan(Date.parse(rescheduled.original_starts_at));
    const historicalSchedule = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/lectures?from_date=${yesterday}&to_date=${today}&batch_id=${batches[1]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(historicalSchedule.body.data.lectures).toContainEqual(expect.objectContaining({ id: historicLecture.id, status: 'completed' }));
    const emptySchedule = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/lectures?${queryRange}&batch_id=${batches[1]!.id}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(emptySchedule.body.data.lectures).toEqual([]);
    const holidaysResponse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/holidays?${queryRange}`).set('authorization', `Bearer ${studentAccess}`).expect(200);
    expect(holidaysResponse.body.data.holidays).toHaveLength(2);
    const effectiveSnapshot = await subscriptionsService.resolveEffectiveForInstitute(ownerA.instituteId);
    expect(effectiveSnapshot).toBeTruthy();
    const subscriptionDisabledSpy = vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValue({ ...effectiveSnapshot!, access_mode: 'denied', business_operations_enabled: false });
    try {
      const portalSubscriptionDenied = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/courses`).set('authorization', `Bearer ${studentAccess}`).expect(403);
      expect(portalSubscriptionDenied.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
    } finally {
      subscriptionDisabledSpy.mockRestore();
    }
    const academicDisabledSnapshot = { ...effectiveSnapshot!, entitlements: effectiveSnapshot!.entitlements.map((item) => item.feature_key === 'academic.enabled' ? { ...item, is_enabled: false } : item) };
    const entitlementSpy = vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValue(academicDisabledSnapshot);
    const academicEntitlementDenied = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/courses`).set('authorization', `Bearer ${studentAccess}`).expect(403);
    expect(academicEntitlementDenied.body.error.code).toBe('FEATURE_NOT_ENTITLED');
    entitlementSpy.mockRestore();

    await request(app).patch(`${accessUrl}/restriction`).set('authorization', `Bearer ${ownerA.token}`).send({ restricted: true }).expect(200);
    const restrictedAcademicRead = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/courses`).set('authorization', `Bearer ${studentAccess}`).expect(403);
    expect(restrictedAcademicRead.body.error.code).toBe('STUDENT_MEMBERSHIP_RESTRICTED');
    await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/lecture-attendance`).set('authorization', `Bearer ${studentAccess}`).expect(403);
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
    const crossStudentCourse = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/courses/${courses[0]!.id}`).set('authorization', `Bearer ${noEmailLogin.body.data.access_token as string}`).expect(404);
    expect(crossStudentCourse.body.error.code).toBe('STUDENT_COURSE_NOT_FOUND');
    const crossStudentBatch = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/batches/${batches[0]!.id}`).set('authorization', `Bearer ${noEmailLogin.body.data.access_token as string}`).expect(404);
    expect(crossStudentBatch.body.error.code).toBe('STUDENT_BATCH_NOT_FOUND');
    const crossStudentAttendance = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/lecture-attendance?batch_id=${batches[0]!.id}`).set('authorization', `Bearer ${noEmailLogin.body.data.access_token as string}`).expect(200);
    expect(crossStudentAttendance.body.data.attendance).toEqual([]);
    expect(crossStudentAttendance.body.pagination.total).toBe(0);
    const crossStudentLecture = await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/lectures?${queryRange}&batch_id=${batches[0]!.id}`).set('authorization', `Bearer ${noEmailLogin.body.data.access_token as string}`).expect(200);
    expect(crossStudentLecture.body.data.lectures).toEqual([]);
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
    await adminDb().from('students').update({date_of_birth:'2008-02-03',gender:'female',phone:'+919876543210',address:'12 Portal Road',city:'Pune',state:'MH',postal_code:'411001',guardian_details:[{name:'Guardian Example',relationship:'parent',phone:'+919900000000'}],education_details:{institution:'Example School',class:'12'}}).eq('id',noEmailId);
    const profileA=await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/profile`).set('authorization',`Bearer ${sharedAccess}`).expect(200);
    expect(profileA.body.data.profile).toMatchObject({id:noEmailId,date_of_birth:'2008-02-03',gender:'female',guardian_information:[{name:'Guardian Example'}],education_information:{institution:'Example School',class:'12'}});
    expect(profileA.body.data.profile).not.toHaveProperty('notes');
    expect((await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/profile`).set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.profile.id).toBe(sharedProfileId);
    const issuedCard=await request(app).post(`/v1/institutes/${ownerA.instituteId}/student-id-cards/issue`).set('authorization',`Bearer ${ownerA.token}`).send({cards:[{student_id:noEmailId}]}).expect(201);
    const activeCard=issuedCard.body.data.cards[0].card as {id:string;card_token:string};cardIds.push(activeCard.id);
    const studentCard=await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/id-card`).set('authorization',`Bearer ${sharedAccess}`).expect(200);
    expect(studentCard.body.data.card).toMatchObject({id:activeCard.id,card_token:activeCard.card_token,barcode_format:'code128',barcode_value:activeCard.card_token});
    expect((await request(app).get(`/v1/student/institutes/${ownerB.instituteId}/id-card`).set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.card).toBeNull();
    await request(app).post(`/v1/institutes/${ownerA.instituteId}/student-id-cards/${activeCard.id}/revoke`).set('authorization',`Bearer ${ownerA.token}`).send({reason:'SP-BE-06 test'}).expect(200);
    expect((await request(app).get(`/v1/student/institutes/${ownerA.instituteId}/id-card`).set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.card).toBeNull();
    const {data:notifications,error:notificationInsertError}=await adminDb().from('institute_notifications').insert([
      {institute_id:ownerA.instituteId,student_id:noEmailId,notification_type:'security_test',title:'A notification',message:'A',event_key:`spbe05:${suffix}:a`},
      {institute_id:ownerB.instituteId,student_id:sharedProfileId,notification_type:'security_test',title:'B notification',message:'B',event_key:`spbe05:${suffix}:b`},
    ]).select('id');expect(notificationInsertError).toBeNull();notificationIds.push(...(notifications??[]).map(row=>row.id));expect(notificationIds).toHaveLength(2);
    const {data:expiredNotification,error:expiredError}=await adminDb().from('institute_notifications').insert({institute_id:ownerA.instituteId,student_id:noEmailId,notification_type:'expired_test',title:'Expired notification',message:'Expired',event_key:`spbe05:${suffix}:expired`,created_at:new Date(Date.now()-172_800_000).toISOString(),expires_at:new Date(Date.now()-86_400_000).toISOString()}).select('id').single();expect(expiredError).toBeNull();notificationIds.push(expiredNotification!.id);
    const primaryNotificationIds=notificationIds.slice(0,2);
    const directBeforeRestriction=await userDb(sharedAccess).from('institute_notifications').select('id,institute_id').in('id',primaryNotificationIds);expect(directBeforeRestriction.error).toBeNull();expect(directBeforeRestriction.data).toHaveLength(2);
    const apiNotificationList=await request(app).get('/v1/student/notifications').set('authorization',`Bearer ${sharedAccess}`).expect(200);expect(apiNotificationList.body.data.notifications).toHaveLength(2);expect(apiNotificationList.body.pagination.total).toBe(2);
    expect((await request(app).get(`/v1/student/notifications?institute_id=${ownerA.instituteId}`).set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.notifications).toHaveLength(1);
    expect((await request(app).get('/v1/student/notifications?category=security_test&limit=1').set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.pagination).toMatchObject({total:2,limit:1,offset:0});
    expect((await request(app).get(`/v1/student/notifications/unread-count?institute_id=${ownerA.instituteId}`).set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(1);
    expect((await request(app).get('/v1/student/notifications/unread-count').set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(2);
    await request(app).patch(`/v1/student/notifications/${notificationIds[0]}/read`).set('authorization',`Bearer ${sharedAccess}`).expect(200);
    expect((await request(app).post('/v1/student/notifications/read').set('authorization',`Bearer ${sharedAccess}`).send({notification_ids:notificationIds}).expect(200)).body.data.updated_count).toBe(1);
    expect((await request(app).get('/v1/student/notifications/unread-count').set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(0);
    await adminDb().from('institute_notifications').update({read_at:null}).in('id',notificationIds);
    expect((await request(app).post('/v1/student/notifications/read-all').set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.updated_count).toBe(2);
    await adminDb().from('institute_notifications').update({read_at:null}).in('id',notificationIds);
    expect((await request(app).post(`/v1/student/notifications/read-all?institute_id=${ownerA.instituteId}`).set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.updated_count).toBe(1);
    expect((await request(app).get(`/v1/student/notifications/unread-count?institute_id=${ownerA.instituteId}`).set('authorization',`Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(0);
    await adminDb().from('institute_notifications').update({read_at:null}).in('id',notificationIds);

    const { data: feeCategoryRows, error: feeCategoryError } = await adminDb().from('institute_notifications').insert([
      { institute_id: ownerA.instituteId, student_id: noEmailId, notification_type: 'fee_installment_reminder', title: 'Legacy fee reminder', message: 'Legacy', event_key: `spbe40:${suffix}:legacy-a` },
      { institute_id: ownerA.instituteId, student_id: noEmailId, notification_type: 'installment_reminder_due', title: 'Canonical fee reminder', message: 'Canonical', event_key: `spbe40:${suffix}:canonical-a` },
      { institute_id: ownerB.instituteId, student_id: sharedProfileId, notification_type: 'fee_installment_reminder', title: 'Other institute fee reminder', message: 'Other institute', event_key: `spbe40:${suffix}:legacy-b` },
      { institute_id: ownerA.instituteId, student_id: studentId, notification_type: 'installment_reminder_due', title: 'Other student fee reminder', message: 'Other student', event_key: `spbe40:${suffix}:other-student` },
      { institute_id: ownerA.instituteId, student_id: noEmailId, notification_type: 'payment_confirmed', title: 'Payment notification', message: 'Payment', event_key: `spbe40:${suffix}:payment` },
    ]).select('id,institute_id,student_id,notification_type');
    expect(feeCategoryError).toBeNull();
    notificationIds.push(...(feeCategoryRows ?? []).map((row) => row.id));

    const originalResolveEntitlements = subscriptionsService.resolveEffectiveForInstitute.bind(subscriptionsService);
    const feeEntitlementSpy = vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockImplementation(async (instituteId) => {
      const snapshot = await originalResolveEntitlements(instituteId);
      if (!snapshot || ![ownerA.instituteId, ownerB.instituteId].includes(instituteId)) return snapshot;
      return {
        ...snapshot,
        entitlements: [
          ...snapshot.entitlements.filter((item) => item.feature_key !== 'fees.enabled'),
          {
            feature_id: randomUUID(), feature_key: 'fees.enabled', feature_name: 'Fees', feature_type: 'boolean',
            entitlement_scope: 'institute', unit: null, is_enabled: true, limit_value: null, unlimited: true, source: 'plan',
          },
        ],
      };
    });
    try {
      const canonicalFiltered = await request(app).get('/v1/student/notifications?category=installment_reminder_due').set('authorization', `Bearer ${sharedAccess}`).expect(200);
      expect(canonicalFiltered.body.pagination.total).toBe(3);
      expect(canonicalFiltered.body.data.notifications.map((row: { notification_type: string; category: string }) => row.notification_type).sort()).toEqual(['fee_installment_reminder', 'fee_installment_reminder', 'installment_reminder_due']);
      expect(canonicalFiltered.body.data.notifications.every((row: { category: string }) => row.category === 'installment_reminder_due')).toBe(true);

      const instituteFiltered = await request(app).get(`/v1/student/notifications?institute_id=${ownerA.instituteId}&category=installment_reminder_due`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
      expect(instituteFiltered.body.pagination.total).toBe(2);
      expect(instituteFiltered.body.data.notifications.map((row: { category: string }) => row.category)).toEqual(['installment_reminder_due', 'installment_reminder_due']);
      expect((await request(app).get(`/v1/student/notifications?institute_id=${ownerA.instituteId}&category=fee_installment_reminder`).set('authorization', `Bearer ${sharedAccess}`).expect(200)).body.pagination.total).toBe(2);

      const unfilteredA = await request(app).get(`/v1/student/notifications?institute_id=${ownerA.instituteId}`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
      expect(unfilteredA.body.data.notifications.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining((feeCategoryRows ?? []).filter((row) => row.institute_id === ownerA.instituteId && row.student_id === noEmailId).map((row) => row.id)));
      const paymentFiltered = await request(app).get(`/v1/student/notifications?institute_id=${ownerA.instituteId}&category=payment_confirmed`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
      expect(paymentFiltered.body.data.notifications).toEqual([expect.objectContaining({ notification_type: 'payment_confirmed', category: 'payment_confirmed' })]);

      expect((await request(app).get('/v1/student/notifications/unread-count?category=installment_reminder_due').set('authorization', `Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(3);
      const legacyRow = (feeCategoryRows ?? []).find((row) => row.notification_type === 'fee_installment_reminder' && row.institute_id === ownerA.instituteId)!;
      await adminDb().from('institute_notifications').update({ read_at: new Date().toISOString() }).eq('id', legacyRow.id);
      const unreadFiltered = await request(app).get(`/v1/student/notifications?institute_id=${ownerA.instituteId}&category=installment_reminder_due&read_status=unread`).set('authorization', `Bearer ${sharedAccess}`).expect(200);
      expect(unreadFiltered.body.pagination.total).toBe(1);
      expect(unreadFiltered.body.data.notifications[0]).toMatchObject({ notification_type: 'installment_reminder_due', category: 'installment_reminder_due' });
      expect((await request(app).get(`/v1/student/notifications/unread-count?institute_id=${ownerA.instituteId}&category=fee_installment_reminder`).set('authorization', `Bearer ${sharedAccess}`).expect(200)).body.data.unread_count).toBe(1);
    } finally {
      feeEntitlementSpy.mockRestore();
    }

    await adminDb().from('students').update({status:'inactive'}).eq('id',sharedProfileId);
    const directWhileRestricted=await userDb(sharedAccess).from('institute_notifications').select('id').in('id',primaryNotificationIds);expect(directWhileRestricted.error).toBeNull();expect(directWhileRestricted.data?.map(row=>row.id)).toEqual([notificationIds[0]]);
    const apiWhileRestricted=await request(app).get('/v1/student/notifications').set('authorization',`Bearer ${sharedAccess}`).expect(200);expect((apiWhileRestricted.body.data.notifications as Array<{id:string}>).map((row)=>row.id).filter((id)=>primaryNotificationIds.includes(id))).toEqual([notificationIds[0]]);
    await request(app).patch(`/v1/student/notifications/${notificationIds[1]}/read`).set('authorization',`Bearer ${sharedAccess}`).expect(404);
    expect((await request(app).post('/v1/student/notifications/read').set('authorization',`Bearer ${sharedAccess}`).send({notification_ids:[notificationIds[1]]}).expect(200)).body.data.updated_count).toBe(0);
    await adminDb().from('students').update({status:'active'}).eq('id',sharedProfileId);
    const restored=await userDb(sharedAccess).from('institute_notifications').select('id').in('id',primaryNotificationIds);expect(restored.data).toHaveLength(2);
    await adminDb().from('institutes').update({ status: 'suspended' }).eq('id', ownerB.instituteId);
    const directInactiveInstitute=await userDb(sharedAccess).from('institute_notifications').select('id').in('id',primaryNotificationIds);expect(directInactiveInstitute.data?.map(row=>row.id)).toEqual([notificationIds[0]]);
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
