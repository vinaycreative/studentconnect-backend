import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter, type MemberInvitationNotice } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY &&
  (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET,
);
const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('BE-04 institute reception attendance API (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];
  const createdStudentIds: string[] = [];
  const createdEnrollmentIds: string[] = [];
  const createdCourseIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdProfessorIds: string[] = [];
  const createdLectureIds: string[] = [];
  const createdFeeAgreementIds: string[] = [];
  const createdFeeInstallmentIds: string[] = [];
  const createdBatchAssignmentIds: string[] = [];
  const createdAttendanceSessionIds: string[] = [];
  const createdBranchIds: string[] = [];
  const createdCardIds: string[] = [];
  const createdVisitIds: string[] = [];
  const authService = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({
    institutesRouter: createInstitutesRouter({
      auth: authService,
      sendMemberInvitation: (_notice: MemberInvitationNotice) => undefined,
      rateLimitEnabled: false,
    }),
  });
  const randPhone = () => `+9192${randomInt(10_000_000, 99_999_999)}`;

  const registerOwner = async (email: string, instituteName: string) => {
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Reception', last_name: 'Owner', email, phone: randPhone(), institute_name: instituteName, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdAuthIds.push(refs.authId); createdInstituteIds.push(refs.instituteId);
    const activation = notices.slice().reverse().find((notice) => notice.authId === refs.authId)?.token;
    if (!activation) throw new Error('Activation notice not captured');
    const login = await request(app).post('/v1/institutes/activate')
      .send({ token: activation, password: 'OwnerPassword123!' }).expect(200);
    const token = login.body.data.access_token as string;
    return { ...refs, token };
  };

  const activateAcademicSubscription = async (ownerAuthId: string, suffix: string) => {
    await retireTrialForFixture(ownerAuthId);
    const db = adminDb();
    const { data: plan, error: planError } = await db.from('platform_plans').insert({
      code: `attendance-${suffix}`, name: `Attendance ${suffix}`, status: 'active',
    }).select('id').single();
    if (planError || !plan) throw planError ?? new Error('Plan creation failed');
    createdPlanIds.push(plan.id);
    const { data: actor, error: actorError } = await db.from('platform_auth').select('id').limit(1).single();
    if (actorError || !actor) throw actorError ?? new Error('Platform actor not found');
    const { data: version, error: versionError } = await db.from('platform_plan_versions').insert({
      plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft',
      effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id,
    }).select('id').single();
    if (versionError || !version) throw versionError ?? new Error('Plan version creation failed');
    const { data: features, error: featureError } = await db.from('platform_features').select('id, key, feature_type');
    if (featureError) throw featureError;
    const { error: entitlementError } = await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({
      plan_version_id: version.id, feature_id: feature.id,
      is_enabled: feature.key === 'academic.enabled' || feature.key === 'fees.enabled' || feature.feature_type !== 'boolean',
      limit_value: feature.feature_type === 'limit' ? 500 : null,
    })));
    if (entitlementError) throw entitlementError;
    const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (publishError) throw publishError;
    const { data: subscription, error: subscriptionError } = await db.rpc('service_activate_owner_subscription', {
      p_owner_auth_id: ownerAuthId, p_plan_version_id: version.id, p_payment_confirmed: true,
      p_payment_reference: `ATTENDANCE-${suffix}`,
    });
    if (subscriptionError || !subscription) throw subscriptionError ?? new Error('Subscription activation failed');
    createdSubscriptionIds.push((subscription as { id: string }).id);
  };

  afterAll(async () => {
    const db = adminDb();
    if (createdVisitIds.length) await db.from('institute_attendance_visit_events').delete().in('visit_id', createdVisitIds);
    if (createdVisitIds.length) await db.from('institute_attendance_visits').delete().in('id', createdVisitIds);
    if (createdAttendanceSessionIds.length) {
      await db.from('academic_attendance_events').delete().in('attendance_session_id', createdAttendanceSessionIds);
      await db.from('academic_student_attendance').delete().in('attendance_session_id', createdAttendanceSessionIds);
      await db.from('academic_attendance_sessions').delete().in('id', createdAttendanceSessionIds);
    }
    if (createdFeeInstallmentIds.length) await db.from('student_fee_installments').delete().in('id', createdFeeInstallmentIds);
    if (createdFeeAgreementIds.length) await db.from('student_fee_agreements').delete().in('id', createdFeeAgreementIds);
    if (createdLectureIds.length) await db.from('academic_lectures').delete().in('id', createdLectureIds);
    if (createdProfessorIds.length) await db.from('institute_professors').delete().in('id', createdProfessorIds);
    if (createdCardIds.length) await db.from('student_id_cards').delete().in('id', createdCardIds);
    if (createdBatchAssignmentIds.length) await db.from('student_batch_assignments').delete().in('id', createdBatchAssignmentIds);
    if (createdEnrollmentIds.length) await db.from('student_enrollments').delete().in('id', createdEnrollmentIds);
    if (createdStudentIds.length) await db.from('students').delete().in('id', createdStudentIds);
    if (createdBatchIds.length) await db.from('academic_batches').delete().in('id', createdBatchIds);
    if (createdCourseIds.length) await db.from('academic_courses').delete().in('id', createdCourseIds);
    if (createdBranchIds.length) await db.from('institute_branches').delete().in('id', createdBranchIds);
    if (createdSubscriptionIds.length) await db.from('platform_subscriptions')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', createdSubscriptionIds);
    if (createdInstituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstituteIds);
    if (createdAuthIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    if (createdPlanIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', createdPlanIds);
  }, 20_000);

  it('records secure card visits, prevents concurrent duplicate check-ins and retains history after card revocation', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerOwner(`attendance.${suffix}@example.com`, `Attendance ${suffix}`);
    const otherOwner = await registerOwner(`attendance.other.${suffix}@example.com`, `Attendance Other ${suffix}`);
    await activateAcademicSubscription(owner.authId, suffix);
    await activateAcademicSubscription(otherOwner.authId, `other-${suffix}`);
    const db = adminDb();
    const auth = { Authorization: `Bearer ${owner.token}` };
    const otherAuth = { Authorization: `Bearer ${otherOwner.token}` };
    const base = `/v1/institutes/${owner.instituteId}`;
    const { data: roles, error: rolesError } = await db.from('institute_roles').select('id,system_key')
      .eq('institute_id', owner.instituteId).in('system_key', ['professor', 'receptionist']);
    if (rolesError) throw rolesError;
    const { data: attendancePermissions, error: permissionsError } = await db.from('institute_permissions').select('id,key')
      .in('key', ['academic.attendance.read', 'academic.attendance.manage']);
    if (permissionsError) throw permissionsError;
    const roleIds = (roles ?? []).map((role) => role.id);
    const permissionIds = (attendancePermissions ?? []).map((permission) => permission.id);
    const { data: roleGrants, error: grantsError } = await db.from('institute_role_permissions')
      .select('role_id,permission_id').eq('institute_id', owner.instituteId).in('role_id', roleIds).in('permission_id', permissionIds);
    if (grantsError) throw grantsError;
    const roleIdFor = (key: string) => roles?.find((role) => role.system_key === key)?.id;
    const permissionIdFor = (key: string) => attendancePermissions?.find((permission) => permission.key === key)?.id;
    expect(roleGrants?.some((grant) => grant.role_id === roleIdFor('professor') && grant.permission_id === permissionIdFor('academic.attendance.read'))).toBe(true);
    expect(roleGrants?.some((grant) => grant.role_id === roleIdFor('professor') && grant.permission_id === permissionIdFor('academic.attendance.manage'))).toBe(false);
    expect(roleGrants?.some((grant) => grant.role_id === roleIdFor('receptionist') && grant.permission_id === permissionIdFor('academic.attendance.read'))).toBe(true);
    const { data: student, error: studentError } = await db.from('students').insert({
      institute_id: owner.instituteId, student_code: `AT-${suffix.toUpperCase()}`,
      first_name: 'Reception', last_name: `Student ${suffix}`, status: 'active',
    }).select('id,student_code').single();
    if (studentError || !student) throw studentError ?? new Error('Student creation failed');
    createdStudentIds.push(student.id);
    const { data: course, error: courseError } = await db.from('academic_courses').insert({
      institute_id: owner.instituteId, code: `A${suffix.toUpperCase()}`, name: `Attendance ${suffix}`, base_fee: 0,
    }).select('id').single();
    if (courseError || !course) throw courseError ?? new Error('Course creation failed');
    createdCourseIds.push(course.id);
    const { data: secondCourse, error: secondCourseError } = await db.from('academic_courses').insert({
      institute_id: owner.instituteId, code: `E${suffix.toUpperCase()}`, name: `Second attendance ${suffix}`, base_fee: 0,
    }).select('id').single();
    if (secondCourseError || !secondCourse) throw secondCourseError ?? new Error('Second course creation failed');
    createdCourseIds.push(secondCourse.id);
    const today = new Date().toISOString().slice(0, 10);
    const { data: attendanceBranch, error: attendanceBranchError } = await db.from('institute_branches').insert({
      institute_id: owner.instituteId, code: `TMP-${suffix.toUpperCase()}`, name: `Temporary ${suffix}`,
      status: 'active', is_default: false,
    }).select('id').single();
    if (attendanceBranchError || !attendanceBranch) throw attendanceBranchError ?? new Error('Attendance branch creation failed');
    createdBranchIds.push(attendanceBranch.id);
    const { data: professor, error: professorError } = await db.from('institute_professors').insert({
      institute_id: owner.instituteId, member_id: owner.ownerMemberId, professor_code: `P-${suffix.toUpperCase()}`,
    }).select('id').single();
    if (professorError || !professor) throw professorError ?? new Error('Professor creation failed');
    createdProfessorIds.push(professor.id);
    const { data: batch, error: batchError } = await db.from('academic_batches').insert({
      institute_id: owner.instituteId, branch_id: attendanceBranch.id, course_id: course.id,
      code: `B${suffix.toUpperCase()}`, name: `Attendance batch ${suffix}`, status: 'active',
    }).select('id').single();
    if (batchError || !batch) throw batchError ?? new Error('Attendance batch creation failed');
    createdBatchIds.push(batch.id);
    const { data: otherBatch, error: otherBatchError } = await db.from('academic_batches').insert({
      institute_id: owner.instituteId, branch_id: attendanceBranch.id, course_id: course.id,
      code: `C${suffix.toUpperCase()}`, name: `Second attendance batch ${suffix}`, status: 'active',
    }).select('id').single();
    if (otherBatchError || !otherBatch) throw otherBatchError ?? new Error('Second attendance batch creation failed');
    createdBatchIds.push(otherBatch.id);
    const { data: thirdBatch, error: thirdBatchError } = await db.from('academic_batches').insert({
      institute_id: owner.instituteId, branch_id: attendanceBranch.id, course_id: secondCourse.id,
      code: `D${suffix.toUpperCase()}`, name: `Third attendance batch ${suffix}`, status: 'active',
    }).select('id').single();
    if (thirdBatchError || !thirdBatch) throw thirdBatchError ?? new Error('Third attendance batch creation failed');
    createdBatchIds.push(thirdBatch.id);
    const { data: enrollment, error: enrollmentError } = await db.from('student_enrollments').insert({
      institute_id: owner.instituteId, student_id: student.id, course_id: course.id,
      branch_id: attendanceBranch.id, enrollment_code: `E${suffix.toUpperCase()}`,
      admission_date: '2026-12-01', start_date: today, status: 'active',
      admitted_by: owner.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single();
    if (enrollmentError || !enrollment) throw enrollmentError ?? new Error('Enrollment creation failed');
    createdEnrollmentIds.push(enrollment.id);
    const { data: assignment, error: assignmentError } = await db.from('student_batch_assignments').insert({
      institute_id: owner.instituteId, enrollment_id: enrollment.id, batch_id: batch.id,
      start_date: today, assigned_by: owner.ownerMemberId,
    }).select('id').single();
    if (assignmentError || !assignment) throw assignmentError ?? new Error('Attendance assignment creation failed');
    createdBatchAssignmentIds.push(assignment.id);
    const issued = await request(app).post(`${base}/student-id-cards/issue`).set(auth)
      .send({ cards: [{ student_id: student.id, external_identifier: `RECEPTION-${suffix}` }] }).expect(201);
    const card = issued.body.data.cards[0].card as { id: string; card_token: string };
    createdCardIds.push(card.id);
    const secondStudentResult = await db.from('students').insert({
      institute_id: owner.instituteId, student_code: `AT2-${suffix.toUpperCase()}`,
      first_name: 'Multi', last_name: `Batch ${suffix}`, status: 'active',
    }).select('id').single();
    if (secondStudentResult.error || !secondStudentResult.data) throw secondStudentResult.error ?? new Error('Second student creation failed');
    createdStudentIds.push(secondStudentResult.data.id);
    const secondEnrollmentResult = await db.from('student_enrollments').insert({
      institute_id: owner.instituteId, student_id: secondStudentResult.data.id, course_id: course.id,
      branch_id: attendanceBranch.id, enrollment_code: `E2${suffix.toUpperCase()}`,
      admission_date: today, start_date: today, status: 'active', admitted_by: owner.ownerMemberId,
      idempotency_key: randomUUID(),
    }).select('id').single();
    if (secondEnrollmentResult.error || !secondEnrollmentResult.data) throw secondEnrollmentResult.error ?? new Error('Second enrollment creation failed');
    createdEnrollmentIds.push(secondEnrollmentResult.data.id);
    const multiBatchAssignments = await db.from('student_batch_assignments').insert([
      { institute_id: owner.instituteId, enrollment_id: secondEnrollmentResult.data.id, batch_id: otherBatch.id, start_date: today, assigned_by: owner.ownerMemberId },
    ]).select('id');
    if (multiBatchAssignments.error || !multiBatchAssignments.data) throw multiBatchAssignments.error ?? new Error('Multiple batch assignments creation failed');
    createdBatchAssignmentIds.push(...multiBatchAssignments.data.map((row) => row.id));
    const thirdEnrollmentResult = await db.from('student_enrollments').insert({
      institute_id: owner.instituteId, student_id: secondStudentResult.data.id, course_id: secondCourse.id,
      branch_id: attendanceBranch.id, enrollment_code: `E3${suffix.toUpperCase()}`,
      admission_date: today, start_date: today, status: 'active', admitted_by: owner.ownerMemberId,
      idempotency_key: randomUUID(),
    }).select('id').single();
    if (thirdEnrollmentResult.error || !thirdEnrollmentResult.data) throw thirdEnrollmentResult.error ?? new Error('Third enrollment creation failed');
    createdEnrollmentIds.push(thirdEnrollmentResult.data.id);
    const thirdAssignmentResult = await db.from('student_batch_assignments').insert({
      institute_id: owner.instituteId, enrollment_id: thirdEnrollmentResult.data.id, batch_id: thirdBatch.id,
      start_date: today, assigned_by: owner.ownerMemberId,
    }).select('id').single();
    if (thirdAssignmentResult.error || !thirdAssignmentResult.data) throw thirdAssignmentResult.error ?? new Error('Third assignment creation failed');
    createdBatchAssignmentIds.push(thirdAssignmentResult.data.id);
    const secondIssued = await request(app).post(`${base}/student-id-cards/issue`).set(auth)
      .send({ cards: [{ student_id: secondStudentResult.data.id, external_identifier: `RECEPTION2-${suffix}` }] }).expect(201);
    const secondCard = secondIssued.body.data.cards[0].card as { card_token: string; id: string };
    createdCardIds.push(secondCard.id);
    const istDayStart = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())}T00:00:00+05:30`);
    const lectureStartsAt = new Date(Math.max(Date.now() - 10 * 60_000, istDayStart)).toISOString();
    const lectureEndsAt = new Date(Date.now() + 50 * 60_000).toISOString();
    const { data: lecture, error: lectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id,
      title: 'Reception integration lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (lectureError || !lecture) throw lectureError ?? new Error('Lecture creation failed');
    createdLectureIds.push(lecture.id);
    const { data: nextLecture, error: nextLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id,
      title: 'Next reception integration lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (nextLectureError || !nextLecture) throw nextLectureError ?? new Error('Second lecture creation failed');
    createdLectureIds.push(nextLecture.id);
    const { data: dailyPreservationLecture, error: dailyPreservationLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id,
      title: 'Daily preservation lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (dailyPreservationLectureError || !dailyPreservationLecture) throw dailyPreservationLectureError ?? new Error('Daily preservation lecture creation failed');
    createdLectureIds.push(dailyPreservationLecture.id);
    const { data: finalizedDailyLecture, error: finalizedDailyLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id,
      title: 'Finalized daily session lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (finalizedDailyLectureError || !finalizedDailyLecture) throw finalizedDailyLectureError ?? new Error('Finalized daily session lecture creation failed');
    createdLectureIds.push(finalizedDailyLecture.id);
    const { data: multiBatchLecture, error: multiBatchLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: otherBatch.id, professor_id: professor.id,
      title: 'Second batch lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (multiBatchLectureError || !multiBatchLecture) throw multiBatchLectureError ?? new Error('Multi-batch lecture creation failed');
    createdLectureIds.push(multiBatchLecture.id);
    const { data: secondCourseLecture, error: secondCourseLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: thirdBatch.id, professor_id: professor.id,
      title: 'Second course lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (secondCourseLectureError || !secondCourseLecture) throw secondCourseLectureError ?? new Error('Second course lecture creation failed');
    createdLectureIds.push(secondCourseLecture.id);
    const checkInBody = { branch_id: attendanceBranch.id, card_token: card.card_token, lecture_id: lecture.id, enrollment_id: enrollment.id };
    const checkOutBody = { branch_id: attendanceBranch.id, card_token: card.card_token };
    const concurrent = await Promise.all([
      request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody),
      request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody),
    ]);
    expect(concurrent.map((response) => response.status).sort(), JSON.stringify(concurrent.map((r) => r.body))).toEqual([200, 201]);
    const openVisit = concurrent.find((response) => response.status === 201)?.body.data.visit as { id: string; status: string; source: string; attendance_date: string };
    createdVisitIds.push(openVisit.id);
    expect(openVisit.status).toBe('open');
    expect(openVisit.source).toBe('card_scan');
    expect(openVisit.attendance_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const firstRecorded = concurrent.find((response) => response.body.data.outcome === 'recorded');
    const createdLectureSessionId = firstRecorded?.body.data.attendance.session_id as string;
    const createdDailySessionId = firstRecorded?.body.data.daily_attendance.attendance_session_id as string;
    expect(firstRecorded?.body.data.daily_attendance).toMatchObject({ outcome: 'marked', status: 'present' });
    createdAttendanceSessionIds.push(createdLectureSessionId, createdDailySessionId);
    const dailyRecord = await db.from('academic_student_attendance').select('status')
      .eq('institute_id', owner.instituteId).eq('attendance_session_id', createdDailySessionId)
      .eq('batch_assignment_id', assignment.id).single();
    expect(dailyRecord.error).toBeNull();
    expect(dailyRecord.data?.status).toBe('present');

    const multiBatchCheckIn = await request(app).post(`${base}/attendance/check-in`).set(auth)
      .send({ branch_id: attendanceBranch.id, card_token: secondCard.card_token }).expect(201);
    createdVisitIds.push(multiBatchCheckIn.body.data.visit.id as string);
    expect(multiBatchCheckIn.body.data.outcome).toBe('lecture_selection_required');

    const onPremisesResponse = await request(app).get(`${base}/attendance/on-premises`).set(auth);
    expect(onPremisesResponse.status, JSON.stringify(onPremisesResponse.body)).toBe(200);
    const onPremises = onPremisesResponse;
    expect(onPremises.body.data.visits).toHaveLength(2);
    // Check-out is optional: a previous-day open visit must not block today's arrival
    // or appear in the reception list that represents today's on-premises arrivals.
    const { data: instituteTimezoneRow, error: timezoneError } = await db.from('institutes')
      .select('timezone').eq('id', owner.instituteId).single();
    if (timezoneError || !instituteTimezoneRow) throw timezoneError ?? new Error('Institute timezone not found');
    const previousDayCheckInDate = new Date(Date.now() - 26 * 60 * 60 * 1000);
    const previousDayCheckIn = previousDayCheckInDate.toISOString();
    const previousLocalDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: instituteTimezoneRow.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(previousDayCheckInDate);
    const { error: ageOpenVisitError } = await db.from('institute_attendance_visits').update({
      attendance_date: previousLocalDate,
      checked_in_at: previousDayCheckIn,
    }).eq('institute_id', owner.instituteId).eq('id', openVisit.id);
    if (ageOpenVisitError) throw ageOpenVisitError;
    const nextDayCheckIn = await request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody).expect(201);
    const todayVisitId = nextDayCheckIn.body.data.visit.id as string;
    createdVisitIds.push(todayVisitId);
    const todayOnlyOnPremises = await request(app).get(`${base}/attendance/on-premises`).set(auth).expect(200);
    expect(todayOnlyOnPremises.body.data.visits).toHaveLength(2);
    expect(todayOnlyOnPremises.body.data.visits.some((row: { visit: { id: string } }) => row.visit.id === todayVisitId)).toBe(true);
    expect(todayOnlyOnPremises.body.data.visits.some((row: { visit: { id: string } }) => row.visit.id === openVisit.id)).toBe(false);
    const { error: deactivateBranchError } = await db.from('institute_branches')
      .update({ status: 'inactive' }).eq('institute_id', owner.instituteId).eq('id', attendanceBranch.id);
    if (deactivateBranchError) throw deactivateBranchError;
    const checkOut = await request(app).post(`${base}/attendance/check-out`).set(auth).send(checkOutBody).expect(200);
    expect(checkOut.body.data.visit.status).toBe('closed');
    expect(checkOut.body.data.visit.id).toBe(todayVisitId);
    expect(checkOut.body.data.visit.checked_out_at).toBeTruthy();
    const { error: reactivateBranchError } = await db.from('institute_branches')
      .update({ status: 'active' }).eq('institute_id', owner.instituteId).eq('id', attendanceBranch.id);
    if (reactivateBranchError) throw reactivateBranchError;
    await request(app).post(`${base}/attendance/check-out`).set(auth).send(checkOutBody).expect(409);
    const manualPastIn = new Date(Math.max(Date.now() - 60 * 60 * 1000, istDayStart)).toISOString();
    const manualPastOut = new Date(Math.max(Date.now() - 30 * 60 * 1000, istDayStart + 1000)).toISOString();
    const manual = await request(app).post(`${base}/attendance/manual`).set(auth).send({
      branch_id: attendanceBranch.id, student_id: student.id, checked_in_at: manualPastIn,
      checked_out_at: manualPastOut, reason: 'Paper register entry',
      lecture_id: nextLecture.id, enrollment_id: enrollment.id,
    }).expect(201);
    createdVisitIds.push(manual.body.data.visit.id as string);
    const manualLectureSessionId = manual.body.data.attendance.session_id as string;
    createdAttendanceSessionIds.push(manualLectureSessionId);
    expect(manual.body.data.daily_attendance.outcome).toBe('already_marked');

    await request(app).put(`${base}/attendance-sessions/${createdDailySessionId}/records/${assignment.id}`)
      .set(auth).send({ status: 'absent', remarks: 'Manual register mark' }).expect(200);
    const preservedMarkCheckIn = await request(app).post(`${base}/attendance/check-in`).set(auth).send({ ...checkInBody, lecture_id: dailyPreservationLecture.id }).expect(201);
    createdVisitIds.push(preservedMarkCheckIn.body.data.visit.id as string);
    createdAttendanceSessionIds.push(preservedMarkCheckIn.body.data.attendance.session_id as string);
    expect(preservedMarkCheckIn.body.data.daily_attendance).toMatchObject({ outcome: 'already_marked', reason: 'existing_manual_mark' });
    const preservedRecord = await db.from('academic_student_attendance').select('status')
      .eq('institute_id', owner.instituteId).eq('attendance_session_id', createdDailySessionId)
      .eq('batch_assignment_id', assignment.id).single();
    expect(preservedRecord.data?.status).toBe('absent');
    await request(app).post(`${base}/attendance/check-out`).set(auth).send(checkOutBody).expect(200);
    await request(app).post(`${base}/attendance-sessions/${createdDailySessionId}/finalize`).set(auth).send({}).expect(200);
    const finalizedCheckIn = await request(app).post(`${base}/attendance/check-in`).set(auth).send({ ...checkInBody, lecture_id: finalizedDailyLecture.id }).expect(201);
    createdVisitIds.push(finalizedCheckIn.body.data.visit.id as string);
    createdAttendanceSessionIds.push(finalizedCheckIn.body.data.attendance.session_id as string);
    expect(finalizedCheckIn.body.data.daily_attendance).toMatchObject({
      outcome: 'skipped', reason: 'finalized_session', attendance_session_id: createdDailySessionId,
    });
    const activeVisit = await request(app).get(`${base}/attendance/on-premises`).set(auth).expect(200);
    expect(activeVisit.body.data.visits).toHaveLength(2);

    // Fee eligibility is scoped to this enrollment and re-evaluated on each lecture.
    const { data: feeAgreement, error: feeAgreementError } = await db.from('student_fee_agreements').insert({
      institute_id: owner.instituteId, enrollment_id: enrollment.id, currency: 'INR', base_amount: 500,
      discount_value: 0, discount_amount: 0, scholarship_amount: 0, additional_charges: [],
      agreed_amount: 500, agreed_by: owner.ownerMemberId,
    }).select('id').single();
    if (feeAgreementError || !feeAgreement) throw feeAgreementError ?? new Error('Fee agreement creation failed');
    createdFeeAgreementIds.push(feeAgreement.id);
    const { data: overdueInstallment, error: overdueInstallmentError } = await db.from('student_fee_installments').insert({
      institute_id: owner.instituteId, fee_agreement_id: feeAgreement.id, installment_number: 1,
      name: 'Overdue tuition', amount: 500, due_date: '2026-12-16',
      created_by: owner.ownerMemberId,
    }).select('id').single();
    if (overdueInstallmentError || !overdueInstallment) throw overdueInstallmentError ?? new Error('Fee installment creation failed');
    createdFeeInstallmentIds.push(overdueInstallment.id);
    const { data: feeLecture, error: feeLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id,
      title: 'Fee decision lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (feeLectureError || !feeLecture) throw feeLectureError ?? new Error('Fee decision lecture creation failed');
    createdLectureIds.push(feeLecture.id);
    const { data: followingFeeLecture, error: followingFeeLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id,
      title: 'Following fee decision lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (followingFeeLectureError || !followingFeeLecture) throw followingFeeLectureError ?? new Error('Following fee decision lecture creation failed');
    createdLectureIds.push(followingFeeLecture.id);
    const feeAlert = await request(app).post(`${base}/attendance/check-in`).set(auth)
      .send({ ...checkInBody, lecture_id: feeLecture.id }).expect(200);
    expect(feeAlert.body.data.outcome).toBe('fee_approval_required');
    expect(feeAlert.body.data.fee_eligibility).toMatchObject({ eligibility: 'overdue', overdue_amount: 500 });
    const denied = await request(app).post(`${base}/attendance/fee-decisions`).set(auth).send({
      branch_id: attendanceBranch.id, student_id: student.id, visit_id: feeAlert.body.data.visit.id,
      lecture_id: feeLecture.id, enrollment_id: enrollment.id, decision: 'deny', reason: 'Payment confirmation pending',
      idempotency_key: randomUUID(),
    }).expect(200);
    expect(denied.body.data).toMatchObject({ outcome: 'attendance_denied', attendance: { recorded: false }, approval: { decision: 'denied' } });
    const deniedAudit = await db.from('academic_attendance_events').select('event_type,reason,after_state')
      .eq('institute_id', owner.instituteId).eq('id', denied.body.data.approval.event_id).single();
    expect(deniedAudit.error).toBeNull();
    expect(deniedAudit.data).toMatchObject({ event_type: 'fee_approval_denied', reason: 'Payment confirmation pending' });
    const secondFeeAlert = await request(app).post(`${base}/attendance/check-in`).set(auth)
      .send({ ...checkInBody, lecture_id: followingFeeLecture.id }).expect(200);
    expect(secondFeeAlert.body.data.outcome).toBe('fee_approval_required');
    const approved = await request(app).post(`${base}/attendance/fee-decisions`).set(auth).send({
      branch_id: attendanceBranch.id, student_id: student.id, visit_id: secondFeeAlert.body.data.visit.id,
      lecture_id: followingFeeLecture.id, enrollment_id: enrollment.id, decision: 'approve', reason: 'Institute manager approved entry',
      idempotency_key: randomUUID(),
    }).expect(201);
    expect(approved.body.data).toMatchObject({ outcome: 'recorded', attendance: { recorded: true }, approval: { decision: 'approved' } });
    createdAttendanceSessionIds.push(approved.body.data.attendance.session_id as string);
    const approvedAudit = await db.from('academic_attendance_events').select('event_type,reason,after_state')
      .eq('institute_id', owner.instituteId).eq('id', approved.body.data.approval.event_id).single();
    expect(approvedAudit.error).toBeNull();
    expect(approvedAudit.data).toMatchObject({ event_type: 'fee_approval_approved', reason: 'Institute manager approved entry' });
    expect(approvedAudit.data?.after_state).toMatchObject({
      student_id: student.id, enrollment_id: enrollment.id, lecture_id: followingFeeLecture.id,
      fee_snapshot: { eligibility: 'overdue', overdue_amount: 500 },
    });
    const { data: concurrentApprovalLecture, error: concurrentApprovalLectureError } = await db.from('academic_lectures').insert({
      institute_id: owner.instituteId, batch_id: batch.id, professor_id: professor.id,
      title: 'Concurrent fee approval lecture', starts_at: lectureStartsAt, ends_at: lectureEndsAt, status: 'in_progress',
    }).select('id').single();
    if (concurrentApprovalLectureError || !concurrentApprovalLecture) throw concurrentApprovalLectureError ?? new Error('Concurrent fee lecture creation failed');
    createdLectureIds.push(concurrentApprovalLecture.id);
    const concurrentFeeAlert = await request(app).post(`${base}/attendance/check-in`).set(auth)
      .send({ ...checkInBody, lecture_id: concurrentApprovalLecture.id }).expect(200);
    const concurrentDecisionKey = randomUUID();
    const concurrentApprovals = await Promise.all([1, 2].map(() => request(app).post(`${base}/attendance/fee-decisions`).set(auth).send({
      branch_id: attendanceBranch.id, student_id: student.id, visit_id: concurrentFeeAlert.body.data.visit.id,
      lecture_id: concurrentApprovalLecture.id, enrollment_id: enrollment.id, decision: 'approve',
      reason: 'Concurrent approval replay', idempotency_key: concurrentDecisionKey,
    })));
    expect(concurrentApprovals.map((response) => response.status)).toEqual([201, 201]);
    expect(concurrentApprovals[0]?.body.data.attendance.record_id).toBe(concurrentApprovals[1]?.body.data.attendance.record_id);
    const concurrentApprovalAudit = await db.from('academic_attendance_events').select('id', { count: 'exact' })
      .eq('institute_id', owner.instituteId).eq('idempotency_key', concurrentDecisionKey);
    expect(concurrentApprovalAudit.error).toBeNull();
    expect(concurrentApprovalAudit.count).toBe(1);
    createdAttendanceSessionIds.push(concurrentApprovals[0]?.body.data.attendance.session_id as string);

    await request(app).post(`${base}/attendance/check-out`).set(auth).send(checkOutBody).expect(200);
    const manualVisitId = manual.body.data.visit.id as string;
    expect(manual.body.data.visit.status).toBe('closed');
    await request(app).patch(`${base}/attendance/visits/${manualVisitId}/correction`).set(auth)
      .send({ checked_in_at: new Date(Date.now() - 3_300_000).toISOString(), reason: 'Corrected entry time' }).expect(200);
    const events = await request(app).get(`${base}/attendance/visits/${manualVisitId}/events`).set(auth).expect(200);
    expect(events.body.data.events.map((event: { event_type: string }) => event.event_type)).toEqual(['manually_recorded', 'corrected']);
    await request(app).patch(`${base}/attendance/visits/${manualVisitId}/correction`).set(auth)
      .send({ void: true, reason: 'Duplicate paper entry' }).expect(200);

    const cardReplacement = await request(app).post(`${base}/student-id-cards/${card.id}/replace`).set(auth)
      .send({ external_identifier: `NEW-RECEPTION-${suffix}` }).expect(201);
    createdCardIds.push(cardReplacement.body.data.card.card.id as string);
    const dayVisits = await request(app).get(`${base}/attendance/visits`)
      .query({ attendance_date: previousLocalDate, branch_id: attendanceBranch.id }).set(auth).expect(200);
    expect(dayVisits.body.data.visits.some((visit: { visit: { id: string } }) => visit.visit.id === openVisit.id)).toBe(true);
    const studentHistory = await request(app).get(`${base}/attendance/students/${student.id}/visits`).set(auth).expect(200);
    expect(studentHistory.body.data.visits.length).toBeGreaterThanOrEqual(4);
    const crossTenant = await request(app).get(`${base}/attendance/on-premises`).set(otherAuth);
    expect([403, 404]).toContain(crossTenant.status);
    await request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody).expect(404);
    await request(app).post(`${base}/attendance/check-in`).send(checkInBody).expect(401);
  }, 30_000);
});
