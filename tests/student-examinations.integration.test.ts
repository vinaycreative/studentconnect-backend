import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { createStudentPortalAccessService, type StudentPortalAccessEmailNotice } from '../src/modules/students/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const live = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const describeLive = live ? describe : describe.skip;
const localDateAt = (instant: Date | string, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

describeLive('SP-BE-13 student examination discovery (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const studentEmails: StudentPortalAccessEmailNotice[] = [];
  const authIds: string[] = [];
  const instituteIds: string[] = [];
  const planIds: string[] = [];
  const subscriptionIds: string[] = [];
  const courseIds: string[] = [];
  const subjectIds: string[] = [];
  const batchIds: string[] = [];
  const enrollmentIds: string[] = [];
  const batchAssignmentIds: string[] = [];
  const examIds: string[] = [];
  const questionIds: string[] = [];
  const auth = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const studentPortalAccessService = createStudentPortalAccessService({ sendEmail: (notice) => { studentEmails.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, studentPortalAccessService, rateLimitEnabled: false }) });

  const register = async (suffix: string) => {
    const email = `student-exams.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Exam', last_name: 'Owner', email,
      phone: `+919${randomInt(10_000_000, 99_999_999)}`, institute_name: `Student Exams ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email); authIds.push(refs.authId); instituteIds.push(refs.instituteId);
    const notice = [...notices].reverse().find((row) => row.authId === refs.authId);
    if (!notice) throw new Error('Activation notice missing');
    const activated = await request(app).post('/v1/institutes/activate').send({ token: notice.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activated.body.data.access_token as string;
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set({ Authorization: `Bearer ${token}` }).send({}).expect(200);
    await retireTrialForFixture(refs.authId);
    const db = adminDb();
    const { data: plan, error: planError } = await db.from('platform_plans').insert({ code: `student-exam-${suffix}`, name: `Student Exam ${suffix}`, status: 'active' }).select('id').single();
    if (planError || !plan) throw planError ?? new Error('Plan fixture failed'); planIds.push(plan.id);
    const { data: actor, error: actorError } = await db.from('platform_auth').select('id').limit(1).single();
    if (actorError || !actor) throw actorError ?? new Error('Platform actor missing');
    const { data: version, error: versionError } = await db.from('platform_plan_versions').insert({ plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft', effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id }).select('id').single();
    if (versionError || !version) throw versionError ?? new Error('Plan version failed');
    const { data: features, error: featureError } = await db.from('platform_features').select('id,key,feature_type');
    if (featureError) throw featureError;
    const { error: entitlementError } = await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({
      plan_version_id: version.id, feature_id: feature.id,
      is_enabled: ['academic.enabled', 'student_portal.enabled', 'fees.enabled'].includes(feature.key) || feature.feature_type !== 'boolean',
      limit_value: feature.feature_type === 'limit' ? 100 : null,
    })));
    if (entitlementError) throw entitlementError;
    const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (publishError) throw publishError;
    const { data: subscription, error: subscriptionError } = await db.rpc('service_activate_owner_subscription', {
      p_owner_auth_id: refs.authId, p_plan_version_id: version.id, p_payment_confirmed: true, p_payment_reference: `STUDENT-EXAM-${suffix}`,
    });
    if (subscriptionError || !subscription) throw subscriptionError ?? new Error('Subscription fixture failed');
    subscriptionIds.push((subscription as { id: string }).id);
    return { ...refs, token };
  };

  afterAll(async () => {
    const db = adminDb();
    if (examIds.length) {
      await db.from('academic_exam_attempt_answers').delete().in('attempt_id', (await db.from('academic_exam_attempts').select('id').in('exam_id', examIds)).data?.map((row) => row.id) ?? []);
      await db.from('academic_exam_attempts').delete().in('exam_id', examIds);
      const { data: papers } = await db.from('academic_exam_subjects').select('id').in('exam_id', examIds);
      const paperIds = (papers ?? []).map((row) => row.id);
      if (paperIds.length) await db.from('academic_student_exam_results').delete().in('exam_subject_id', paperIds);
      await db.from('academic_exam_question_snapshots').delete().in('exam_id', examIds);
      await db.from('academic_exam_question_links').delete().in('exam_id', examIds);
      await db.from('academic_exam_batches').delete().in('exam_id', examIds);
      await db.from('academic_exam_subjects').delete().in('exam_id', examIds);
      await db.from('academic_exams').delete().in('id', examIds);
    }
    if (questionIds.length) await db.from('academic_questions').delete().in('id', questionIds);
    if (batchAssignmentIds.length) await db.from('student_batch_assignments').delete().in('id', batchAssignmentIds);
    if (enrollmentIds.length) await db.from('student_enrollments').delete().in('id', enrollmentIds);
    if (batchIds.length) await db.from('academic_batches').delete().in('id', batchIds);
    if (courseIds.length) await db.from('academic_course_subjects').delete().in('course_id', courseIds);
    if (subjectIds.length) await db.from('academic_subjects').delete().in('id', subjectIds);
    if (courseIds.length) await db.from('academic_courses').delete().in('id', courseIds);
    if (subscriptionIds.length) await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', subscriptionIds);
    if (instituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', instituteIds);
    if (authIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', authIds);
    if (planIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', planIds);
  }, 30_000);

  it('returns only the student roster, keeps practice discovery separate, and hides private questions', async () => {
    const suffix = randomUUID().slice(0, 8); const owner = await register(suffix); const db = adminDb();
    const base = `/v1/institutes/${owner.instituteId}`; const ownerHeaders = { Authorization: `Bearer ${owner.token}` };
    const courseResponse = await request(app).post(`${base}/courses`).set(ownerHeaders).send({ name: `Exam Course ${suffix}`, base_fee: 1000, branch_availability_type: 'all' }).expect(201);
    const courseId = courseResponse.body.data.course.id as string; courseIds.push(courseId);
    const subjectResponse = await request(app).post(`${base}/subjects`).set(ownerHeaders).send({ name: `Exam Subject ${suffix}` }).expect(201);
    const subjectId = subjectResponse.body.data.subject.id as string; subjectIds.push(subjectId);
    await request(app).post(`${base}/courses/${courseId}/subjects`).set(ownerHeaders).send({ subject_id: subjectId }).expect(201);
    const batchResponse = await request(app).post(`${base}/batches`).set(ownerHeaders).send({ branch_id: owner.mainBranchId, course_id: courseId, name: `Exam Batch ${suffix}` }).expect(201);
    const batchId = batchResponse.body.data.batch.id as string; batchIds.push(batchId);
    const admission = await request(app).post(`${base}/admissions`).set(ownerHeaders).send({ course_id: courseId, branch_id: owner.mainBranchId,
      idempotency_key: `student-exam-${suffix}`, student: { first_name: 'Portal', last_name: 'Student', email: `portal-exam-${suffix}@example.test` } }).expect(201);
    const studentId = admission.body.data.student.id as string; const enrollmentId = admission.body.data.enrollment.id as string; enrollmentIds.push(enrollmentId);
    const localToday = localDateAt(new Date(), 'Asia/Kolkata');
    const { data: batchAssignment, error: assignmentError } = await db.from('student_batch_assignments').insert({ institute_id: owner.instituteId,
      enrollment_id: enrollmentId, batch_id: batchId, start_date: localToday, assigned_by: owner.ownerMemberId }).select('id').single();
    if (assignmentError || !batchAssignment) throw assignmentError ?? new Error('Batch assignment failed'); batchAssignmentIds.push(batchAssignment.id);
    const access = await request(app).post(`${base}/students/${studentId}/access/activate`).set(ownerHeaders).send({}).expect(201);
    const link = studentEmails.at(-1)!.text.match(/https?:\/\/[^\s]+/)![0];
    const activationToken = new URL(link).searchParams.get('token')!;
    await request(app).post('/v1/auth/student/activate').send({ token: activationToken, password: 'StudentPassword123!' }).expect(200);
    const studentLogin = await request(app).post('/v1/auth/student/login').send({ identifier: access.body.data.login_code, password: 'StudentPassword123!' }).expect(200);
    const studentToken = studentLogin.body.data.access_token as string; const studentHeaders = { Authorization: `Bearer ${studentToken}` };
    const studentBase = `/v1/student/institutes/${owner.instituteId}`;
    const date = new Date(Date.now() + 86_400_000); const futureDate = localDateAt(date, 'Asia/Kolkata');
    const offlineStart = new Date(`${futureDate}T09:00:00+05:30`).toISOString(); const offlineEnd = new Date(`${futureDate}T11:00:00+05:30`).toISOString();
    const offline = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({ name: `Offline ${suffix}`, exam_type: 'unit_test', start_date: futureDate, end_date: futureDate }).expect(201);
    const offlineId = offline.body.data.exam.id as string; examIds.push(offlineId);
    await request(app).put(`${base}/academic-exams/${offlineId}/batches`).set(ownerHeaders).send({ batches: [batchId] }).expect(200);
    await request(app).put(`${base}/academic-exams/${offlineId}/papers`).set(ownerHeaders).send({ papers: [{ subject_id: subjectId, title: 'Written paper', max_marks: 60, starts_at: offlineStart, ends_at: offlineEnd, instructions: 'Bring a pen' }] }).expect(200);
    await request(app).post(`${base}/academic-exams/${offlineId}/schedule`).set(ownerHeaders).send({}).expect(200);
    const draft = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({ name: `Draft ${suffix}`, exam_type: 'final', start_date: futureDate, end_date: futureDate }).expect(201);
    examIds.push(draft.body.data.exam.id as string);

    const questionOptionA = randomUUID(); const questionOptionB = randomUUID();
    const question = await request(app).post(`${base}/academic-questions`).set(ownerHeaders).send({ subject_id: subjectId, question_type: 'single_choice',
      content: { text: 'What is 2 + 2?' }, options: [{ id: questionOptionA, content: { text: '4' } }, { id: questionOptionB, content: { text: '5' } }], correct_option_ids: [questionOptionA], default_marks: 2 }).expect(201);
    questionIds.push(question.body.data.question.id as string);
    const onlineStartDate = localDateAt(new Date(), 'Asia/Kolkata');
    const onlineStart = new Date(Date.now() + 300_000).toISOString(); const onlineEnd = new Date(Date.now() + 86_400_000).toISOString();
    const onlineEndDate = localDateAt(onlineEnd, 'Asia/Kolkata');
    const online = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({ name: `Competitive ${suffix}`, exam_type: 'mock_test', start_date: onlineStartDate, end_date: onlineEndDate }).expect(201);
    const onlineId = online.body.data.exam.id as string; examIds.push(onlineId);
    await request(app).put(`${base}/academic-exams/${onlineId}/batches`).set(ownerHeaders).send({ batches: [batchId] }).expect(200);
    const onlinePaper = await request(app).put(`${base}/academic-exams/${onlineId}/papers`).set(ownerHeaders).send({ papers: [{ subject_id: subjectId, title: 'Online paper', max_marks: 2,
      starts_at: onlineStart, ends_at: onlineEnd }] }).expect(200);
    const paperId = onlinePaper.body.data.exam.papers[0].id as string;
    await request(app).put(`${base}/academic-exams/${onlineId}/configuration`).set(ownerHeaders).send({ purpose: 'competitive', availability_starts_at: onlineStart,
      availability_ends_at: onlineEnd, duration_minutes: 30, max_attempts: 1, shuffle_questions: true, shuffle_options: true, answer_visibility: 'never' }).expect(200);
    await request(app).put(`${base}/academic-exams/${onlineId}/papers/${paperId}/questions`).set(ownerHeaders).send({ questions: [{ question_id: question.body.data.question.id, question_order: 0, marks: 2, negative_marks: 0.5 }] }).expect(200);
    await request(app).post(`${base}/academic-exams/${onlineId}/publish-online`).set(ownerHeaders).send({}).expect(200);

    const list = await request(app).get(`${studentBase}/exams?course_id=${courseId}&status=upcoming&limit=10&offset=0`).set(studentHeaders).expect(200);
    expect(list.body.data.exams.map((row: { id: string }) => row.id).sort()).toEqual([offlineId, onlineId].sort());
    expect(list.body.pagination).toMatchObject({ total: 2, limit: 10, offset: 0 });
    expect(list.body.data.exams.find((row: { id: string }) => row.id === offlineId)).toMatchObject({ examination_type: 'offline', availability_status: 'upcoming', participation_status: 'eligible', maximum_marks: 60 });
    expect(list.body.data.exams.find((row: { id: string }) => row.id === onlineId)).toMatchObject({ examination_type: 'online_competitive', availability_status: 'upcoming', attempt_availability: { available: false, maximum_attempts_per_enrollment: 1 }, total_questions: 1, maximum_marks: 2, marking: { negative_marks: 0.5 } });
    const details = await request(app).get(`${studentBase}/exams/${onlineId}`).set(studentHeaders).expect(200);
    expect(details.body.data.exam.papers[0]).toMatchObject({ title: 'Online paper' });
    expect(details.body.data.exam.papers[0].duration_minutes).toBeGreaterThan(0);
    expect(JSON.stringify(details.body)).not.toContain('correct_option_ids');
    expect(JSON.stringify(details.body)).not.toContain('What is 2 + 2?');
    const directSnapshots = await userDb(studentToken).from('academic_exam_question_snapshots').select('id').eq('exam_id', onlineId);
    expect(directSnapshots.data ?? []).toEqual([]);
    expect((await request(app).get(`${studentBase}/exams/${draft.body.data.exam.id}`).set(studentHeaders)).status).toBe(404);
    await request(app).get(`/v1/student/institutes/${randomUUID()}/exams/${offlineId}`).set(studentHeaders).expect(404);
    const practice = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({ name: `Practice ${suffix}`, exam_type: 'mock_test', start_date: onlineStartDate, end_date: onlineEndDate }).expect(201);
    const practiceId = practice.body.data.exam.id as string; examIds.push(practiceId);
    await request(app).put(`${base}/academic-exams/${practiceId}/batches`).set(ownerHeaders).send({ batches: [batchId] }).expect(200);
    const practicePaper = await request(app).put(`${base}/academic-exams/${practiceId}/papers`).set(ownerHeaders).send({ papers: [{ subject_id: subjectId, title: 'Practice paper', max_marks: 2, starts_at: onlineStart, ends_at: onlineEnd }] }).expect(200);
    const practicePaperId = practicePaper.body.data.exam.papers[0].id as string;
    await request(app).put(`${base}/academic-exams/${practiceId}/configuration`).set(ownerHeaders).send({ purpose: 'practice', availability_starts_at: new Date(Date.now() - 300_000).toISOString(),
      availability_ends_at: onlineEnd, duration_minutes: 30, max_attempts: 3, shuffle_questions: false, shuffle_options: false, answer_visibility: 'never' }).expect(200);
    await request(app).put(`${base}/academic-exams/${practiceId}/papers/${practicePaperId}/questions`).set(ownerHeaders).send({ questions: [{ question_id: question.body.data.question.id, question_order: 0, marks: 2 }] }).expect(200);
    await request(app).post(`${base}/academic-exams/${practiceId}/publish-online`).set(ownerHeaders).send({}).expect(200);
    const practiceTests = await request(app).get(`${studentBase}/practice-tests`).set(studentHeaders).expect(200);
    expect(practiceTests.body.data.practice_tests.map((row: { id: string }) => row.id)).toContain(practiceId);
    const generalAfterPractice = await request(app).get(`${studentBase}/exams`).set(studentHeaders).expect(200);
    expect(generalAfterPractice.body.data.exams.map((row: { id: string }) => row.id)).not.toContain(practiceId);
    const otherAdmission = await request(app).post(`${base}/admissions`).set(ownerHeaders).send({ course_id: courseId, branch_id: owner.mainBranchId,
      idempotency_key: `student-exam-other-${suffix}`, student: { first_name: 'Other', last_name: 'Student', email: `other-exam-${suffix}@example.test` } }).expect(201);
    enrollmentIds.push(otherAdmission.body.data.enrollment.id as string);
    const otherStudentId = otherAdmission.body.data.student.id as string;
    const otherAccess = await request(app).post(`${base}/students/${otherStudentId}/access/activate`).set(ownerHeaders).send({}).expect(201);
    const otherLink = studentEmails.at(-1)!.text.match(/https?:\/\/[^\s]+/)![0];
    const otherActivationToken = new URL(otherLink).searchParams.get('token')!;
    await request(app).post('/v1/auth/student/activate').send({ token: otherActivationToken, password: 'StudentPassword123!' }).expect(200);
    const otherLogin = await request(app).post('/v1/auth/student/login').send({ identifier: otherAccess.body.data.login_code, password: 'StudentPassword123!' }).expect(200);
    await request(app).get(`${studentBase}/exams/${offlineId}`).set({ Authorization: `Bearer ${otherLogin.body.data.access_token}` }).expect(404);
  }, 60_000);
});
