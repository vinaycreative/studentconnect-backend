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

describeLive('SP-BE-13/14 student examination discovery and competitive attempts (local Supabase integration)', () => {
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
  const rankingIds: string[] = [];
  const rankingEntryIds: string[] = [];
  const rewardIds: string[] = [];
  const rewardAwardIds: string[] = [];
  const achievementIds: string[] = [];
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
    if (achievementIds.length) await db.from('student_achievement_consents').delete().in('achievement_id', achievementIds);
    if (achievementIds.length) await db.from('student_achievements').delete().in('id', achievementIds);
    if (rewardAwardIds.length) await db.from('academic_exam_reward_awards').delete().in('id', rewardAwardIds);
    if (rankingEntryIds.length) await db.from('academic_exam_ranking_entries').delete().in('id', rankingEntryIds);
    if (rankingIds.length) await db.from('academic_exam_rankings').delete().in('id', rankingIds);
    if (rewardIds.length) await db.from('academic_exam_rewards').delete().in('id', rewardIds);
    if (examIds.length) {
      const { data: papers } = await db.from('academic_exam_subjects').select('id').in('exam_id', examIds);
      const paperIds = (papers ?? []).map((row) => row.id);
      if (paperIds.length) await db.from('academic_student_exam_results').delete().in('exam_subject_id', paperIds);
      const { data: attemptRows } = await db.from('academic_exam_attempts').select('id').in('exam_id', examIds);
      const attemptIds = (attemptRows ?? []).map((row) => row.id);
      if (attemptIds.length) await db.from('academic_exam_attempt_answers').delete().in('attempt_id', attemptIds);
      await db.from('academic_exam_attempts').delete().in('exam_id', examIds);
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

  it('enforces roster eligibility, preserves private question boundaries, and runs resumable competitive attempts', async () => {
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
      content: { text: 'What is 2 + 2?' }, options: [{ id: questionOptionA, content: { text: '4', is_correct: true } }, { id: questionOptionB, content: { text: '5', is_correct: false } }], correct_option_ids: [questionOptionA], default_marks: 2 }).expect(201);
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
    await request(app).post(`${studentBase}/exams/${onlineId}/attempts`).set(studentHeaders).send({}).expect(409);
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

    const practiceAttemptPath = `${studentBase}/practice-tests/${practiceId}/attempts`;
    await request(app).post(practiceAttemptPath).set(studentHeaders).send({ student_id: randomUUID() }).expect(400);
    const practiceStart = await request(app).post(practiceAttemptPath).set(studentHeaders).send({}).expect(200);
    const practiceAttempt1 = practiceStart.body.data.attempt;
    const practiceQuestion = practiceStart.body.data.questions[0];
    expect(practiceAttempt1).toMatchObject({ attempt_number: 1, status: 'in_progress' });
    expect(practiceQuestion).toMatchObject({ id: expect.any(String), order: 0, marks: 2 });
    expect(JSON.stringify(practiceStart.body)).not.toContain('correct_option_ids');
    expect(JSON.stringify(practiceStart.body)).not.toContain('explanation');
    const practiceAttemptId1 = practiceAttempt1.id as string;
    const savedPracticeAnswer = await Promise.all([
      request(app).put(`${practiceAttemptPath}/${practiceAttemptId1}/answers/${practiceQuestion.id}`).set(studentHeaders)
        .send({ expected_version: 0, selected_option_ids: [questionOptionB], marked_for_review: true }),
      request(app).put(`${practiceAttemptPath}/${practiceAttemptId1}/answers/${practiceQuestion.id}`).set(studentHeaders)
        .send({ expected_version: 0, selected_option_ids: [questionOptionB], marked_for_review: true }),
    ]);
    expect(savedPracticeAnswer.map((response) => response.status).sort()).toEqual([200, 409]);
    await request(app).put(`/v1/student/institutes/${owner.instituteId}/practice-tests/${onlineId}/attempts/${practiceAttemptId1}/answers/${practiceQuestion.id}`)
      .set(studentHeaders).send({ expected_version: 1, selected_option_ids: [questionOptionA] }).expect(404);
    const practiceResume = await request(app).get(`${practiceAttemptPath}/${practiceAttemptId1}`).set(studentHeaders).expect(200);
    expect(practiceResume.body.data.attempt.id).toBe(practiceAttemptId1);
    expect(practiceResume.body.data.questions[0].answer).toMatchObject({ selected_option_ids: [questionOptionB], version: 1, marked_for_review: true });
    expect(JSON.stringify(practiceResume.body)).not.toContain('correct_option_ids');
    await request(app).get(`/v1/student/institutes/${randomUUID()}/practice-tests/${practiceId}/attempts/${practiceAttemptId1}`)
      .set(studentHeaders).expect(404);
    const directPracticeStart = await userDb(studentToken).rpc('start_student_practice_attempt', {
      p_institute_id: owner.instituteId, p_exam_id: practiceId, p_student_id: studentId, p_enrollment_id: enrollmentId,
    });
    expect(directPracticeStart.error).not.toBeNull();
    const directPracticeAttemptUpdate = await userDb(studentToken).from('academic_exam_attempts')
      .update({ status: 'evaluated' }).eq('institute_id', owner.instituteId).eq('id', practiceAttempt1.id).select('id');
    expect(directPracticeAttemptUpdate.error !== null || (directPracticeAttemptUpdate.data ?? []).length === 0).toBe(true);
    await request(app).post(`/v1/student/institutes/${owner.instituteId}/practice-tests/${onlineId}/attempts/${practiceAttemptId1}/submit`)
      .set(studentHeaders).send({}).expect(404);

    const practiceSubmit1 = await request(app).post(`${practiceAttemptPath}/${practiceAttemptId1}/submit`).set(studentHeaders).send({}).expect(200);
    expect(practiceSubmit1.body.data.attempt).toMatchObject({ status: 'evaluated', attempt_number: 1 });
    expect(practiceSubmit1.body.data.attempt.result).toMatchObject({ obtained_marks: 0, maximum_marks: 2, percentage: 0 });
    expect(practiceSubmit1.body.data.questions[0]).toMatchObject({ correct_option_ids: [questionOptionA], answer: { evaluation_status: 'incorrect', awarded_marks: 0 } });
    expect(practiceSubmit1.body.data.questions[0].explanation).toBeDefined();
    const duplicatePracticeSubmit = await request(app).post(`${practiceAttemptPath}/${practiceAttemptId1}/submit`).set(studentHeaders).send({}).expect(200);
    expect(duplicatePracticeSubmit.body.data.attempt.result).toEqual(practiceSubmit1.body.data.attempt.result);
    await request(app).put(`${practiceAttemptPath}/${practiceAttemptId1}/answers/${practiceQuestion.id}`).set(studentHeaders)
      .send({ expected_version: 1, selected_option_ids: [questionOptionA] }).expect(409);

    const practiceStart2 = await request(app).post(practiceAttemptPath).set(studentHeaders).send({}).expect(200);
    const practiceAttemptId2 = practiceStart2.body.data.attempt.id as string;
    expect(practiceStart2.body.data.attempt.attempt_number).toBe(2);
    expect(practiceStart2.body.data.questions[0].answer).toBeNull();
    await request(app).put(`${practiceAttemptPath}/${practiceAttemptId2}/answers/${practiceStart2.body.data.questions[0].id}`)
      .set(studentHeaders).send({ expected_version: 0, selected_option_ids: [questionOptionA] }).expect(200);
    const practiceSubmit2 = await request(app).post(`${practiceAttemptPath}/${practiceAttemptId2}/submit`).set(studentHeaders).send({}).expect(200);
    expect(practiceSubmit2.body.data.attempt.result).toMatchObject({ obtained_marks: 2, maximum_marks: 2, percentage: 100 });

    const practiceReview1 = await request(app).get(`${practiceAttemptPath}/${practiceAttemptId1}/review`).set(studentHeaders).expect(200);
    expect(practiceReview1.body.data.result.percentage).toBe(0);
    const practiceHistory = await request(app).get(`${practiceAttemptPath}`).set(studentHeaders).expect(200);
    expect(practiceHistory.body.data.attempts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: practiceAttemptId1, attempt_number: 1, obtained_marks: 0 }),
      expect.objectContaining({ id: practiceAttemptId2, attempt_number: 2, obtained_marks: 2 }),
    ]));
    const practiceProgress = await request(app).get(`${studentBase}/practice-progress`).set(studentHeaders).expect(200);
    expect(practiceProgress.body.data).toMatchObject({ attempt_count: expect.any(Number), completed_attempt_count: expect.any(Number) });
    expect(practiceProgress.body.data.recent_attempts.filter((attempt: { exam_id: string }) => attempt.exam_id === practiceId).length).toBeGreaterThanOrEqual(2);

    const practiceStart3 = await request(app).post(practiceAttemptPath).set(studentHeaders).send({}).expect(200);
    expect(practiceStart3.body.data.attempt.attempt_number).toBe(3);
    const pastDeadline = new Date(Date.now() - 60_000).toISOString();
    const pastStart = new Date(Date.now() - 120_000).toISOString();
    const { error: expirePracticeError } = await db.from('academic_exam_attempts')
      .update({ started_at: pastStart, deadline_at: pastDeadline }).eq('institute_id', owner.instituteId)
      .eq('id', practiceStart3.body.data.attempt.id);
    if (expirePracticeError) throw expirePracticeError;
    const expiredPracticeAttempt = await request(app).get(`${practiceAttemptPath}/${practiceStart3.body.data.attempt.id}`).set(studentHeaders).expect(200);
    expect(expiredPracticeAttempt.body.data.attempt.status).toBe('expired');
    await request(app).post(practiceAttemptPath).set(studentHeaders).send({}).expect(409);
    const { data: practiceOfficialRows, error: practiceRowsError } = await db.from('academic_student_exam_results')
      .select('source_attempt_id,attendance_status,marks_obtained').eq('institute_id', owner.instituteId).eq('exam_subject_id', practicePaperId);
    if (practiceRowsError) throw practiceRowsError;
    expect((practiceOfficialRows ?? []).every((row) => row.source_attempt_id === null && row.marks_obtained === null)).toBe(true);
    const { data: practiceRankings, error: practiceRankingsError } = await db.from('academic_exam_rankings').select('id')
      .eq('institute_id', owner.instituteId).eq('exam_id', practiceId);
    if (practiceRankingsError) throw practiceRankingsError;
    expect(practiceRankings ?? []).toEqual([]);

    const multipleOptionA = randomUUID(); const multipleOptionB = randomUUID(); const multipleOptionC = randomUUID();
    const multipleQuestion = await request(app).post(`${base}/academic-questions`).set(ownerHeaders).send({ subject_id: subjectId,
      question_type: 'multiple_choice', content: { text: 'Choose the prime numbers' },
      options: [{ id: multipleOptionA, content: { text: '2' } }, { id: multipleOptionB, content: { text: '3' } }, { id: multipleOptionC, content: { text: '4' } }],
      correct_option_ids: [multipleOptionA, multipleOptionB], default_marks: 3, default_negative_marks: 1 }).expect(201);
    const multipleQuestionId = multipleQuestion.body.data.question.id as string; questionIds.push(multipleQuestionId);
    const attemptStart = new Date(Date.now() - 300_000).toISOString(); const attemptEnd = new Date(Date.now() + 3_600_000).toISOString();
    const attemptExam = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({ name: `Attempt ${suffix}`, exam_type: 'mock_test',
      start_date: localDateAt(attemptStart, 'Asia/Kolkata'), end_date: localDateAt(attemptEnd, 'Asia/Kolkata') }).expect(201);
    const attemptExamId = attemptExam.body.data.exam.id as string; examIds.push(attemptExamId);
    await request(app).put(`${base}/academic-exams/${attemptExamId}/batches`).set(ownerHeaders).send({ batches: [batchId] }).expect(200);
    const attemptPaper = await request(app).put(`${base}/academic-exams/${attemptExamId}/papers`).set(ownerHeaders).send({ papers: [{ subject_id: subjectId,
      title: 'Competitive attempt paper', max_marks: 5, starts_at: attemptStart, ends_at: attemptEnd }] }).expect(200);
    const attemptPaperId = attemptPaper.body.data.exam.papers[0].id as string;
    await request(app).put(`${base}/academic-exams/${attemptExamId}/configuration`).set(ownerHeaders).send({ purpose: 'competitive',
      availability_starts_at: attemptStart, availability_ends_at: attemptEnd, duration_minutes: 30, max_attempts: 1,
      shuffle_questions: true, shuffle_options: true, result_visibility: 'immediate_score', answer_visibility: 'after_submission' }).expect(200);
    await request(app).put(`${base}/academic-exams/${attemptExamId}/papers/${attemptPaperId}/questions`).set(ownerHeaders).send({ questions: [
      { question_id: question.body.data.question.id, question_order: 0, marks: 2, negative_marks: 0.5 },
      { question_id: multipleQuestionId, question_order: 1, marks: 3, negative_marks: 1 },
    ] }).expect(200);
    await request(app).post(`${base}/academic-exams/${attemptExamId}/publish-online`).set(ownerHeaders).send({}).expect(200);

    const starts = await Promise.all([
      request(app).post(`${studentBase}/exams/${attemptExamId}/attempts`).set(studentHeaders).send({}),
      request(app).post(`${studentBase}/exams/${attemptExamId}/attempts`).set(studentHeaders).send({}),
    ]);
    expect(starts.map((response) => response.status)).toEqual([200, 200]);
    const attemptId = starts[0]!.body.data.attempt.id as string;
    expect(starts[1]!.body.data.attempt.id).toBe(attemptId);
    expect(starts[1]!.body.data.attempt.deadline_at).toBe(starts[0]!.body.data.attempt.deadline_at);
    const directFinalizeRpc = await userDb(studentToken).rpc('submit_student_competitive_attempt', {
      p_institute_id: owner.instituteId, p_student_id: studentId, p_attempt_id: attemptId,
    });
    expect(directFinalizeRpc.error).not.toBeNull();
    await request(app).get(`/v1/student/institutes/${randomUUID()}/exams/${attemptExamId}/attempts/${attemptId}`).set(studentHeaders).expect(404);
    expect(starts[0]!.body.data.questions).toHaveLength(2);
    await request(app).get(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/review`).set(studentHeaders).expect(409);
    expect(JSON.stringify(starts[0]!.body.data)).not.toContain('correct_option_ids');
    expect(JSON.stringify(starts[0]!.body.data)).not.toContain('is_correct');
    await request(app).post(`${base}/academic-exams/${attemptExamId}/cancel`).set(ownerHeaders).send({ reason: 'Fixture cancellation after attempt start' }).expect(200);
    const resumed = await request(app).get(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}`).set(studentHeaders).expect(200);
    expect(resumed.body.data.attempt.status).toBe('in_progress');
    expect(JSON.stringify(resumed.body.data.questions)).not.toContain('correct_option_ids');
    expect(resumed.body.data.questions.map((row: { id: string }) => row.id)).toEqual(starts[0]!.body.data.questions.map((row: { id: string }) => row.id));
    expect(resumed.body.data.questions.map((row: { options: Array<{ id: string }> }) => row.options.map((option) => option.id)))
      .toEqual(starts[0]!.body.data.questions.map((row: { options: Array<{ id: string }> }) => row.options.map((option) => option.id)));
    const directAttemptWrite = await userDb(studentToken).from('academic_exam_attempts').update({ deadline_at: new Date().toISOString() }).eq('id', attemptId);
    expect(directAttemptWrite.error).not.toBeNull();
    const firstQuestion = starts[0]!.body.data.questions.find((row: { type: string }) => row.type === 'single_choice');
    const secondQuestion = starts[0]!.body.data.questions.find((row: { type: string }) => row.type === 'multiple_choice');
    const wrongOption = firstQuestion.options.find((option: { id: string }) => option.id !== questionOptionA)!.id;
    await request(app).put(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/answers/${randomUUID()}`).set(studentHeaders)
      .send({ expected_version: 0, selected_option_ids: [] }).expect(404);
    await request(app).put(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/answers/${firstQuestion.id}`).set(studentHeaders)
      .send({ expected_version: 0, selected_option_ids: [randomUUID()] }).expect(400);
    await request(app).put(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/answers/${firstQuestion.id}`).set(studentHeaders)
      .send({ expected_version: 0, selected_option_ids: [wrongOption] }).expect(200);
    const directAnswerWrite = await userDb(studentToken).from('academic_exam_attempt_answers').update({ selected_option_ids: [questionOptionA] }).eq('attempt_id', attemptId);
    expect(directAnswerWrite.error).not.toBeNull();
    await request(app).put(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/answers/${firstQuestion.id}`).set(studentHeaders)
      .send({ expected_version: 0, selected_option_ids: [questionOptionA] }).expect(409);
    const correctMultiple = [multipleOptionA, multipleOptionB];
    const simultaneousSaves = await Promise.all([
      request(app).put(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/answers/${secondQuestion.id}`).set(studentHeaders).send({ expected_version: 0, selected_option_ids: correctMultiple }),
      request(app).put(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/answers/${secondQuestion.id}`).set(studentHeaders).send({ expected_version: 0, selected_option_ids: correctMultiple }),
    ]);
    expect(simultaneousSaves.map((response) => response.status).sort()).toEqual([200, 409]);
    const resumedAnswers = await request(app).get(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}`).set(studentHeaders).expect(200);
    expect(resumedAnswers.body.data.questions.find((row: { id: string }) => row.id === firstQuestion.id).answer.selected_option_ids).toEqual([wrongOption]);
    const submitted = await request(app).post(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/submit`).set(studentHeaders).send({}).expect(200);
    expect(submitted.body.data.attempt).toMatchObject({ status: 'evaluated', result: { obtained_marks: 2.5, maximum_marks: 5, percentage: 50 } });
    expect(submitted.body.data.questions[0]).toHaveProperty('correct_option_ids');
    const repeatedSubmit = await request(app).post(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/submit`).set(studentHeaders).send({}).expect(200);
    expect(repeatedSubmit.body.data.attempt.result).toMatchObject({ obtained_marks: 2.5, maximum_marks: 5, percentage: 50 });
    expect(repeatedSubmit.body.data.questions[0]).toHaveProperty('correct_option_ids');
    const reviewed = await request(app).get(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/review`).set(studentHeaders).expect(200);
    expect(reviewed.body.data.questions[0]).toHaveProperty('correct_option_ids');
    expect(reviewed.body.data.attempt.result).toMatchObject({ obtained_marks: 2.5, maximum_marks: 5, percentage: 50 });
    const officialScores = await request(app).get(`${studentBase}/exam-results?course_id=${courseId}`).set(studentHeaders).expect(200);
    expect(officialScores.body.data.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ exam_id: attemptExamId, attempt_id: attemptId, examination_type: 'online_competitive', obtained_marks: 2.5, percentage: 50 }),
    ]));
    const scoreDetails = await request(app).get(`${studentBase}/exam-results/${attemptExamId}`).set(studentHeaders).expect(200);
    expect(scoreDetails.body.data.results[0]).toMatchObject({ attempt_id: attemptId, obtained_marks: 2.5, maximum_marks: 5, percentage: 50 });
    const directStudentResults = await userDb(studentToken).from('academic_student_exam_results').select('id').eq('institute_id', owner.instituteId);
    expect(directStudentResults.data ?? []).toEqual([]);
    const { data: offlinePapers, error: offlinePaperError } = await db.from('academic_exam_subjects').select('id').eq('institute_id', owner.instituteId).eq('exam_id', offlineId);
    if (offlinePaperError || !offlinePapers?.length) throw offlinePaperError ?? new Error('Offline paper missing');
    const { error: marksError } = await db.from('academic_student_exam_results').update({ attendance_status: 'present', marks_obtained: 45 }).eq('institute_id', owner.instituteId).eq('enrollment_id', enrollmentId).eq('exam_subject_id', offlinePapers[0]!.id);
    if (marksError) throw marksError;
    const publishedAt = new Date().toISOString();
    const { error: publishedExamError } = await db.from('academic_exams').update({ status: 'completed', scheduled_at: publishedAt, scheduled_by: owner.ownerMemberId,
      started_at: publishedAt, started_by: owner.ownerMemberId, completed_at: publishedAt, completed_by: owner.ownerMemberId,
      results_published_at: publishedAt, results_published_by: owner.ownerMemberId }).eq('institute_id', owner.instituteId).eq('id', offlineId);
    if (publishedExamError) throw publishedExamError;
    const publishedOfflineResults = await request(app).get(`${studentBase}/exam-results?course_id=${courseId}&exam_type=unit_test`).set(studentHeaders).expect(200);
    expect(publishedOfflineResults.body.data.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ exam_id: offlineId, examination_type: 'offline', obtained_marks: 45, maximum_marks: 60, percentage: 75, result_status: 'passed', publication_status: 'published' }),
    ]));
    const publishedOfflineDetail = await request(app).get(`${studentBase}/exam-results/${offlineId}`).set(studentHeaders).expect(200);
    expect(publishedOfflineDetail.body.data.results[0]).toMatchObject({ enrollment_id: enrollmentId, obtained_marks: 45, maximum_marks: 60, percentage: 75, result_status: 'passed' });
    const { error: rankingVisibilityError } = await db.from('academic_exams').update({ rankings_enabled: true, ranking_scopes: ['institute'], ranking_visibility: 'full_leaderboard' }).eq('institute_id', owner.instituteId).eq('id', offlineId);
    if (rankingVisibilityError) throw rankingVisibilityError;
    const { data: ranking, error: rankingError } = await db.from('academic_exam_rankings').insert({ institute_id: owner.instituteId, exam_id: offlineId,
      scope_type: 'institute', batch_id: null, branch_id: null, version: 1, status: 'finalized', participant_count: 1, finalized_by: owner.ownerMemberId }).select('id').single();
    if (rankingError || !ranking) throw rankingError ?? new Error('Ranking fixture failed'); rankingIds.push(ranking.id);
    const { data: rankingEntry, error: rankingEntryError } = await db.from('academic_exam_ranking_entries').insert({ institute_id: owner.instituteId, ranking_id: ranking.id,
      student_id: studentId, enrollment_id: enrollmentId, batch_assignment_id: batchAssignment.id, batch_id: batchId, branch_id: owner.mainBranchId,
      rank: 1, obtained_marks: 45, maximum_marks: 60, percentage: 75 }).select('id').single();
    if (rankingEntryError || !rankingEntry) throw rankingEntryError ?? new Error('Ranking entry fixture failed'); rankingEntryIds.push(rankingEntry.id);
    const { error: adultProfileError } = await db.from('students').update({ date_of_birth: '1990-01-01' }).eq('institute_id', owner.instituteId).eq('id', studentId);
    if (adultProfileError) throw adultProfileError;
    const { data: reward, error: rewardError } = await db.from('academic_exam_rewards').insert({ institute_id: owner.instituteId, exam_id: offlineId,
      scope_type: 'institute', rank_from: 1, rank_through: 1, name: `Top Rank ${suffix}`, description: 'Top ranked learner', status: 'published',
      created_by: owner.ownerMemberId, published_at: publishedAt }).select('id').single();
    if (rewardError || !reward) throw rewardError ?? new Error('Reward fixture failed'); rewardIds.push(reward.id);
    const { data: award, error: awardError } = await db.from('academic_exam_reward_awards').insert({ institute_id: owner.instituteId, reward_id: reward.id,
      ranking_id: ranking.id, ranking_entry_id: rankingEntry.id, status: 'pending' }).select('id').single();
    if (awardError || !award) throw awardError ?? new Error('Reward award fixture failed'); rewardAwardIds.push(award.id);
    const { data: achievement, error: achievementError } = await db.from('student_achievements').insert({ institute_id: owner.instituteId, student_id: studentId,
      ranking_entry_id: rankingEntry.id, category: 'exam_rank', status: 'verified' }).select('id').single();
    if (achievementError || !achievement) throw achievementError ?? new Error('Achievement fixture failed'); achievementIds.push(achievement.id);
    const studentRanking = await request(app).get(`${studentBase}/exams/${offlineId}/rankings?scope_type=institute`).set(studentHeaders).expect(200);
    expect(studentRanking.body.data.own_rankings[0]).toMatchObject({ rank: 1, obtained_marks: 45, maximum_marks: 60,
      ranking: { scope_type: 'institute', participant_count: 1 }, rewards: [expect.objectContaining({ status: 'pending' })] });
    expect(studentRanking.body.data.leaderboard[0]).toMatchObject({ rank: 1, obtained_marks: 45, maximum_marks: 60, student_name: 'Portal Student' });
    expect(JSON.stringify(studentRanking.body.data.leaderboard)).not.toMatch(/student_id|student_code|photo_url|email|phone/i);
    await request(app).get(`${studentBase}/exams/${offlineId}/rankings?scope_type=batch&scope_id=${batchId}`).set(studentHeaders).expect(404);
    await request(app).get(`${studentBase}/exams/${practiceId}/rankings`).set(studentHeaders).expect(404);
    const studentRewards = await request(app).get(`${studentBase}/rewards`).set(studentHeaders).expect(200);
    expect(studentRewards.body.data.rewards[0]).toMatchObject({ title: `Top Rank ${suffix}`, achieved_rank: 1, status: 'pending', examination: { id: offlineId } });
    const studentAchievements = await request(app).get('/v1/student/achievements').set(studentHeaders).expect(200);
    expect(studentAchievements.body.data.achievements).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: achievement.id, type: 'exam_rank', title: 'Examination rank 1', publication_status: 'private', consent: expect.objectContaining({ status: 'not_granted' }) }),
    ]));
    const studentAchievementDetail = await request(app).get(`/v1/student/achievements/${achievement.id}`).set(studentHeaders).expect(200);
    expect(studentAchievementDetail.body.data.achievement).toMatchObject({ id: achievement.id, achieved_rank: 1, examination: { id: offlineId }, publication_status: 'private' });
    await request(app).post(`/v1/student/achievements/${achievement.id}/consent`).set(studentHeaders).send({ fields: ['name', 'exam', 'rank'] }).expect(201);
    expect((await userDb(studentToken).from('student_achievements').select('id').eq('id', achievement.id)).data).toHaveLength(1);
    expect((await userDb(studentToken).from('academic_exam_ranking_entries').select('id').eq('id', rankingEntry.id)).data ?? []).toEqual([]);
    const secondCourse = await request(app).post(`${base}/courses`).set(ownerHeaders).send({ name: `Second Performance Course ${suffix}`, base_fee: 1000, branch_availability_type: 'all' }).expect(201);
    const secondCourseId = secondCourse.body.data.course.id as string; courseIds.push(secondCourseId);
    const secondEnrollment = await request(app).post(`${base}/admissions`).set(ownerHeaders).send({ student_id: studentId, course_id: secondCourseId,
      branch_id: owner.mainBranchId, idempotency_key: `student-performance-second-${suffix}` }).expect(201);
    const secondEnrollmentId = secondEnrollment.body.data.enrollment.id as string; enrollmentIds.push(secondEnrollmentId);
    const performance = await request(app).get(`${studentBase}/academic-performance`).set(studentHeaders).expect(200);
    expect(performance.body.data.performance.courses).toEqual(expect.arrayContaining([
      expect.objectContaining({ enrollment_id: enrollmentId, course: expect.objectContaining({ id: courseId }), examinations: expect.objectContaining({ result_count: expect.any(Number) }) }),
      expect.objectContaining({ enrollment_id: secondEnrollmentId, course: expect.objectContaining({ id: secondCourseId }) }),
    ]));
    expect(performance.body.data.performance.overall).toMatchObject({ enrollment_count: 2 });
    expect(performance.body.data.performance.trends).toHaveProperty('attendance');
    expect(performance.body.data.performance.trends).toHaveProperty('assignment_completion');
    expect(performance.body.data.performance.trends).toHaveProperty('practice');
    const coursePerformance = await request(app).get(`${studentBase}/academic-performance/courses/${courseId}?from_date=${onlineStartDate}`).set(studentHeaders).expect(200);
    expect(coursePerformance.body.data.course_performance[0]).toMatchObject({ enrollment_id: enrollmentId, course: { id: courseId } });
    const filteredPerformance = await request(app).get(`${studentBase}/academic-performance?course_id=${secondCourseId}`).set(studentHeaders).expect(200);
    expect(filteredPerformance.body.data.performance.courses.map((row: { enrollment_id: string }) => row.enrollment_id)).toEqual([secondEnrollmentId]);
    const subjectPerformance = await request(app).get(`${studentBase}/academic-performance/subjects/${subjectId}`).set(studentHeaders).expect(200);
    expect(subjectPerformance.body.data.courses).toEqual(expect.arrayContaining([
      expect.objectContaining({ enrollment_id: enrollmentId, examination_results: expect.arrayContaining([expect.objectContaining({ exam_id: offlineId })]), trends: expect.objectContaining({ attendance: expect.any(Array), assignments: expect.any(Array), examinations: expect.any(Array) }) }),
    ]));
    await request(app).get(`${studentBase}/academic-performance/courses/${randomUUID()}`).set(studentHeaders).expect(404);
    await request(app).post(`${studentBase}/exams/${attemptExamId}/attempts`).set(studentHeaders).send({}).expect(409);
    const { data: officialRows, error: officialRowsError } = await db.from('academic_student_exam_results')
      .select('marks_obtained,source_attempt_id,attendance_status').eq('institute_id', owner.instituteId).eq('source_attempt_id', attemptId);
    if (officialRowsError) throw officialRowsError;
    expect(officialRows).toHaveLength(1);
    expect(officialRows[0]).toMatchObject({ marks_obtained: 2.5, source_attempt_id: attemptId, attendance_status: 'present' });

    const expiryEnd = new Date(Date.now() + 3_600_000).toISOString();
    const expiryExam = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({ name: `Expiry ${suffix}`, exam_type: 'mock_test',
      start_date: localDateAt(attemptStart, 'Asia/Kolkata'), end_date: localDateAt(expiryEnd, 'Asia/Kolkata') }).expect(201);
    const expiryExamId = expiryExam.body.data.exam.id as string; examIds.push(expiryExamId);
    await request(app).put(`${base}/academic-exams/${expiryExamId}/batches`).set(ownerHeaders).send({ batches: [batchId] }).expect(200);
    const expiryPaper = await request(app).put(`${base}/academic-exams/${expiryExamId}/papers`).set(ownerHeaders).send({ papers: [{ subject_id: subjectId,
      title: 'Expiry paper', max_marks: 5, starts_at: attemptStart, ends_at: expiryEnd }] }).expect(200);
    const expiryPaperId = expiryPaper.body.data.exam.papers[0].id as string;
    await request(app).put(`${base}/academic-exams/${expiryExamId}/configuration`).set(ownerHeaders).send({ purpose: 'competitive',
      availability_starts_at: attemptStart, availability_ends_at: expiryEnd, duration_minutes: 30, max_attempts: 1,
      shuffle_questions: false, shuffle_options: false, result_visibility: 'immediate_score', answer_visibility: 'after_closing' }).expect(200);
    await request(app).put(`${base}/academic-exams/${expiryExamId}/papers/${expiryPaperId}/questions`).set(ownerHeaders).send({ questions: [
      { question_id: question.body.data.question.id, question_order: 0, marks: 2, negative_marks: 0.5 },
      { question_id: multipleQuestionId, question_order: 1, marks: 3, negative_marks: 1 },
    ] }).expect(200);
    await request(app).post(`${base}/academic-exams/${expiryExamId}/publish-online`).set(ownerHeaders).send({}).expect(200);
    const expiryStart = await request(app).post(`${studentBase}/exams/${expiryExamId}/attempts`).set(studentHeaders).send({}).expect(200);
    const expiryAttemptId = expiryStart.body.data.attempt.id as string;
    const startedAt = Date.parse(expiryStart.body.data.attempt.started_at as string);
    const forcedDeadline = new Date(startedAt + 500).toISOString();
    const { error: deadlineError } = await db.from('academic_exam_attempts').update({ deadline_at: forcedDeadline }).eq('id', expiryAttemptId);
    if (deadlineError) throw deadlineError;
    await new Promise((resolve) => setTimeout(resolve, 600));
    const expiredAttempt = await request(app).get(`${studentBase}/exams/${expiryExamId}/attempts/${expiryAttemptId}`).set(studentHeaders).expect(200);
    expect(expiredAttempt.body.data.attempt.status).toBe('expired');
    expect(expiredAttempt.body.data.attempt.result).toMatchObject({ obtained_marks: 0, maximum_marks: 5, unanswered_questions: 2 });
    await request(app).get(`${studentBase}/exams/${expiryExamId}/attempts/${expiryAttemptId}/review`).set(studentHeaders).expect(403);
    const closedAt = new Date().toISOString();
    const { error: closeExpiryExamError } = await db.from('academic_exams').update({ status: 'completed', started_at: closedAt, started_by: owner.ownerMemberId,
      completed_at: closedAt, completed_by: owner.ownerMemberId }).eq('institute_id', owner.instituteId).eq('id', expiryExamId);
    if (closeExpiryExamError) throw closeExpiryExamError;
    const releasedReview = await request(app).get(`${studentBase}/exams/${expiryExamId}/attempts/${expiryAttemptId}/review`).set(studentHeaders).expect(200);
    expect(releasedReview.body.data.questions[0]).toHaveProperty('correct_option_ids');
    await request(app).post(`${studentBase}/exams/${expiryExamId}/attempts`).set(studentHeaders).send({}).expect(409);

    const otherAdmission = await request(app).post(`${base}/admissions`).set(ownerHeaders).send({ course_id: courseId, branch_id: owner.mainBranchId,
      idempotency_key: `student-exam-other-${suffix}`, student: { first_name: 'Other', last_name: 'Student', email: `other-exam-${suffix}@example.test` } }).expect(201);
    enrollmentIds.push(otherAdmission.body.data.enrollment.id as string);
    const otherStudentId = otherAdmission.body.data.student.id as string;
    const otherAccess = await request(app).post(`${base}/students/${otherStudentId}/access/activate`).set(ownerHeaders).send({}).expect(201);
    const otherLink = studentEmails.at(-1)!.text.match(/https?:\/\/[^\s]+/)![0];
    const otherActivationToken = new URL(otherLink).searchParams.get('token')!;
    await request(app).post('/v1/auth/student/activate').send({ token: otherActivationToken, password: 'StudentPassword123!' }).expect(200);
    const otherLogin = await request(app).post('/v1/auth/student/login').send({ identifier: otherAccess.body.data.login_code, password: 'StudentPassword123!' }).expect(200);
    await request(app).get(`${practiceAttemptPath}/${practiceAttemptId1}`).set({ Authorization: `Bearer ${otherLogin.body.data.access_token}` }).expect(404);
    await request(app).get(`${studentBase}/exams/${offlineId}`).set({ Authorization: `Bearer ${otherLogin.body.data.access_token}` }).expect(404);
    await request(app).get(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}`).set({ Authorization: `Bearer ${otherLogin.body.data.access_token}` }).expect(404);
    await request(app).get(`${studentBase}/exam-results/${attemptExamId}`).set({ Authorization: `Bearer ${otherLogin.body.data.access_token}` }).expect(404);
    await request(app).get(`${studentBase}/exams/${attemptExamId}/attempts/${attemptId}/review`).set({ Authorization: `Bearer ${otherLogin.body.data.access_token}` }).expect(404);
    const { error: restrictStudentError } = await db.from('students').update({ status: 'inactive' }).eq('institute_id', owner.instituteId).eq('id', studentId);
    if (restrictStudentError) throw restrictStudentError;
    await request(app).get(`${studentBase}/academic-performance`).set(studentHeaders).expect(403);
    await request(app).get(`/v1/student/achievements/${achievement.id}`).set(studentHeaders).expect(403);
    const withdrawnConsent = await request(app).delete(`/v1/student/achievements/${achievement.id}/consent`).set(studentHeaders).send({ reason: 'Student withdrew consent while restricted' }).expect(200);
    expect(withdrawnConsent.body.data.consent).toMatchObject({ consent_status: 'withdrawn', public_access_revoked: true });
  }, 60_000);
});
