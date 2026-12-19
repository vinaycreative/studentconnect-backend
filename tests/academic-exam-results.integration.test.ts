import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const live = Boolean(
  env.SUPABASE_URL &&
  env.SUPABASE_PUBLISHABLE_KEY &&
  (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
  env.SUPABASE_JWT_SECRET,
);
const describeLive = live ? describe : describe.skip;

describeLive('BE-12 academic exam results, publication & corrections (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const authIds: string[] = [];
  const instituteIds: string[] = [];
  const planIds: string[] = [];
  const subscriptionIds: string[] = [];
  const courseIds: string[] = [];
  const subjectIds: string[] = [];
  const batchIds: string[] = [];
  const enrollmentIds: string[] = [];
  const assignmentIds: string[] = [];
  const examIds: string[] = [];
  const professorIds: string[] = [];
  const branchIds: string[] = [];

  const auth = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });

  const register = async (suffix: string, options: { academicEnabled?: boolean; activateSubscription?: boolean } = {}) => {
    const { academicEnabled = true, activateSubscription = true } = options;
    const email = `examresults.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Result', last_name: 'Owner', email,
      phone: `+919${randomInt(10_000_000, 99_999_999)}`,
      institute_name: `Results ${suffix}`, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    authIds.push(refs.authId); instituteIds.push(refs.instituteId);
    const notice = [...notices].reverse().find((entry) => entry.authId === refs.authId);
    if (!notice) throw new Error('Activation notice missing');
    const activated = await request(app).post('/v1/institutes/activate').send({ token: notice.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activated.body.data.access_token as string;
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('Authorization', `Bearer ${token}`).send({}).expect(200);
    await retireTrialForFixture(refs.authId);

    const db = adminDb();
    if (activateSubscription) {
      const { data: plan, error: planError } = await db.from('platform_plans').insert({ code: `res-${suffix}`, name: `Results ${suffix}`, status: 'active' }).select('id').single();
      if (planError || !plan) throw planError ?? new Error('Plan fixture failed');
      planIds.push(plan.id);
      const { data: actor, error: actorError } = await db.from('platform_auth').select('id').limit(1).single();
      if (actorError || !actor) throw actorError ?? new Error('Platform actor missing');
      const { data: version, error: versionError } = await db.from('platform_plan_versions').insert({ plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft', effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id }).select('id').single();
      if (versionError || !version) throw versionError ?? new Error('Plan version fixture failed');
      const { data: features, error: featuresError } = await db.from('platform_features').select('id,key,feature_type');
      if (featuresError) throw featuresError;
      await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({
        plan_version_id: version.id,
        feature_id: feature.id,
        is_enabled: feature.key === 'academic.enabled' ? academicEnabled : feature.key === 'fees.enabled' || feature.feature_type !== 'boolean',
        limit_value: feature.feature_type === 'limit' ? 100 : null,
      }))).throwOnError();
      await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id).throwOnError();
      const { data: subscription, error: subErr } = await db.rpc('service_activate_owner_subscription', {
        p_owner_auth_id: refs.authId, p_plan_version_id: version.id, p_payment_confirmed: true, p_payment_reference: `RES-${suffix}`,
      });
      if (subErr || !subscription) throw subErr ?? new Error('Subscription fixture failed');
      subscriptionIds.push((subscription as { id: string }).id);
    }
    return { ...refs, token };
  };

  const createMemberWithRole = async (input: {
    instituteId: string;
    email: string;
    roleSystemKey: 'administrator' | 'professor' | 'receptionist' | 'accountant' | 'counselor';
    branchAccessType: 'all' | 'selected';
    branchIds?: string[];
  }) => {
    const db = adminDb();
    const password = 'MemberPassword123!';
    const phone = `+919${randomInt(10_000_000, 99_999_999)}`;
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const { data: authRow, error: authErr } = await db.from('institute_auth').insert({
      email: input.email.toLowerCase(), phone, password_hash: passwordHash,
      email_verified_at: new Date().toISOString(), status: 'active',
    }).select('id').single();
    if (authErr || !authRow) throw authErr ?? new Error('Member auth insert failed');
    authIds.push(authRow.id);
    const { data: memberRow, error: memberErr } = await db.from('institute_members').insert({
      institute_id: input.instituteId, auth_id: authRow.id, first_name: 'Staff', last_name: input.roleSystemKey,
      email: input.email.toLowerCase(), phone, branch_access_type: input.branchAccessType, status: 'active',
    }).select('id').single();
    if (memberErr || !memberRow) throw memberErr ?? new Error('Member insert failed');
    const { data: roleRow, error: roleErr } = await db.from('institute_roles').select('id')
      .eq('institute_id', input.instituteId).eq('system_key', input.roleSystemKey).single();
    if (roleErr || !roleRow) throw roleErr ?? new Error('Role lookup failed');
    await db.from('institute_member_roles').insert({
      institute_id: input.instituteId, member_id: memberRow.id, role_id: roleRow.id,
    }).throwOnError();
    if (input.branchAccessType === 'selected' && input.branchIds?.length) {
      await db.from('institute_member_branches').insert(
        input.branchIds.map((branchId) => ({ institute_id: input.instituteId, member_id: memberRow.id, branch_id: branchId })),
      ).throwOnError();
    }
    const login = await request(app).post('/v1/auth/institute/login').send({ identifier: input.email, password }).expect(200);
    return { memberId: memberRow.id, token: login.body.data.access_token as string };
  };

  afterAll(async () => {
    const db = adminDb();
    // Note: academic_exam_result_events is intentionally immutable (append-only trigger),
    // so test institutes are deactivated/disabled rather than hard-deleted.
    if (subscriptionIds.length) await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', subscriptionIds);
    if (instituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', instituteIds);
    if (authIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', authIds);
    if (planIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', planIds);
  }, 30_000);

  it('handles roster, individual/subject/bulk marks, calculations, review, publish, corrections, audit immutability, and concurrency', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const db = adminDb();
    const base = `/v1/institutes/${owner.instituteId}`;
    const headers = { Authorization: `Bearer ${owner.token}` };

    const { data: course, error: cErr } = await db.from('academic_courses').insert({
      institute_id: owner.instituteId, code: `CR-${suffix.toUpperCase()}`, name: `Course ${suffix}`,
      base_fee: 1000, branch_availability_type: 'all', status: 'active',
    }).select('id').single();
    if (cErr || !course) throw cErr ?? new Error('Course fixture failed');
    courseIds.push(course.id);

    const { data: subjects, error: sErr } = await db.from('academic_subjects').insert([
      { institute_id: owner.instituteId, code: `M-${suffix.toUpperCase()}`, name: 'Math', status: 'active' },
      { institute_id: owner.instituteId, code: `P-${suffix.toUpperCase()}`, name: 'Physics', status: 'active' },
    ]).select('id,code');
    if (sErr || !subjects) throw sErr ?? new Error('Subject fixtures failed');
    const sMath = subjects.find((s) => s.code.startsWith('M-'))!;
    const sPhys = subjects.find((s) => s.code.startsWith('P-'))!;
    subjectIds.push(sMath.id, sPhys.id);
    await db.from('academic_course_subjects').insert([
      { institute_id: owner.instituteId, course_id: course.id, subject_id: sMath.id },
      { institute_id: owner.instituteId, course_id: course.id, subject_id: sPhys.id },
    ]).throwOnError();

    const batchRes = await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: course.id, name: `Batch ${suffix}` }).expect(201);
    const batchId = batchRes.body.data.batch.id as string;
    batchIds.push(batchId);

    const admit = async (first: string, last: string, key: string, student: Record<string, unknown> = {}) => {
      const res = await request(app).post(`${base}/admissions`).set(headers).send({
        course_id: course.id, branch_id: owner.mainBranchId, idempotency_key: `${key}-${suffix}`,
        student: { first_name: first, last_name: last, ...student },
      }).expect(201);
      const eid = res.body.data.enrollment.id as string;
      const sid = res.body.data.student.id as string;
      enrollmentIds.push(eid);
      return { studentId: sid, enrollmentId: eid };
    };
    const st1 = await admit('Alice', 'Pass', 'st1'); // passes both (80 + 70 = 150/200 = 75%)
    const st2 = await admit('Bob', 'ZeroFail', 'st2', { date_of_birth: '2010-06-01', guardian_details: [{ name: 'Morgan ZeroFail', relationship: 'parent', phone: '+919000000001', is_primary: true }] }); // 0 in math (fail), 40 in physics
    const st3 = await admit('Cara', 'Absent', 'st3'); // absent in math (0/100 fail), 90 in physics
    const st4 = await admit('Dan', 'Excused', 'st4'); // excused in math, 60 in physics -> 60/100 = 60% passed

    const examDate = '2026-12-20';
    const { data: assignRows, error: aErr } = await db.from('student_batch_assignments').insert(
      [st1, st2, st3, st4].map((st) => ({
        institute_id: owner.instituteId, enrollment_id: st.enrollmentId, batch_id: batchId, start_date: '2026-12-10', assigned_by: owner.ownerMemberId,
      })),
    ).select('id');
    if (aErr || !assignRows) throw aErr ?? new Error('Assignments failed');
    assignmentIds.push(...assignRows.map((a) => a.id));

    const examRes = await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Term Exam ${suffix}`, exam_type: 'midterm', start_date: examDate, end_date: examDate,
    }).expect(201);
    const examId = examRes.body.data.exam.id as string;
    examIds.push(examId);
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [batchId] }).expect(200);
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [
        { subject_id: sMath.id, title: 'Mathematics', max_marks: 100, passing_marks: 35, starts_at: `${examDate}T09:00:00+05:30`, ends_at: `${examDate}T11:00:00+05:30`, sort_order: 1 },
        { subject_id: sPhys.id, title: 'Physics', max_marks: 100, passing_marks: 35, starts_at: `${examDate}T12:00:00+05:30`, ends_at: `${examDate}T14:00:00+05:30`, sort_order: 2 },
      ],
    }).expect(200);
    await request(app).put(`${base}/academic-exams/${examId}/rankings`).set(headers).send({ enabled: true, scopes: ['batch', 'institute'], visibility: 'full_leaderboard' }).expect(200);
    const reward = await request(app).post(`${base}/academic-exams/${examId}/rewards`).set(headers).send({
      scope_type: 'batch', scope_id: batchId, rank_from: 1, rank_through: 1, name: 'Trophy',
    }).expect(201);
    expect(reward.body.data.reward.status).toBe('draft');
    await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(headers).send({}).expect(200);
    const scheduledReward = await request(app).get(`${base}/academic-exams/${examId}/rewards`).set(headers).expect(200);
    expect(scheduledReward.body.data.rewards[0].status).toBe('published');

    const detail = await request(app).get(`${base}/academic-exams/${examId}`).set(headers).expect(200);
    const papers = detail.body.data.exam.papers as Array<{ id: string; title: string }>;
    const mathPaperId = papers.find((p) => p.title === 'Mathematics')!.id;
    const physPaperId = papers.find((p) => p.title === 'Physics')!.id;

    // Cannot enter marks while exam is still scheduled
    const notGradable = await request(app).put(`${base}/academic-exams/${examId}/papers/${mathPaperId}/results/${st1.enrollmentId}`).set(headers).send({
      attendance_status: 'present', marks_obtained: 80,
    }).expect(409);
    expect(notGradable.body.error.code).toBe('EXAM_NOT_GRADABLE');

    // Start exam -> roster shows 4 incomplete enrollments with pending papers
    await request(app).post(`${base}/academic-exams/${examId}/start`).set(headers).send({}).expect(200);
    const roster = await request(app).get(`${base}/academic-exams/${examId}/results`).set(headers).expect(200);
    expect(roster.body.pagination.total).toBe(4);
    expect(roster.body.data.results[0].result_status).toBe('incomplete');
    expect(roster.body.data.results[0].total_max_marks).toBeNull();
    expect(roster.body.data.results[0].student_code).toMatch(/^STU-/);

    // Individual marks entry (st1 math = 80.25)
    await request(app).put(`${base}/academic-exams/${examId}/papers/${mathPaperId}/results/${st1.enrollmentId}`).set(headers).send({
      attendance_status: 'present', marks_obtained: 80.25, remarks: 'Great work',
    }).expect(200);

    // Subject-wise bulk entry for math (zero marks, absent, excused)
    await request(app).put(`${base}/academic-exams/${examId}/papers/${mathPaperId}/results`).set(headers).send({
      entries: [
        { enrollment_id: st2.enrollmentId, attendance_status: 'present', marks_obtained: 0 },
        { enrollment_id: st3.enrollmentId, attendance_status: 'absent', marks_obtained: null },
        { enrollment_id: st4.enrollmentId, attendance_status: 'excused', marks_obtained: null },
      ],
    }).expect(200);

    // Atomic rollback: invalid marks (> max_marks) rolls back valid entry in same bulk call
    const rollbackRes = await request(app).put(`${base}/academic-exams/${examId}/papers/${physPaperId}/results`).set(headers).send({
      entries: [
        { enrollment_id: st1.enrollmentId, attendance_status: 'present', marks_obtained: 70 },
        { enrollment_id: st2.enrollmentId, attendance_status: 'present', marks_obtained: 105 },
      ],
    }).expect(400);
    expect(rollbackRes.body.error.code).toBe('INVALID_MARKS');
    const afterRollback = await request(app).get(`${base}/academic-exams/${examId}/results?enrollment_id=${st1.enrollmentId}`).set(headers).expect(200);
    expect(afterRollback.body.data.results[0].papers.find((p: { exam_subject_id: string }) => p.exam_subject_id === physPaperId).attendance_status).toBe('pending');

    // Concurrent marks entry on same row produces no duplicates
    const [c1, c2] = await Promise.all([
      request(app).put(`${base}/academic-exams/${examId}/papers/${physPaperId}/results/${st1.enrollmentId}`).set(headers).send({ attendance_status: 'present', marks_obtained: 69.75 }),
      request(app).put(`${base}/academic-exams/${examId}/papers/${physPaperId}/results/${st1.enrollmentId}`).set(headers).send({ attendance_status: 'present', marks_obtained: 69.75 }),
    ]);
    expect([c1.status, c2.status]).toEqual([200, 200]);

    // Leave st4 physics as ungraded present -> should block publication
    await request(app).put(`${base}/academic-exams/${examId}/results/marks`).set(headers).send({
      entries: [
        { exam_subject_id: physPaperId, enrollment_id: st2.enrollmentId, attendance_status: 'present', marks_obtained: 40 },
        { exam_subject_id: physPaperId, enrollment_id: st3.enrollmentId, attendance_status: 'present', marks_obtained: 90 },
        { exam_subject_id: physPaperId, enrollment_id: st4.enrollmentId, attendance_status: 'present', marks_obtained: null },
      ],
    }).expect(200);

    // Cannot publish while in_progress
    const notCompleted = await request(app).post(`${base}/academic-exams/${examId}/results/publish`).set(headers).send({}).expect(409);
    expect(notCompleted.body.error.code).toBe('EXAM_NOT_COMPLETED');

    await request(app).post(`${base}/academic-exams/${examId}/complete`).set(headers).send({}).expect(200);

    // Cannot publish with ungraded present row
    const incompletePub = await request(app).post(`${base}/academic-exams/${examId}/results/publish`).set(headers).send({}).expect(409);
    expect(incompletePub.body.error.code).toBe('EXAM_RESULTS_INCOMPLETE');

    // Unpublished result rejected on student-facing endpoint
    await request(app).get(`${base}/students/${st1.studentId}/exam-results/${examId}`).set(headers).expect(404);
    const unpubList = await request(app).get(`${base}/students/${st1.studentId}/exam-results`).set(headers).expect(200);
    expect(unpubList.body.data.results).toHaveLength(0);

    // Resolve st4 physics marks = 60
    await request(app).put(`${base}/academic-exams/${examId}/papers/${physPaperId}/results/${st4.enrollmentId}`).set(headers).send({
      attendance_status: 'present', marks_obtained: 60,
    }).expect(200);

    // Check summary & derived calculations before publish
    const summary = await request(app).get(`${base}/academic-exams/${examId}/results/summary`).set(headers).expect(200);
    expect(summary.body.data.summary).toMatchObject({
      total_enrollments: 4, incomplete: 0, passed: 2, failed: 2, excused: 0, can_publish: true, is_published: false,
    });

    // Optional review
    const review = await request(app).post(`${base}/academic-exams/${examId}/results/review`).set(headers).send({}).expect(200);
    expect(review.body.data.reviewed_count).toBe(8);

    // Publish exam-wide
    await request(app).post(`${base}/academic-exams/${examId}/results/publish`).set(headers).send({ reason: 'Final release' }).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/results/publish`).set(headers).send({}).expect(409);
    const lockedEntry = await request(app).put(`${base}/academic-exams/${examId}/papers/${mathPaperId}/results/${st1.enrollmentId}`).set(headers).send({
      attendance_status: 'present', marks_obtained: 50,
    }).expect(409);
    expect(lockedEntry.body.error.code).toBe('EXAM_RESULTS_ALREADY_PUBLISHED');

    // Student published results endpoint returns exact calculations & no grade field
    const st1Pub = await request(app).get(`${base}/students/${st1.studentId}/exam-results/${examId}`).set(headers).expect(200);
    expect(st1Pub.body.data.enrollments[0]).toMatchObject({
      total_max_marks: 200, total_obtained_marks: 150, percentage: 75, result_status: 'passed',
    });
    expect('grade' in st1Pub.body.data.enrollments[0]).toBe(false);

    const st2Pub = await request(app).get(`${base}/students/${st2.studentId}/exam-results/${examId}`).set(headers).expect(200);
    expect(st2Pub.body.data.enrollments[0]).toMatchObject({
      total_max_marks: 200, total_obtained_marks: 40, percentage: 20, result_status: 'failed',
    });

    const st3Pub = await request(app).get(`${base}/students/${st3.studentId}/exam-results/${examId}`).set(headers).expect(200);
    expect(st3Pub.body.data.enrollments[0]).toMatchObject({
      total_max_marks: 200, total_obtained_marks: 90, percentage: 45, result_status: 'failed', absent_papers: 1,
    });

    const st4Pub = await request(app).get(`${base}/students/${st4.studentId}/exam-results/${examId}`).set(headers).expect(200);
    expect(st4Pub.body.data.enrollments[0]).toMatchObject({
      total_max_marks: 100, total_obtained_marks: 60, percentage: 60, result_status: 'passed', excused_papers: 1,
    });

    // Authorized post-publication correction updates derived result & records immutable audit event
    const st2MathResultId = st2Pub.body.data.enrollments[0].papers.find((p: { exam_subject_id: string }) => p.exam_subject_id === mathPaperId).result_id as string;
    await request(app).post(`${base}/academic-exams/${examId}/results/${st2MathResultId}/correct`).set(headers).send({
      attendance_status: 'present', marks_obtained: 50, remarks: 'Re-totaled paper', reason: 'Rechecking correction',
    }).expect(200);

    const st2AfterCorrection = await request(app).get(`${base}/students/${st2.studentId}/exam-results/${examId}`).set(headers).expect(200);
    expect(st2AfterCorrection.body.data.enrollments[0]).toMatchObject({
      total_max_marks: 200, total_obtained_marks: 90, percentage: 45, result_status: 'passed',
    });

    const finalizedRanks = await request(app).post(`${base}/academic-exams/${examId}/rankings/finalize`).set(headers).send({}).expect(200);
    expect(finalizedRanks.body.data.rankings_created).toBe(2);
    const batchLeaderboard = await request(app).get(`${base}/academic-exams/${examId}/leaderboard?scope_type=batch&scope_id=${batchId}`).set(headers).expect(200);
    expect(batchLeaderboard.body.data.ranking.participant_count).toBe(2);
    expect(batchLeaderboard.body.data.entries.map((entry: { rank: number }) => entry.rank)).toEqual([1, 2]);
    expect(batchLeaderboard.body.data.entries[0].rewards).toHaveLength(1);
    await request(app).post(`${base}/academic-exams/${examId}/results/${st1Pub.body.data.enrollments[0].papers.find((p: { exam_subject_id: string }) => p.exam_subject_id === mathPaperId).result_id}/correct`).set(headers).send({
      attendance_status: 'present', marks_obtained: 0, remarks: 'Rechecked answer sheet', reason: 'Approved post-ranking recheck',
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/rankings/finalize`).set(headers).send({}).expect(400);
    const refinalizedRanks = await request(app).post(`${base}/academic-exams/${examId}/rankings/finalize`).set(headers).send({ reason: 'Approved post-ranking recheck' }).expect(200);
    expect(refinalizedRanks.body.data.refinalized).toBe(true);
    const correctedLeaderboard = await request(app).get(`${base}/academic-exams/${examId}/leaderboard?scope_type=batch&scope_id=${batchId}`).set(headers).expect(200);
    expect(correctedLeaderboard.body.data.ranking.version).toBe(2);
    expect(correctedLeaderboard.body.data.entries.map((entry: { rank: number }) => entry.rank)).toEqual([1, 2]);
    expect(correctedLeaderboard.body.data.entries[0].student_id).toBe(st2.studentId);
    const { data: rankHistory } = await db.from('academic_exam_rankings').select('status,refinalization_reason').eq('exam_id', examId).eq('scope_type', 'batch').eq('batch_id', batchId).order('version');
    expect(rankHistory?.map((row) => row.status)).toEqual(['superseded', 'finalized']);
    expect(rankHistory?.[1]?.refinalization_reason).toBe('Approved post-ranking recheck');
    await request(app).get(`/v1/student/institutes/${owner.instituteId}/exams/${examId}/rankings`).expect(401);

    const generatedAchievements = await request(app).post(`${base}/academic-exams/${examId}/achievements/generate`).set(headers).send({}).expect(200);
    expect(generatedAchievements.body.data.rank_achievements_created).toBe(4);
    const secondGeneration = await request(app).post(`${base}/academic-exams/${examId}/achievements/generate`).set(headers).send({}).expect(200);
    expect(secondGeneration.body.data.rank_achievements_created).toBe(0);
    const achievements = await request(app).get(`${base}/student-achievements?exam_id=${examId}`).set(headers).expect(200);
    expect(achievements.body.data.achievements).toHaveLength(4);
    expect(achievements.body.data.achievements.every((achievement: { status: string }) => achievement.status === 'verified')).toBe(true);
    const rankOneAchievement = achievements.body.data.achievements.find((achievement: { student_id: string; category: string; academic_exam_ranking_entries: { academic_exam_rankings: { scope_type: string } } }) => achievement.student_id === st2.studentId && achievement.category === 'exam_rank' && achievement.academic_exam_ranking_entries.academic_exam_rankings.scope_type === 'batch');
    const { data: currentBatchRanking } = await db.from('academic_exam_rankings').select('id').eq('institute_id', owner.instituteId).eq('exam_id', examId).eq('scope_type', 'batch').eq('batch_id', batchId).eq('version', 2).single();
    const { data: rankOneAward } = await db.from('academic_exam_reward_awards').select('id').eq('institute_id', owner.instituteId).eq('ranking_id', currentBatchRanking!.id).eq('status', 'pending').single();
    await request(app).post(`${base}/academic-exams/${examId}/reward-awards/${rankOneAward!.id}/confirm`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/reward-awards/${rankOneAward!.id}/distribute`).set(headers).send({}).expect(200);
    const { data: rewardRecognition } = await db.from('student_achievements').select('id,status').eq('institute_id', owner.instituteId).eq('reward_award_id', rankOneAward!.id).single();
    expect(rewardRecognition?.status).toBe('verified');
    await request(app).post(`${base}/student-achievements/${rankOneAchievement.id}/approve`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/student-achievements/${rankOneAchievement.id}/publish`).set(headers).send({ fields: ['name', 'exam', 'rank', 'marks'] }).expect(403);
    const { data: evidenceFile } = await db.from('shared_files').insert({ institute_id: owner.instituteId, storage_provider: 'test-private', storage_key: `private/${suffix}/consent.pdf`, original_filename: 'consent.pdf', mime_type: 'application/pdf', size_bytes: 100, visibility: 'private', status: 'available', uploaded_by_member_id: owner.ownerMemberId }).select('id').single();
    const { data: evidenceDocument } = await db.from('student_documents').insert({ institute_id: owner.instituteId, student_id: st2.studentId, file_id: evidenceFile!.id, document_type: 'achievement_public_consent', name: 'Public recognition consent', verification_status: 'verified', verified_by: owner.ownerMemberId, verified_at: new Date().toISOString(), uploaded_by: owner.ownerMemberId }).select('id').single();
    await request(app).post(`${base}/student-achievements/${rankOneAchievement.id}/guardian-consent`).set(headers).send({ guardian_name: 'Morgan ZeroFail', relationship: 'parent', document_id: evidenceDocument!.id, fields: ['name', 'exam', 'rank', 'marks', 'reward'] }).expect(201);
    await request(app).post(`${base}/student-achievements/${rankOneAchievement.id}/publish`).set(headers).send({ fields: ['name', 'exam', 'rank', 'photo'] }).expect(409);
    await request(app).post(`${base}/student-achievements/${rankOneAchievement.id}/publish`).set(headers).send({ fields: ['name', 'exam', 'rank', 'marks', 'reward'], is_featured: true, display_order: 4 }).expect(200);
    const { data: instituteSlug } = await db.from('institutes').select('slug').eq('id', owner.instituteId).single();
    const publicShowcase = await request(app).get(`/v1/public/institutes/${instituteSlug!.slug}/achievements?exam_id=${examId}`).expect(200);
    expect(publicShowcase.body.data.achievements).toHaveLength(1);
    expect(publicShowcase.body.data.achievements[0]).toMatchObject({ student_name: 'Bob ZeroFail', exam_name: expect.stringContaining('Term Exam'), rank: 1, obtained_marks: 90, reward_description: 'Trophy', is_featured: true });
    expect(JSON.stringify(publicShowcase.body.data)).not.toMatch(/student_id|student_code|email|phone|guardian|address|enrollment_id/i);
    await request(app).post(`${base}/student-achievements/${rankOneAchievement.id}/guardian-consent/withdraw`).set(headers).send({ reason: 'Guardian withdrew recognition consent' }).expect(200);
    const publicAfterWithdrawal = await request(app).get(`/v1/public/institutes/${instituteSlug!.slug}/achievements?exam_id=${examId}`).expect(200);
    expect(publicAfterWithdrawal.body.data.achievements).toHaveLength(0);

    const events = await request(app).get(`${base}/academic-exams/${examId}/results/events?event_type=corrected`).set(headers).expect(200);
    expect(events.body.data.events).toHaveLength(2);
    expect(events.body.data.events.find((event: { result_id: string }) => event.result_id === st2MathResultId)).toMatchObject({
      result_id: st2MathResultId,
      reason: 'Rechecking correction',
      previous_state: expect.objectContaining({ marks_obtained: 0 }),
      new_state: expect.objectContaining({ marks_obtained: 50 }),
    });

    // Audit events are append-only immutable in DB
    const { error: mutErr } = await db.from('academic_exam_result_events').update({ reason: 'Tampered' }).eq('id', events.body.data.events[0].id);
    expect(mutErr?.message).toContain('EXAM_RESULT_EVENT_IMMUTABLE');

    // Result identity columns are immutable in DB
    const { error: idErr } = await db.from('academic_student_exam_results').update({ batch_assignment_id: assignRows[0]!.id }).eq('id', st2MathResultId);
    expect(idErr?.message).toContain('EXAM_RESULT_IDENTITY_IMMUTABLE');
  }, 60_000);

  it('preserves historical results after transfer/completion and separates multi-course enrollments', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const db = adminDb();
    const base = `/v1/institutes/${owner.instituteId}`;
    const headers = { Authorization: `Bearer ${owner.token}` };

    const { data: courses, error: cErr } = await db.from('academic_courses').insert([
      { institute_id: owner.instituteId, code: `C1-${suffix.toUpperCase()}`, name: `C1 ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
      { institute_id: owner.instituteId, code: `C2-${suffix.toUpperCase()}`, name: `C2 ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
    ]).select('id,code');
    if (cErr || !courses) throw cErr ?? new Error('Courses failed');
    const c1 = courses.find((c) => c.code.startsWith('C1-'))!;
    const c2 = courses.find((c) => c.code.startsWith('C2-'))!;
    courseIds.push(c1.id, c2.id);

    const b1 = (await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c1.id, name: `B1 ${suffix}` }).expect(201)).body.data.batch.id as string;
    const b1Alt = (await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c1.id, name: `B1 Alt ${suffix}` }).expect(201)).body.data.batch.id as string;
    const b2 = (await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c2.id, name: `B2 ${suffix}` }).expect(201)).body.data.batch.id as string;
    batchIds.push(b1, b1Alt, b2);

    const admit1 = await request(app).post(`${base}/admissions`).set(headers).send({
      course_id: c1.id, branch_id: owner.mainBranchId, idempotency_key: `hist-1-${suffix}`,
      student: { first_name: 'Multi', last_name: 'History', email: `mh.${suffix}@example.com` },
    }).expect(201);
    const studentId = admit1.body.data.student.id as string;
    const e1 = admit1.body.data.enrollment.id as string;
    const e2 = (await request(app).post(`${base}/admissions`).set(headers).send({
      student_id: studentId, course_id: c2.id, branch_id: owner.mainBranchId, idempotency_key: `hist-2-${suffix}`,
    }).expect(201)).body.data.enrollment.id as string;
    enrollmentIds.push(e1, e2);

    const { data: aRows, error: aErr } = await db.from('student_batch_assignments').insert([
      { institute_id: owner.instituteId, enrollment_id: e1, batch_id: b1, start_date: '2026-12-10', end_date: '2026-12-20', assigned_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, enrollment_id: e1, batch_id: b1Alt, start_date: '2026-12-21', assigned_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, enrollment_id: e2, batch_id: b2, start_date: '2026-12-10', assigned_by: owner.ownerMemberId },
    ]).select('id,enrollment_id,batch_id');
    if (aErr || !aRows) throw aErr ?? new Error('Assignments failed');
    const origAssignmentE1 = aRows.find((r) => r.enrollment_id === e1 && r.batch_id === b1)!.id;
    assignmentIds.push(...aRows.map((r) => r.id));

    const examId = (await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Shared History ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(201)).body.data.exam.id as string;
    examIds.push(examId);
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [b1, b2] }).expect(200);
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [{ title: 'Core', max_marks: 50, passing_marks: 20, starts_at: '2026-12-20T09:00:00+05:30', ends_at: '2026-12-20T10:00:00+05:30' }],
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(headers).send({}).expect(200);

    // Complete enrollment e1 AFTER scheduling
    await db.from('student_enrollments').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', e1).throwOnError();

    await request(app).post(`${base}/academic-exams/${examId}/start`).set(headers).send({}).expect(200);
    const paperId = (await request(app).get(`${base}/academic-exams/${examId}`).set(headers).expect(200)).body.data.exam.papers[0].id as string;
    await request(app).put(`${base}/academic-exams/${examId}/papers/${paperId}/results`).set(headers).send({
      entries: [
        { enrollment_id: e1, attendance_status: 'present', marks_obtained: 45 },
        { enrollment_id: e2, attendance_status: 'present', marks_obtained: 30 },
      ],
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/complete`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/results/publish`).set(headers).send({}).expect(200);

    // Student history keeps separate course entries and original batch assignment for e1
    const c1Only = await request(app).get(`${base}/students/${studentId}/exam-results?course_id=${c1.id}`).set(headers).expect(200);
    expect(c1Only.body.data.results).toHaveLength(1);
    expect(c1Only.body.data.results[0].enrollment_result).toMatchObject({
      enrollment_id: e1, batch_id: b1, batch_assignment_id: origAssignmentE1, total_obtained_marks: 45, result_status: 'passed',
    });

    const c2Only = await request(app).get(`${base}/students/${studentId}/exam-results?course_id=${c2.id}`).set(headers).expect(200);
    expect(c2Only.body.data.results).toHaveLength(1);
    expect(c2Only.body.data.results[0].enrollment_result).toMatchObject({
      enrollment_id: e2, batch_id: b2, total_obtained_marks: 30, result_status: 'passed',
    });
  }, 60_000);

  it('enforces RBAC seeding, professor subject scope, branch restrictions, cross-tenant isolation, and feature gating', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const other = await register(`${suffix}-other`);
    const noAcademic = await register(`${suffix}-noacad`, { academicEnabled: false });
    const db = adminDb();

    // Verify new institute role grants for publish/correct are admin-only
    const { data: roleGrants, error: rgErr } = await db
      .from('institute_role_permissions')
      .select('institute_roles!inner(system_key), institute_permissions!inner(key)')
      .eq('institute_id', owner.instituteId)
      .in('institute_permissions.key', ['academic.exams.publish', 'academic.exams.correct']);
    if (rgErr) throw rgErr;
    const grants = (roleGrants ?? []).map((g) => ({
      role: (g.institute_roles as unknown as { system_key: string }).system_key,
      key: (g.institute_permissions as unknown as { key: string }).key,
    }));
    expect(grants).toContainEqual({ role: 'administrator', key: 'academic.exams.publish' });
    expect(grants).toContainEqual({ role: 'administrator', key: 'academic.exams.correct' });
    expect(grants).not.toContainEqual({ role: 'professor', key: 'academic.exams.publish' });
    expect(grants).not.toContainEqual({ role: 'professor', key: 'academic.exams.correct' });
    expect(grants).not.toContainEqual({ role: 'receptionist', key: 'academic.exams.publish' });

    const base = `/v1/institutes/${owner.instituteId}`;
    const ownerHeaders = { Authorization: `Bearer ${owner.token}` };
    const { data: course, error: cErr } = await db.from('academic_courses').insert({
      institute_id: owner.instituteId, code: `RB-${suffix.toUpperCase()}`, name: `RBAC ${suffix}`,
      base_fee: 1000, branch_availability_type: 'all', status: 'active',
    }).select('id').single();
    if (cErr || !course) throw cErr ?? new Error('Course failed');
    courseIds.push(course.id);

    const { data: subjects, error: sErr } = await db.from('academic_subjects').insert([
      { institute_id: owner.instituteId, code: `SA-${suffix.toUpperCase()}`, name: 'Subject A', status: 'active' },
      { institute_id: owner.instituteId, code: `SB-${suffix.toUpperCase()}`, name: 'Subject B', status: 'active' },
    ]).select('id,code');
    if (sErr || !subjects) throw sErr ?? new Error('Subjects failed');
    const sA = subjects.find((s) => s.code.startsWith('SA-'))!;
    const sB = subjects.find((s) => s.code.startsWith('SB-'))!;
    subjectIds.push(sA.id, sB.id);
    await db.from('academic_course_subjects').insert([
      { institute_id: owner.instituteId, course_id: course.id, subject_id: sA.id },
      { institute_id: owner.instituteId, course_id: course.id, subject_id: sB.id },
    ]).throwOnError();

    const branch2Id = (await request(app).post(`${base}/branches`).set(ownerHeaders).send({ name: `BR2 ${suffix}` }).expect(201)).body.data.branch.id as string;
    branchIds.push(branch2Id);
    const b1 = (await request(app).post(`${base}/batches`).set(ownerHeaders).send({ branch_id: owner.mainBranchId, course_id: course.id, name: `B1 ${suffix}` }).expect(201)).body.data.batch.id as string;
    batchIds.push(b1);

    const admit = await request(app).post(`${base}/admissions`).set(ownerHeaders).send({
      course_id: course.id, branch_id: owner.mainBranchId, idempotency_key: `rb-${suffix}`,
      student: { first_name: 'RBAC', last_name: 'Student' },
    }).expect(201);
    const e1 = admit.body.data.enrollment.id as string;
    const studentId = admit.body.data.student.id as string;
    enrollmentIds.push(e1);
    const { data: aRow, error: aErr } = await db.from('student_batch_assignments').insert({
      institute_id: owner.instituteId, enrollment_id: e1, batch_id: b1, start_date: '2026-12-10', assigned_by: owner.ownerMemberId,
    }).select('id').single();
    if (aErr || !aRow) throw aErr ?? new Error('Assignment failed');
    assignmentIds.push(aRow.id);

    const examId = (await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({
      name: `RBAC Exam ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(201)).body.data.exam.id as string;
    examIds.push(examId);
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(ownerHeaders).send({ batches: [b1] }).expect(200);
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(ownerHeaders).send({
      papers: [
        { subject_id: sA.id, title: 'Paper A', max_marks: 50, passing_marks: 20, starts_at: '2026-12-20T09:00:00+05:30', ends_at: '2026-12-20T10:00:00+05:30' },
        { subject_id: sB.id, title: 'Paper B', max_marks: 50, passing_marks: 20, starts_at: '2026-12-20T11:00:00+05:30', ends_at: '2026-12-20T12:00:00+05:30' },
      ],
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(ownerHeaders).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/start`).set(ownerHeaders).send({}).expect(200);
    const papers = (await request(app).get(`${base}/academic-exams/${examId}`).set(ownerHeaders).expect(200)).body.data.exam.papers as Array<{ id: string; title: string }>;
    const pA = papers.find((p) => p.title === 'Paper A')!.id;
    const pB = papers.find((p) => p.title === 'Paper B')!.id;

    // Professor teaching Subject A only
    const prof = await createMemberWithRole({
      instituteId: owner.instituteId, email: `prof.${suffix}@example.com`, roleSystemKey: 'professor', branchAccessType: 'all',
    });
    const { data: profRow, error: pErr } = await db.from('institute_professors').insert({
      institute_id: owner.instituteId, member_id: prof.memberId, professor_code: `PR-${suffix.toUpperCase()}`, status: 'active',
    }).select('id').single();
    if (pErr || !profRow) throw pErr ?? new Error('Professor failed');
    professorIds.push(profRow.id);
    await db.from('academic_professor_batch_assignments').insert({
      institute_id: owner.instituteId, professor_id: profRow.id, batch_id: b1, subject_id: sA.id, start_date: '2026-12-01', status: 'active',
    }).throwOnError();

    const profHeaders = { Authorization: `Bearer ${prof.token}` };
    await request(app).put(`${base}/academic-exams/${examId}/papers/${pA}/results/${e1}`).set(profHeaders).send({
      attendance_status: 'present', marks_obtained: 40,
    }).expect(200);
    const deniedSubject = await request(app).put(`${base}/academic-exams/${examId}/papers/${pB}/results/${e1}`).set(profHeaders).send({
      attendance_status: 'present', marks_obtained: 40,
    }).expect(403);
    expect(deniedSubject.body.error.code).toBe('PROFESSOR_SUBJECT_SCOPE_DENIED');

    // Professor cannot publish or correct
    await request(app).post(`${base}/academic-exams/${examId}/results/publish`).set(profHeaders).send({}).expect(403);
    await request(app).post(`${base}/academic-exams/${examId}/results/${randomUUID()}/correct`).set(profHeaders).send({
      attendance_status: 'present', marks_obtained: 40, reason: 'Denied',
    }).expect(403);

    // Receptionist is read-only
    const rec = await createMemberWithRole({
      instituteId: owner.instituteId, email: `rec.${suffix}@example.com`, roleSystemKey: 'receptionist', branchAccessType: 'all',
    });
    const recHeaders = { Authorization: `Bearer ${rec.token}` };
    await request(app).get(`${base}/academic-exams/${examId}/results`).set(recHeaders).expect(200);
    await request(app).put(`${base}/academic-exams/${examId}/papers/${pA}/results/${e1}`).set(recHeaders).send({
      attendance_status: 'present', marks_obtained: 45,
    }).expect(403);

    // Cross-institute isolation
    const otherBase = `/v1/institutes/${other.instituteId}`;
    const otherHeaders = { Authorization: `Bearer ${other.token}` };
    await request(app).get(`${otherBase}/academic-exams/${examId}/results`).set(otherHeaders).expect(404);
    await request(app).get(`${base}/academic-exams/${examId}/results`).set(otherHeaders).expect(403);
    const otherStudentRes = await request(app).get(`${otherBase}/students/${studentId}/exam-results`).set(otherHeaders).expect(200);
    expect(otherStudentRes.body.data.results).toHaveLength(0);

    // Branch-restricted member without access to b1 branch cannot read exam results
    const br2Admin = await createMemberWithRole({
      instituteId: owner.instituteId, email: `br2.${suffix}@example.com`, roleSystemKey: 'administrator',
      branchAccessType: 'selected', branchIds: [branch2Id],
    });
    await request(app).get(`${base}/academic-exams/${examId}/results`).set({ Authorization: `Bearer ${br2Admin.token}` }).expect(404);

    // Feature disabled blocks mutations while allowing reads
    const noAcadHeaders = { Authorization: `Bearer ${noAcademic.token}` };
    await request(app).get(`/v1/institutes/${noAcademic.instituteId}/academic-exams/${examId}/results`).set(noAcadHeaders).expect(404);
    const noAcadMut = await request(app).post(`/v1/institutes/${noAcademic.instituteId}/academic-exams/${examId}/results/publish`).set(noAcadHeaders).send({}).expect(403);
    expect(noAcadMut.body.error.code).toBe('ENTITLEMENT_DISABLED');
  }, 60_000);
});
