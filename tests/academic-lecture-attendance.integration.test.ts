import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter, type MemberInvitationNotice } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY &&
  (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('BE-05/BE-08 academic attendance authenticated API integration', () => {
  const notices: ActivationNotice[] = [];
  const invitations: Array<{ memberId: string; token: string }> = [];
  const instituteIds: string[] = [];
  const authIds: string[] = [];
  const planIds: string[] = [];
  const subscriptionIds: string[] = [];
  const courseIds: string[] = [];
  const subjectIds: string[] = [];
  const batchIds: string[] = [];
  const professorIds: string[] = [];
  const memberIds: string[] = [];
  const studentIds: string[] = [];
  const enrollmentIds: string[] = [];
  const assignmentIds: string[] = [];
  const lectureIds: string[] = [];
  const sessionIds: string[] = [];
  const holidayIds: string[] = [];
  const authService = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({
    auth: authService, sendMemberInvitation: (notice: MemberInvitationNotice) => { invitations.push(notice); }, rateLimitEnabled: false,
  }) });
  const phone = () => `+9192${randomInt(10_000_000, 99_999_999)}`;

  const registerOwner = async (email: string, name: string) => {
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Lecture', last_name: 'Owner', email, phone: phone(), institute_name: name, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    authIds.push(refs.authId); instituteIds.push(refs.instituteId);
    const token = [...notices].reverse().find((notice) => notice.authId === refs.authId)?.token;
    if (!token) throw new Error('Owner activation notice missing');
    const activated = await request(app).post('/v1/institutes/activate').send({ token, password: 'OwnerPassword123!' }).expect(200);
    const accessToken = activated.body.data.access_token as string;
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('Authorization', `Bearer ${accessToken}`).send({}).expect(200);
    return { ...refs, accessToken };
  };

  const enableAcademic = async (ownerAuthId: string, suffix: string) => {
    await retireTrialForFixture(ownerAuthId);
    const db = adminDb();
    const { data: plan, error: pErr } = await db.from('platform_plans').insert({ code: `be05-${suffix}`, name: `BE05 ${suffix}`, status: 'active' }).select('id').single();
    if (pErr || !plan) throw pErr ?? new Error('Plan fixture failed');
    planIds.push(plan.id);
    const { data: actor, error: aErr } = await db.from('platform_auth').select('id').limit(1).single();
    if (aErr || !actor) throw aErr ?? new Error('Platform actor missing');
    const { data: version, error: vErr } = await db.from('platform_plan_versions').insert({
      plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft',
      effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id,
    }).select('id').single();
    if (vErr || !version) throw vErr ?? new Error('Version fixture failed');
    const { data: features, error: fErr } = await db.from('platform_features').select('id,key,feature_type');
    if (fErr) throw fErr;
    const { error: eErr } = await db.from('platform_plan_entitlements').insert((features ?? []).map((f) => ({
      plan_version_id: version.id, feature_id: f.id, is_enabled: f.key === 'academic.enabled' || f.feature_type !== 'boolean',
      limit_value: f.feature_type === 'limit' ? 100 : null,
    })));
    if (eErr) throw eErr;
    const { error: pubErr } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (pubErr) throw pubErr;
    const { data: sub, error: sErr } = await db.rpc('service_activate_owner_subscription', {
      p_owner_auth_id: ownerAuthId, p_plan_version_id: version.id, p_payment_confirmed: true, p_payment_reference: `BE05-${suffix}`,
    });
    if (sErr || !sub) throw sErr ?? new Error('Subscription fixture failed');
    subscriptionIds.push((sub as { id: string }).id);
  };

  afterAll(async () => {
    const db = adminDb();
    if (holidayIds.length) await db.from('academic_holidays').delete().in('id', holidayIds);
    if (sessionIds.length) {
      await db.from('academic_attendance_events').delete().in('attendance_session_id', sessionIds);
      await db.from('academic_student_attendance').delete().in('attendance_session_id', sessionIds);
      await db.from('academic_attendance_sessions').delete().in('id', sessionIds);
    }
    if (lectureIds.length) await db.from('academic_lectures').delete().in('id', lectureIds);
    if (assignmentIds.length) await db.from('student_batch_assignments').delete().in('id', assignmentIds);
    if (enrollmentIds.length) await db.from('student_enrollments').delete().in('id', enrollmentIds);
    if (studentIds.length) await db.from('students').delete().in('id', studentIds);
    if (professorIds.length) await db.from('institute_professors').delete().in('id', professorIds);
    if (memberIds.length) {
      const { data: members } = await db.from('institute_members').select('id,auth_id').in('id', memberIds);
      await db.from('institute_member_roles').delete().in('member_id', memberIds);
      await db.from('institute_members').update({ status: 'inactive' }).in('id', memberIds);
      const linkedAuthIds = (members ?? []).map((member) => member.auth_id).filter((id): id is string => Boolean(id));
      if (linkedAuthIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', linkedAuthIds);
    }
    if (batchIds.length) await db.from('academic_batches').delete().in('id', batchIds);
    if (subjectIds.length) await db.from('academic_subjects').delete().in('id', subjectIds);
    if (courseIds.length) await db.from('academic_courses').delete().in('id', courseIds);
    if (subscriptionIds.length) await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', subscriptionIds);
    if (instituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', instituteIds);
    if (authIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', authIds);
    if (planIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', planIds);
  }, 30_000);

  it('keeps the approved attendance tables available to service-role maintenance reads', async () => {
    const db = adminDb();
    const [sessions, records, events] = await Promise.all([
      db.from('academic_attendance_sessions').select('id').limit(1),
      db.from('academic_student_attendance').select('id').limit(1),
      db.from('academic_attendance_events').select('id').limit(1),
    ]);
    expect(sessions.error).toBeNull();
    expect(records.error).toBeNull();
    expect(events.error).toBeNull();
  });

  it('rejects attendance RPC writes without an authenticated institute member', async () => {
    const { error } = await adminDb().rpc('manage_academic_lecture_attendance', {
      p_institute_id: randomUUID(), p_action: 'create_session', p_payload: { lecture_id: randomUUID() },
    });
    expect(error).not.toBeNull();
    expect(error?.code).toBe('42501');
  });

  it('keeps reception visits separate from lecture attendance sessions', async () => {
    const db = adminDb();
    const [sessions, visits] = await Promise.all([
      db.from('academic_attendance_sessions').select('id, attendance_type').limit(1),
      db.from('institute_attendance_visits').select('id').limit(1),
    ]);
    expect(sessions.error).toBeNull();
    expect(visits.error).toBeNull();
    expect(sessions.data?.every((row) => row.attendance_type === 'lecture' || row.attendance_type === 'daily')).toBe(true);
  });

  it('covers authenticated lecture attendance, reports, corrections, tenant isolation, and lifecycle history', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerOwner(`be05.${suffix}@example.com`, `BE05 ${suffix}`);
    const other = await registerOwner(`be05.other.${suffix}@example.com`, `BE05 Other ${suffix}`);
    await enableAcademic(owner.authId, suffix);
    const db = adminDb();
    const base = `/v1/institutes/${owner.instituteId}`;
    const auth = { Authorization: `Bearer ${owner.accessToken}` };
    const otherAuth = { Authorization: `Bearer ${other.accessToken}` };

    const { data: course, error: cErr } = await db.from('academic_courses').insert({ institute_id: owner.instituteId, code: `C${suffix}`, name: `Course ${suffix}`, base_fee: 0 }).select('id').single();
    if (cErr || !course) throw cErr ?? new Error('Course fixture failed'); courseIds.push(course.id);
    const { data: secondCourse, error: secondCourseError } = await db.from('academic_courses').insert({ institute_id: owner.instituteId, code: `D${suffix}`, name: `Second course ${suffix}`, base_fee: 0 }).select('id').single();
    if (secondCourseError || !secondCourse) throw secondCourseError ?? new Error('Second course fixture failed'); courseIds.push(secondCourse.id);
    const { data: subject, error: subErr } = await db.from('academic_subjects').insert({ institute_id: owner.instituteId, code: `S${suffix}`, name: `Subject ${suffix}` }).select('id').single();
    if (subErr || !subject) throw subErr ?? new Error('Subject fixture failed'); subjectIds.push(subject.id);
    const { data: batch, error: bErr } = await db.from('academic_batches').insert({ institute_id: owner.instituteId, branch_id: owner.mainBranchId, course_id: course.id, code: `B${suffix}`, name: `Batch ${suffix}`, status: 'active' }).select('id').single();
    if (bErr || !batch) throw bErr ?? new Error('Batch fixture failed'); batchIds.push(batch.id);
    const { data: nextBatch, error: nbErr } = await db.from('academic_batches').insert({ institute_id: owner.instituteId, branch_id: owner.mainBranchId, course_id: course.id, code: `N${suffix}`, name: `Next ${suffix}`, status: 'active' }).select('id').single();
    if (nbErr || !nextBatch) throw nbErr ?? new Error('Second batch fixture failed'); batchIds.push(nextBatch.id);
    const { data: multiBatch, error: multiBatchError } = await db.from('academic_batches').insert({ institute_id: owner.instituteId, branch_id: owner.mainBranchId, course_id: secondCourse.id, code: `M${suffix}`, name: `Multi ${suffix}`, status: 'active' }).select('id').single();
    if (multiBatchError || !multiBatch) throw multiBatchError ?? new Error('Multi-enrollment batch fixture failed'); batchIds.push(multiBatch.id);
    const { data: professor, error: pErr } = await db.from('institute_professors').insert({ institute_id: owner.instituteId, member_id: owner.ownerMemberId, professor_code: `P${suffix}`, status: 'active' }).select('id').single();
    if (pErr || !professor) throw pErr ?? new Error('Professor fixture failed'); professorIds.push(professor.id);

    const attendanceDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const lectureStart = `${attendanceDate}T09:00:00.000Z`;
    const { data: lecture, error: lErr } = await db.from('academic_lectures').insert({ institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id, subject_id: subject.id, starts_at: lectureStart, ends_at: `${attendanceDate}T10:00:00.000Z`, status: 'completed' }).select('id').single();
    if (lErr || !lecture) throw lErr ?? new Error('Lecture fixture failed'); lectureIds.push(lecture.id);

    const { data: professorRole, error: roleErr } = await db.from('institute_roles').select('id').eq('institute_id', owner.instituteId).eq('system_key', 'professor').single();
    if (roleErr || !professorRole) throw roleErr ?? new Error('Professor role fixture missing');
    const memberResponse = await request(app).post(`/v1/institutes/${owner.instituteId}/members`).set(auth).send({
      first_name: 'Unassigned', last_name: 'Professor', email: `unassigned.${suffix}@example.com`, branch_access_type: 'all', role_ids: [professorRole.id],
    }).expect(201);
    const unassignedMemberId = memberResponse.body.data.member.id as string; memberIds.push(unassignedMemberId);
    await request(app).post(`/v1/institutes/${owner.instituteId}/members/${unassignedMemberId}/invite`).set(auth).send({}).expect(201);
    const inviteToken = [...invitations].reverse().find((notice) => notice.memberId === unassignedMemberId)?.token;
    if (!inviteToken) throw new Error('Professor invitation token missing');
    const accepted = await request(app).post('/v1/institutes/invitations/accept').send({ token: inviteToken, password: 'ProfessorPass123!' }).expect(200);
    const unassignedToken = accepted.body.data.access_token as string;
    const { data: unassignedProfessor, error: upErr } = await db.from('institute_professors').insert({
      institute_id: owner.instituteId, member_id: unassignedMemberId, professor_code: `U${suffix}`, status: 'active',
    }).select('id').single();
    if (upErr || !unassignedProfessor) throw upErr ?? new Error('Unassigned professor fixture failed'); professorIds.push(unassignedProfessor.id);

    const assignments: string[] = [];
    for (const n of [1, 2, 3]) {
      const { data: student, error: stErr } = await db.from('students').insert({ institute_id: owner.instituteId, student_code: `ST${suffix}${n}`, first_name: `Student ${n}`, status: 'active' }).select('id').single();
      if (stErr || !student) throw stErr ?? new Error('Student fixture failed'); studentIds.push(student.id);
      const { data: enrollment, error: enErr } = await db.from('student_enrollments').insert({
        institute_id: owner.instituteId, student_id: student.id, course_id: course.id, branch_id: owner.mainBranchId,
        enrollment_code: `E${suffix}${n}`, admission_date: attendanceDate, start_date: attendanceDate, status: 'active',
        admitted_by: owner.ownerMemberId, idempotency_key: randomUUID(),
      }).select('id').single();
      if (enErr || !enrollment) throw enErr ?? new Error('Enrollment fixture failed'); enrollmentIds.push(enrollment.id);
      const { data: assignment, error: asErr } = await db.from('student_batch_assignments').insert({
        institute_id: owner.instituteId, enrollment_id: enrollment.id, batch_id: batch.id, start_date: attendanceDate, assigned_by: owner.ownerMemberId,
      }).select('id').single();
      if (asErr || !assignment) throw asErr ?? new Error('Assignment fixture failed'); assignmentIds.push(assignment.id); assignments.push(assignment.id);
    }
    const { data: secondEnrollment, error: secondEnrollmentError } = await db.from('student_enrollments').insert({
      institute_id: owner.instituteId, student_id: studentIds[0]!, course_id: secondCourse.id, branch_id: owner.mainBranchId,
      enrollment_code: `EX${suffix}`, admission_date: attendanceDate, start_date: attendanceDate, status: 'active',
      admitted_by: owner.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single();
    if (secondEnrollmentError || !secondEnrollment) throw secondEnrollmentError ?? new Error('Second enrollment fixture failed'); enrollmentIds.push(secondEnrollment.id);
    const { data: secondAssignment, error: secondAssignmentError } = await db.from('student_batch_assignments').insert({
      institute_id: owner.instituteId, enrollment_id: secondEnrollment.id, batch_id: multiBatch.id,
      start_date: attendanceDate, assigned_by: owner.ownerMemberId,
    }).select('id').single();
    if (secondAssignmentError || !secondAssignment) throw secondAssignmentError ?? new Error('Second batch assignment fixture failed'); assignmentIds.push(secondAssignment.id);

    await request(app).get(`${base}/attendance-sessions`).expect(401);
    await request(app).post(`${base}/lectures/${lecture.id}/attendance-session`).set({ Authorization: `Bearer ${unassignedToken}` }).send({}).expect(403)
      .then((response) => expect(response.body.error.code).toBe('PERMISSION_DENIED'));
    const created = await request(app).post(`${base}/lectures/${lecture.id}/attendance-session`).set(auth).send({}).expect(201);
    const sessionId = created.body.data.session.id as string; sessionIds.push(sessionId);
    const roster = await request(app).get(`${base}/attendance-sessions/${sessionId}/roster`).set(auth).expect(200);
    expect(roster.body.data.roster).toHaveLength(3);
    const receptionVisits = await db.from('institute_attendance_visits').select('id').eq('institute_id', owner.instituteId).in('student_id', studentIds);
    expect(receptionVisits.error).toBeNull();
    expect(receptionVisits.data).toHaveLength(0);
    await request(app).get(`${base}/attendance-sessions/${sessionId}`).set(otherAuth).expect(403);
    await request(app).get(`${base}/students/${studentIds[0]}/attendance-history`).set(otherAuth).expect(403);

    // Individual and bulk marks, including a concurrent idempotent update to one record.
    await request(app).put(`${base}/attendance-sessions/${sessionId}/records/${assignments[0]}`).set(auth).send({ status: 'present' }).expect(200);
    const concurrent = await Promise.all([
      request(app).put(`${base}/attendance-sessions/${sessionId}/records/${assignments[0]}`).set(auth).send({ status: 'late' }),
      request(app).put(`${base}/attendance-sessions/${sessionId}/records/${assignments[0]}`).set(auth).send({ status: 'present' }),
    ]);
    expect(concurrent.map((r) => r.status)).toEqual([200, 200]);
    // The second item is invalid; the valid first row must roll back with it.
    await request(app).put(`${base}/attendance-sessions/${sessionId}/records`).set(auth).send({ records: [
      { batch_assignment_id: assignments[1], status: 'absent' },
      { batch_assignment_id: randomUUID(), status: 'present' },
    ] }).expect(409);
    const rolledBack = await db.from('academic_student_attendance').select('id')
      .eq('attendance_session_id', sessionId).eq('batch_assignment_id', assignments[1]!);
    expect(rolledBack.error).toBeNull();
    expect(rolledBack.data).toHaveLength(0);
    await request(app).put(`${base}/attendance-sessions/${sessionId}/records`).set(auth).send({ records: [
      { batch_assignment_id: assignments[1], status: 'absent' }, { batch_assignment_id: assignments[2], status: 'excused' },
    ] }).expect(200);
    await request(app).post(`${base}/attendance-sessions/${sessionId}/finalize`).set(auth).send({}).expect(200);

    const listed = await request(app).get(`${base}/attendance-sessions`).set(auth).query({ status: 'finalized', batch_id: batch.id, subject_id: subject.id, from_date: attendanceDate, to_date: attendanceDate, limit: 1, offset: 0 }).expect(200);
    expect(listed.body.data.sessions).toHaveLength(1);
    expect(listed.body.pagination.total).toBe(1);
    const pagedOut = await request(app).get(`${base}/attendance-sessions`).set(auth).query({ status: 'finalized', limit: 1, offset: 1 }).expect(200);
    expect(pagedOut.body.data.sessions).toHaveLength(0);
    expect(pagedOut.body.pagination.total).toBeGreaterThanOrEqual(1);
    await request(app).get(`${base}/attendance-sessions`).set(auth).query({ from_date: '2099-01-01', limit: 10, offset: 0 }).expect(200).then((r) => expect(r.body.data.sessions).toHaveLength(0));
    const history = await request(app).get(`${base}/students/${studentIds[0]}/attendance-history`).set(auth).query({ from_date: attendanceDate, to_date: attendanceDate, limit: 10, offset: 0 }).expect(200);
    expect(history.body.data.attendance).toHaveLength(1);
    const emptyHistory = await request(app).get(`${base}/students/${studentIds[0]!}/attendance-history`).set(auth).query({ from_date: '2099-01-01', limit: 10, offset: 0 }).expect(200);
    expect(emptyHistory.body.data.attendance).toHaveLength(0);
    const batchSummary = await request(app).get(`${base}/batches/${batch.id}/attendance-summary`).set(auth).expect(200);
    expect(batchSummary.body.data).toBeTruthy();
    const subjectSummary = await request(app).get(`${base}/subjects/${subject.id}/attendance-summary`).set(auth).expect(200);
    expect(subjectSummary.body.data).toBeTruthy();
    const events = await request(app).get(`${base}/attendance-sessions/${sessionId}/events`).set(auth).expect(200);
    expect(events.body.data.events.length).toBeGreaterThan(0);

    // Correction/reopen are available only via the correction permission (administrator owns it).
    const { data: correctionRecord, error: correctionRecordError } = await db.from('academic_student_attendance')
      .select('id').eq('attendance_session_id', sessionId).eq('batch_assignment_id', assignments[0]!).single();
    if (correctionRecordError || !correctionRecord) throw correctionRecordError ?? new Error('Attendance record missing');
    await request(app).patch(`${base}/attendance-sessions/${sessionId}/records/correction`).set(auth).send({ record_id: correctionRecord.id, status: 'late', reason: 'Approved correction test' }).expect(200);
    await request(app).post(`${base}/attendance-sessions/${sessionId}/reopen`).set(auth).send({ reason: 'Approved reopen test' }).expect(200);
    await request(app).post(`${base}/attendance-sessions/${sessionId}/finalize`).set(auth).send({}).expect(200);

    // A same-day completion that would exclude finalized attendance returns 409 conflict.
    const dayBefore = new Date(new Date(`${attendanceDate}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
    const transferDate = new Date(new Date(`${attendanceDate}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
    const { error: widenErr } = await db.from('student_batch_assignments').update({ start_date: dayBefore }).eq('id', assignments[1]!);
    if (widenErr) throw widenErr;
    const sameDayBlocked = await request(app)
      .patch(`${base}/enrollments/${enrollmentIds[1]!}/status`)
      .set(auth)
      .send({ status: 'completed', effective_date: attendanceDate })
      .expect(409);
    expect(sameDayBlocked.body.error.code).toBe('ATTENDANCE_FINALIZED_ASSIGNMENT_IMMUTABLE');

    // A valid future transfer closes the old effective period at the attendance date.
    const transfer = await userDb(owner.accessToken).rpc('assign_student_to_batch', {
      p_institute_id: owner.instituteId, p_enrollment_id: enrollmentIds[0]!, p_batch_id: nextBatch.id,
      p_start_date: transferDate, p_roll_number: `R${suffix}1`, p_change_reason: 'BE07 transfer regression', p_branch_id: owner.mainBranchId,
    });
    expect(transfer.error).toBeNull();
    const completed = await userDb(owner.accessToken).rpc('update_student_enrollment_status', {
      p_institute_id: owner.instituteId, p_enrollment_id: enrollmentIds[1]!, p_status: 'completed', p_effective_date: transferDate,
    });
    expect(completed.error).toBeNull();
    const protectedHistory = await request(app).get(`${base}/students/${studentIds[0]!}/attendance-history`).set(auth).expect(200);
    expect(protectedHistory.body.data.attendance).toHaveLength(1);
    const { data: oldAssignment, error: oldErr } = await db.from('student_batch_assignments').select('start_date,end_date,batch_id').eq('id', assignments[0]!).single();
    if (oldErr) throw oldErr;
    expect(oldAssignment.end_date).toBe(attendanceDate);
    expect(oldAssignment.batch_id).toBe(batch.id);

    // A retroactive boundary that would invalidate the finalized mark remains rejected.
    const { error: invalidBoundary } = await db.from('student_batch_assignments').update({ start_date: transferDate }).eq('id', assignments[0]!);
    expect(invalidBoundary).not.toBeNull();
    const records = await db.from('academic_student_attendance').select('id,status').eq('attendance_session_id', sessionId);
    expect(records.error).toBeNull();
    expect(records.data).toHaveLength(3);

    // Daily attendance shares the existing lifecycle and remains separately queryable.
    const { data: holiday, error: holidayError } = await db.from('academic_holidays').insert({
      institute_id: owner.instituteId, branch_id: null, name: `Daily test holiday ${suffix}`,
      start_date: attendanceDate, end_date: attendanceDate, created_by: owner.ownerMemberId,
    }).select('id').single();
    if (holidayError || !holiday) throw holidayError ?? new Error('Holiday fixture failed');
    holidayIds.push(holiday.id);
    const dailyDate = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const historicalDaily = await request(app).post(`${base}/batches/${batch.id}/daily-attendance-sessions`).set(auth)
      .send({ attendance_date: dailyDate }).expect(201);
    sessionIds.push(historicalDaily.body.data.session.id as string);
    const futureDate = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await request(app).post(`${base}/batches/${batch.id}/daily-attendance-sessions`).set(auth)
      .send({ attendance_date: futureDate }).expect(400);
    await request(app).post(`${base}/batches/${batch.id}/daily-attendance-sessions`).set({ Authorization: `Bearer ${unassignedToken}` })
      .send({ attendance_date: attendanceDate }).expect(403);
    const dailyCreates = await Promise.all([
      request(app).post(`${base}/batches/${batch.id}/daily-attendance-sessions`).set(auth).send({ attendance_date: attendanceDate }),
      request(app).post(`${base}/batches/${batch.id}/daily-attendance-sessions`).set(auth).send({ attendance_date: attendanceDate }),
    ]);
    expect(dailyCreates.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(dailyCreates[0].body.data.session.id).toBe(dailyCreates[1].body.data.session.id);
    const dailyCreated = dailyCreates.find((response) => response.status === 201)!;
    const dailySessionId = dailyCreated.body.data.session.id as string; sessionIds.push(dailySessionId);
    expect(dailyCreated.body.data.session.attendance_type).toBe('daily');
    const dailyDuplicate = await request(app).post(`${base}/batches/${batch.id}/daily-attendance-sessions`).set(auth)
      .send({ attendance_date: attendanceDate }).expect(200);
    expect(dailyDuplicate.body.data.session.id).toBe(dailySessionId);
    const otherBatchDaily = await request(app).post(`${base}/batches/${nextBatch.id}/daily-attendance-sessions`).set(auth)
      .send({ attendance_date: attendanceDate }).expect(201);
    sessionIds.push(otherBatchDaily.body.data.session.id as string);
    expect(otherBatchDaily.body.data.session.id).not.toBe(dailySessionId);
    const multiBatchDaily = await request(app).post(`${base}/batches/${multiBatch.id}/daily-attendance-sessions`).set(auth)
      .send({ attendance_date: attendanceDate }).expect(201);
    const multiBatchSessionId = multiBatchDaily.body.data.session.id as string; sessionIds.push(multiBatchSessionId);
    await request(app).put(`${base}/attendance-sessions/${multiBatchSessionId}/records`).set(auth).send({ records: [
      { batch_assignment_id: secondAssignment.id, status: 'present' },
    ] }).expect(200);
    await request(app).post(`${base}/attendance-sessions/${multiBatchSessionId}/finalize`).set(auth).send({}).expect(200);
    await request(app).get(`${base}/attendance-sessions/${dailySessionId}`).set(otherAuth).expect(403);
    await request(app).get(`${base}/attendance-sessions/${dailySessionId}/roster`).set(auth).expect(200)
      .then((r) => expect(r.body.data.roster).toHaveLength(3));
    await request(app).post(`${base}/attendance-sessions/${dailySessionId}/finalize`).set(auth).send({}).expect(409);
    await request(app).put(`${base}/attendance-sessions/${dailySessionId}/records`).set(auth).send({ records: [
      { batch_assignment_id: assignments[0], status: 'present' },
      { batch_assignment_id: randomUUID(), status: 'absent' },
    ] }).expect(409);
    expect((await db.from('academic_student_attendance').select('id').eq('attendance_session_id', dailySessionId)).data).toHaveLength(0);
    await request(app).put(`${base}/attendance-sessions/${dailySessionId}/records`).set(auth).send({ records: [
      { batch_assignment_id: assignments[0], status: 'present' },
      { batch_assignment_id: assignments[1], status: 'absent' },
      { batch_assignment_id: assignments[2], status: 'excused' },
    ] }).expect(200);
    await request(app).post(`${base}/attendance-sessions/${dailySessionId}/finalize`).set(auth).send({}).expect(200);
    const dailyListed = await request(app).get(`${base}/attendance-sessions`).set(auth)
      .query({ attendance_type: 'daily', batch_id: batch.id, from_date: attendanceDate, to_date: attendanceDate }).expect(200);
    expect(dailyListed.body.data.sessions).toHaveLength(1);
    const dailyHistory = await request(app).get(`${base}/students/${studentIds[0]}/attendance-history`).set(auth)
      .query({ attendance_type: 'daily', from_date: attendanceDate, to_date: attendanceDate }).expect(200);
    expect(dailyHistory.body.data.attendance).toHaveLength(2);
    expect(new Set(dailyHistory.body.data.attendance.map((item: { session: { batch_id: string } }) => item.session.batch_id)).size).toBe(2);
    expect(dailyHistory.body.data.attendance[0].lecture).toBeNull();
    const dailySummary = await request(app).get(`${base}/batches/${batch.id}/attendance-summary`).set(auth)
      .query({ attendance_type: 'daily', from_date: attendanceDate, to_date: attendanceDate }).expect(200);
    expect(dailySummary.body.data.attendance_percentage).toBe(50);
    const dailyRecord = await db.from('academic_student_attendance').select('id')
      .eq('attendance_session_id', dailySessionId).eq('batch_assignment_id', assignments[1]!).single();
    if (dailyRecord.error || !dailyRecord.data) throw dailyRecord.error ?? new Error('Daily attendance record missing');
    await request(app).patch(`${base}/attendance-sessions/${dailySessionId}/records/correction`).set(auth)
      .send({ record_id: dailyRecord.data.id, status: 'late', reason: 'Daily attendance correction test' }).expect(200);
    const correctedDailySummary = await request(app).get(`${base}/batches/${batch.id}/attendance-summary`).set(auth)
      .query({ attendance_type: 'daily', from_date: attendanceDate, to_date: attendanceDate }).expect(200);
    expect(correctedDailySummary.body.data.attendance_percentage).toBe(100);
    const dailyEvents = await request(app).get(`${base}/attendance-sessions/${dailySessionId}/events`).set(auth).expect(200);
    expect(dailyEvents.body.data.events.some((event: { event_type: string }) => event.event_type === 'student_corrected')).toBe(true);

    const dailySessionHistory = await request(app).get(`${base}/students/${studentIds[0]}/attendance-history`).set(auth)
      .query({ attendance_type: 'daily', from_date: attendanceDate, to_date: attendanceDate }).expect(200);
    expect(dailySessionHistory.body.data.attendance).toHaveLength(2);
  }, 60_000);
});
