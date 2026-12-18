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

describeLive('BE-11 academic examinations API (local Supabase integration)', () => {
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
  const memberIds: string[] = [];
  const branchIds: string[] = [];
  const auth = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });

  const register = async (
    suffix: string,
    options: { academicEnabled?: boolean; activateSubscription?: boolean } = {},
  ) => {
    const { academicEnabled = true, activateSubscription = true } = options;
    const email = `examinations.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Exam', last_name: 'Owner', email,
      phone: `+919${randomInt(10_000_000, 99_999_999)}`,
      institute_name: `Examinations ${suffix}`, city: 'Pune', state: 'MH',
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
    let subscriptionId: string | null = null;
    if (activateSubscription) {
      const { data: plan, error: planError } = await db.from('platform_plans').insert({ code: `exam-${suffix}`, name: `Examination ${suffix}`, status: 'active' }).select('id').single();
      if (planError || !plan) throw planError ?? new Error('Plan fixture failed');
      planIds.push(plan.id);
      const { data: actor, error: actorError } = await db.from('platform_auth').select('id').limit(1).single();
      if (actorError || !actor) throw actorError ?? new Error('Platform actor missing');
      const { data: version, error: versionError } = await db.from('platform_plan_versions').insert({ plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft', effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id }).select('id').single();
      if (versionError || !version) throw versionError ?? new Error('Plan version fixture failed');
      const { data: features, error: featuresError } = await db.from('platform_features').select('id,key,feature_type');
      if (featuresError) throw featuresError;
      const { error: entitlementError } = await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({
        plan_version_id: version.id,
        feature_id: feature.id,
        is_enabled:
          feature.key === 'academic.enabled'
            ? academicEnabled
            : feature.key === 'fees.enabled' || feature.feature_type !== 'boolean',
        limit_value: feature.feature_type === 'limit' ? 100 : null,
      })));
      if (entitlementError) throw entitlementError;
      const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
      if (publishError) throw publishError;
      const { data: subscription, error: subscriptionError } = await db.rpc('service_activate_owner_subscription', {
        p_owner_auth_id: refs.authId, p_plan_version_id: version.id, p_payment_confirmed: true, p_payment_reference: `EXAM-${suffix}`,
      });
      if (subscriptionError || !subscription) throw subscriptionError ?? new Error('Subscription fixture failed');
      subscriptionId = (subscription as { id: string }).id;
      subscriptionIds.push(subscriptionId);
    }
    return { ...refs, token, subscriptionId };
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
    memberIds.push(memberRow.id);
    const { data: roleRow, error: roleErr } = await db.from('institute_roles').select('id')
      .eq('institute_id', input.instituteId).eq('system_key', input.roleSystemKey).single();
    if (roleErr || !roleRow) throw roleErr ?? new Error('Role lookup failed');
    const { error: assignErr } = await db.from('institute_member_roles').insert({
      institute_id: input.instituteId, member_id: memberRow.id, role_id: roleRow.id,
    });
    if (assignErr) throw assignErr;
    if (input.branchAccessType === 'selected' && input.branchIds?.length) {
      const { error: branchErr } = await db.from('institute_member_branches').insert(
        input.branchIds.map((branchId) => ({
          institute_id: input.instituteId, member_id: memberRow.id, branch_id: branchId,
        })),
      );
      if (branchErr) throw branchErr;
    }
    const login = await request(app).post('/v1/auth/institute/login').send({ identifier: input.email, password }).expect(200);
    return { memberId: memberRow.id, authId: authRow.id, token: login.body.data.access_token as string };
  };

  afterAll(async () => {
    const db = adminDb();
    if (examIds.length) {
      const pids = await paperIds(db, examIds);
      if (pids.length) await db.from('academic_student_exam_results').delete().in('exam_subject_id', pids);
      await db.from('academic_exam_batches').delete().in('exam_id', examIds);
      await db.from('academic_exam_subjects').delete().in('exam_id', examIds);
      await db.from('academic_exams').delete().in('id', examIds);
    }
    if (professorIds.length) {
      await db.from('academic_professor_batch_assignments').delete().in('professor_id', professorIds);
      await db.from('institute_professors').delete().in('id', professorIds);
    }
    if (assignmentIds.length) await db.from('student_batch_assignments').delete().in('id', assignmentIds);
    if (batchIds.length) await db.from('academic_batches').delete().in('id', batchIds);
    if (enrollmentIds.length) await db.from('student_enrollments').delete().in('id', enrollmentIds);
    if (courseIds.length) {
      await db.from('academic_course_subjects').delete().in('course_id', courseIds);
      await db.from('academic_courses').delete().in('id', courseIds);
    }
    if (subjectIds.length) await db.from('academic_subjects').delete().in('id', subjectIds);
    if (branchIds.length) await db.from('institute_branches').update({ status: 'archived' }).in('id', branchIds);
    if (subscriptionIds.length) await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', subscriptionIds);
    if (instituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', instituteIds);
    if (authIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', authIds);
    if (planIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', planIds);
  }, 30_000);

  it('creates, lists, filters, updates drafts, and blocks shrinking date range past scheduled papers', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const db = adminDb();
    const { data: course, error: courseErr } = await db.from('academic_courses').insert({
      institute_id: owner.instituteId, code: `CR-${suffix.toUpperCase()}`, name: `Course ${suffix}`,
      base_fee: 1000, branch_availability_type: 'all', status: 'active',
    }).select('id').single();
    if (courseErr || !course) throw courseErr ?? new Error('Course fixture failed');
    courseIds.push(course.id);

    const base = `/v1/institutes/${owner.instituteId}`;
    const headers = { Authorization: `Bearer ${owner.token}` };
    const batchRes = await request(app).post(`${base}/batches`).set(headers).send({
      branch_id: owner.mainBranchId, course_id: course.id, name: `Filter Batch ${suffix}`,
    }).expect(201);
    const batchId = batchRes.body.data.batch.id as string;
    batchIds.push(batchId);

    const exam1Res = await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Alpha Midterm ${suffix}`, description: 'Term 1 exam', exam_type: 'midterm',
      start_date: '2026-12-20', end_date: '2026-12-22',
    }).expect(201);
    const exam1Id = exam1Res.body.data.exam.id as string;
    examIds.push(exam1Id);

    const exam2Res = await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Beta Final ${suffix}`, exam_type: 'final',
      start_date: '2026-12-28', end_date: '2026-12-30',
    }).expect(201);
    const exam2Id = exam2Res.body.data.exam.id as string;
    examIds.push(exam2Id);

    // Draft metadata update
    const updated = await request(app).patch(`${base}/academic-exams/${exam1Id}`).set(headers).send({
      name: `Alpha Revised ${suffix}`, description: null, exam_type: 'monthly_test',
    }).expect(200);
    expect(updated.body.data.exam).toMatchObject({
      id: exam1Id, name: `Alpha Revised ${suffix}`, description: null, exam_type: 'monthly_test', status: 'draft',
    });

    await request(app).put(`${base}/academic-exams/${exam1Id}/batches`).set(headers).send({ batches: [batchId] }).expect(200);
    await request(app).put(`${base}/academic-exams/${exam1Id}/papers`).set(headers).send({
      papers: [{ title: 'Paper 1', max_marks: 100, passing_marks: 40, starts_at: '2026-12-22T09:00:00+05:30', ends_at: '2026-12-22T11:00:00+05:30', instructions: 'Bring pen', sort_order: 1 }],
    }).expect(200);

    // List filters & pagination
    const byType = await request(app).get(`${base}/academic-exams?exam_type=monthly_test&limit=1&offset=0`).set(headers).expect(200);
    expect(byType.body.pagination).toEqual({ total: 1, limit: 1, offset: 0 });
    expect(byType.body.data.exams[0].id).toBe(exam1Id);

    const byBatch = await request(app).get(`${base}/academic-exams?batch_id=${batchId}`).set(headers).expect(200);
    expect(byBatch.body.data.exams.map((e: { id: string }) => e.id)).toEqual([exam1Id]);

    const byCourse = await request(app).get(`${base}/academic-exams?course_id=${course.id}`).set(headers).expect(200);
    expect(byCourse.body.data.exams.map((e: { id: string }) => e.id)).toEqual([exam1Id]);

    const byDate = await request(app).get(`${base}/academic-exams?start_from=2026-12-27&start_through=2026-12-29`).set(headers).expect(200);
    expect(byDate.body.data.exams.map((e: { id: string }) => e.id)).toEqual([exam2Id]);

    const bySearch = await request(app).get(`${base}/academic-exams?search=${encodeURIComponent(`Revised ${suffix}`)}`).set(headers).expect(200);
    expect(bySearch.body.data.exams.map((e: { id: string }) => e.id)).toEqual([exam1Id]);

    const detail = await request(app).get(`${base}/academic-exams/${exam1Id}`).set(headers).expect(200);
    expect(detail.body.data.exam.courses).toHaveLength(1);
    expect(detail.body.data.exam.batches).toHaveLength(1);
    expect(detail.body.data.exam.papers).toHaveLength(1);
    expect(detail.body.data.exam.papers[0].instructions).toBe('Bring pen');

    // Shrinking exam date range after adding paper must block scheduling with EXAM_PAPER_OUTSIDE_PERIOD
    await request(app).patch(`${base}/academic-exams/${exam1Id}`).set(headers).send({ end_date: '2026-12-20' }).expect(200);
    const outOfPeriod = await request(app).post(`${base}/academic-exams/${exam1Id}/schedule`).set(headers).send({}).expect(400);
    expect(outOfPeriod.body.error.code).toBe('EXAM_PAPER_OUTSIDE_PERIOD');

    const stillDraft = await request(app).get(`${base}/academic-exams/${exam1Id}`).set(headers).expect(200);
    expect(stillDraft.body.data.exam.status).toBe('draft');
  }, 60_000);

  it('validates multi-batch compatibility, subjects, marks, and rolls back failed transactions atomically', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const db = adminDb();
    const { data: courses, error: courseErr } = await db.from('academic_courses').insert([
      { institute_id: owner.instituteId, code: `C1-${suffix.toUpperCase()}`, name: `Course 1 ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
      { institute_id: owner.instituteId, code: `C2-${suffix.toUpperCase()}`, name: `Course 2 ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
      { institute_id: owner.instituteId, code: `CI-${suffix.toUpperCase()}`, name: `Inactive ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
    ]).select('id,code');
    if (courseErr || !courses) throw courseErr ?? new Error('Course fixtures failed');
    const c1 = courses.find((c) => c.code.startsWith('C1-'))!;
    const c2 = courses.find((c) => c.code.startsWith('C2-'))!;
    const cInactive = courses.find((c) => c.code.startsWith('CI-'))!;
    courseIds.push(c1.id, c2.id, cInactive.id);

    const { data: subjects, error: subjErr } = await db.from('academic_subjects').insert([
      { institute_id: owner.instituteId, code: `CM-${suffix.toUpperCase()}`, name: 'Common', status: 'active' },
      { institute_id: owner.instituteId, code: `O1-${suffix.toUpperCase()}`, name: 'Only C1', status: 'active' },
      { institute_id: owner.instituteId, code: `IN-${suffix.toUpperCase()}`, name: 'Inactive', status: 'inactive' },
    ]).select('id,code');
    if (subjErr || !subjects) throw subjErr ?? new Error('Subject fixtures failed');
    const sCommon = subjects.find((s) => s.code.startsWith('CM-'))!;
    const sOnlyC1 = subjects.find((s) => s.code.startsWith('O1-'))!;
    const sInactive = subjects.find((s) => s.code.startsWith('IN-'))!;
    subjectIds.push(sCommon.id, sOnlyC1.id, sInactive.id);

    await db.from('academic_course_subjects').insert([
      { institute_id: owner.instituteId, course_id: c1.id, subject_id: sCommon.id },
      { institute_id: owner.instituteId, course_id: c2.id, subject_id: sCommon.id },
      { institute_id: owner.instituteId, course_id: c1.id, subject_id: sOnlyC1.id },
    ]).throwOnError();

    const base = `/v1/institutes/${owner.instituteId}`;
    const headers = { Authorization: `Bearer ${owner.token}` };
    const b1Res = await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c1.id, name: `B1 ${suffix}` }).expect(201);
    const b2Res = await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c2.id, name: `B2 ${suffix}` }).expect(201);
    const b1 = b1Res.body.data.batch.id as string;
    const b2 = b2Res.body.data.batch.id as string;
    batchIds.push(b1, b2);

    const { data: cancelledBatch, error: cbErr } = await db.from('academic_batches').insert({
      institute_id: owner.instituteId, branch_id: owner.mainBranchId, course_id: c1.id,
      code: `CX-${suffix.toUpperCase()}`, name: `Cancelled ${suffix}`, status: 'active',
    }).select('id').single();
    if (cbErr || !cancelledBatch) throw cbErr ?? new Error('Cancelled batch fixture failed');
    await db.from('academic_batches').update({ status: 'cancelled' }).eq('id', cancelledBatch.id).throwOnError();
    batchIds.push(cancelledBatch.id);

    const { data: inactiveCourseBatch, error: icbErr } = await db.from('academic_batches').insert({
      institute_id: owner.instituteId, branch_id: owner.mainBranchId, course_id: cInactive.id,
      code: `IC-${suffix.toUpperCase()}`, name: `Inactive Course Batch ${suffix}`, status: 'active',
    }).select('id').single();
    if (icbErr || !inactiveCourseBatch) throw icbErr ?? new Error('Inactive course batch fixture failed');
    await db.from('academic_courses').update({ status: 'inactive' }).eq('id', cInactive.id).throwOnError();
    batchIds.push(inactiveCourseBatch.id);

    const created = await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Shared ${suffix}`, exam_type: 'mock_test', start_date: '2026-12-20', end_date: '2026-12-22',
    }).expect(201);
    const examId = created.body.data.exam.id as string;
    examIds.push(examId);

    // Scheduling without batches fails
    const noBatches = await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(headers).send({}).expect(409);
    expect(noBatches.body.error.code).toBe('EXAM_BATCHES_REQUIRED');

    // Duplicate batch rejected
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [b1, b1] }).expect(400);

    // Valid multi-batch assignment
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [b1, b2] }).expect(200);

    // Failed PUT /batches with cancelled batch rolls back and preserves [b1, b2]
    const badBatch = await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [b1, cancelledBatch.id] }).expect(400);
    expect(badBatch.body.error.code).toBe('EXAM_BATCH_INVALID');
    const badCourseBatch = await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [inactiveCourseBatch.id] }).expect(400);
    expect(badCourseBatch.body.error.code).toBe('EXAM_BATCH_INVALID');

    const afterRollback = await request(app).get(`${base}/academic-exams/${examId}`).set(headers).expect(200);
    expect(afterRollback.body.data.exam.batches.map((b: { id: string }) => b.id).sort()).toEqual([b1, b2].sort());
    expect(afterRollback.body.data.exam.courses).toHaveLength(2);

    // Valid paper with common subject
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [{ subject_id: sCommon.id, title: 'Common Paper', max_marks: 100, passing_marks: 35, starts_at: '2026-12-20T09:00:00+05:30', ends_at: '2026-12-20T11:00:00+05:30' }],
    }).expect(200);

    // Scheduling without times / inactive subject / mismatched subject rolls back cleanly
    const mismatch = await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [{ subject_id: sOnlyC1.id, title: 'Mismatch', max_marks: 50, starts_at: '2026-12-20T09:00:00+05:30', ends_at: '2026-12-20T10:00:00+05:30' }],
    }).expect(400);
    expect(mismatch.body.error.code).toBe('EXAM_SUBJECT_COURSE_MISMATCH');

    const inactiveSubj = await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [{ subject_id: sInactive.id, title: 'Inactive Subj', max_marks: 50, starts_at: '2026-12-20T09:00:00+05:30', ends_at: '2026-12-20T10:00:00+05:30' }],
    }).expect(400);
    expect(inactiveSubj.body.error.code).toBe('EXAM_SUBJECT_INVALID');

    const outsidePeriod = await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [{ subject_id: sCommon.id, title: 'Out of range', max_marks: 50, starts_at: '2026-12-25T09:00:00+05:30', ends_at: '2026-12-25T10:00:00+05:30' }],
    }).expect(400);
    expect(outsidePeriod.body.error.code).toBe('EXAM_PAPER_OUTSIDE_PERIOD');

    // Original valid paper is preserved after failed PUT /papers
    const preserved = await request(app).get(`${base}/academic-exams/${examId}`).set(headers).expect(200);
    expect(preserved.body.data.exam.papers).toHaveLength(1);
    expect(preserved.body.data.exam.papers[0].title).toBe('Common Paper');

    // Paper missing times fails schedule
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [{ subject_id: sCommon.id, title: 'Unscheduled', max_marks: 100 }],
    }).expect(200);
    const missingTimes = await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(headers).send({}).expect(400);
    expect(missingTimes.body.error.code).toBe('EXAM_PAPER_TIME_REQUIRED');
    const examAfterFail = await request(app).get(`${base}/academic-exams/${examId}`).set(headers).expect(200);
    expect(examAfterFail.body.data.exam.status).toBe('draft');
  }, 60_000);

  it('handles lifecycle transitions, cancellation, immutability, timezone boundaries, transfers, and multi-course eligibility', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const db = adminDb();
    await db.from('institutes').update({ timezone: 'Asia/Kolkata' }).eq('id', owner.instituteId).throwOnError();

    const { data: courses, error: courseErr } = await db.from('academic_courses').insert([
      { institute_id: owner.instituteId, code: `MC1-${suffix.toUpperCase()}`, name: `Course A ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
      { institute_id: owner.instituteId, code: `MC2-${suffix.toUpperCase()}`, name: `Course B ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
    ]).select('id,code');
    if (courseErr || !courses) throw courseErr ?? new Error('Course fixtures failed');
    const c1 = courses.find((c) => c.code.startsWith('MC1-'))!;
    const c2 = courses.find((c) => c.code.startsWith('MC2-'))!;
    courseIds.push(c1.id, c2.id);

    const base = `/v1/institutes/${owner.instituteId}`;
    const headers = { Authorization: `Bearer ${owner.token}` };
    const b1Res = await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c1.id, name: `TZ B1 ${suffix}` }).expect(201);
    const b1AltRes = await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c1.id, name: `TZ B1 Alt ${suffix}` }).expect(201);
    const b2Res = await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c2.id, name: `TZ B2 ${suffix}` }).expect(201);
    const b1 = b1Res.body.data.batch.id as string;
    const b1Alt = b1AltRes.body.data.batch.id as string;
    const b2 = b2Res.body.data.batch.id as string;
    batchIds.push(b1, b1Alt, b2);

    // One student enrolled in BOTH Course A and Course B
    const admit1 = await request(app).post(`${base}/admissions`).set(headers).send({
      course_id: c1.id, branch_id: owner.mainBranchId, idempotency_key: `mc-1-${suffix}`,
      student: { first_name: 'Multi', last_name: 'Course', email: `mc.${suffix}@example.com` },
    }).expect(201);
    const studentId = admit1.body.data.student.id as string;
    const e1 = admit1.body.data.enrollment.id as string;
    enrollmentIds.push(e1);

    const admit2 = await request(app).post(`${base}/admissions`).set(headers).send({
      student_id: studentId, course_id: c2.id, branch_id: owner.mainBranchId, idempotency_key: `mc-2-${suffix}`,
    }).expect(201);
    const e2 = admit2.body.data.enrollment.id as string;
    enrollmentIds.push(e2);

    // Completed enrollment in Course A must be excluded
    const admitDone = await request(app).post(`${base}/admissions`).set(headers).send({
      course_id: c1.id, branch_id: owner.mainBranchId, idempotency_key: `mc-done-${suffix}`,
      student: { first_name: 'Done', last_name: 'Student' },
    }).expect(201);
    const eDone = admitDone.body.data.enrollment.id as string;
    enrollmentIds.push(eDone);

    // e1 assigned to b1 through 2026-12-21, then transferred to b1Alt on 2026-12-22
    // e2 assigned to b2 starting 2026-12-21 (NOT effective on UTC date 2026-12-20!)
    // eDone assigned to b1 starting 2026-12-20 (should still be excluded due to completed status)
    const { data: aRows, error: aErr } = await db.from('student_batch_assignments').insert([
      { institute_id: owner.instituteId, enrollment_id: e1, batch_id: b1, start_date: '2026-12-20', end_date: '2026-12-21', assigned_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, enrollment_id: e1, batch_id: b1Alt, start_date: '2026-12-22', assigned_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, enrollment_id: e2, batch_id: b2, start_date: '2026-12-21', assigned_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, enrollment_id: eDone, batch_id: b1, start_date: '2026-12-20', assigned_by: owner.ownerMemberId },
    ]).select('id,enrollment_id,batch_id');
    if (aErr || !aRows) throw aErr ?? new Error('Assignments fixture failed');
    assignmentIds.push(...aRows.map((r) => r.id));
    await db.from('student_enrollments').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', eDone).throwOnError();
    const e1B1Assignment = aRows.find((r) => r.enrollment_id === e1 && r.batch_id === b1)!.id;
    const e2B2Assignment = aRows.find((r) => r.enrollment_id === e2 && r.batch_id === b2)!.id;

    // Paper at 2026-12-20T22:00:00Z = 2026-12-21T03:30:00+05:30 (Asia/Kolkata)
    const wrongDayExam = await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Wrong UTC Date ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(201);
    examIds.push(wrongDayExam.body.data.exam.id as string);
    const tzReject = await request(app).put(`${base}/academic-exams/${wrongDayExam.body.data.exam.id}/papers`).set(headers).send({
      papers: [{ title: 'IST Next Day', max_marks: 50, starts_at: '2026-12-20T22:00:00Z', ends_at: '2026-12-20T23:00:00Z' }],
    }).expect(400);
    expect(tzReject.body.error.code).toBe('EXAM_PAPER_OUTSIDE_PERIOD');

    // Shared multi-course exam on IST date 2026-12-21 (b1 + b2)
    const sharedExam = await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `IST Shared ${suffix}`, exam_type: 'midterm', start_date: '2026-12-21', end_date: '2026-12-21',
    }).expect(201);
    const examId = sharedExam.body.data.exam.id as string;
    examIds.push(examId);
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [b1, b2] }).expect(200);
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({
      papers: [{ title: 'General Paper', max_marks: 100, passing_marks: 35, starts_at: '2026-12-20T22:00:00Z', ends_at: '2026-12-20T23:30:00Z' }],
    }).expect(200);

    // Draft preview includes e1 (via b1) and e2 (via b2, active on IST 2026-12-21), excludes eDone
    const preview = await request(app).get(`${base}/academic-exams/${examId}/eligibility?limit=10&offset=0`).set(headers).expect(200);
    expect(preview.body.data.snapshot).toBe(false);
    expect(preview.body.pagination.total).toBe(2);
    expect(preview.body.data.students.map((s: { enrollment_id: string }) => s.enrollment_id).sort()).toEqual([e1, e2].sort());

    // Single-course exam only includes e1 (not e2)
    const c1Exam = await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `C1 Only ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-21', end_date: '2026-12-21',
    }).expect(201);
    const c1ExamId = c1Exam.body.data.exam.id as string;
    examIds.push(c1ExamId);
    await request(app).put(`${base}/academic-exams/${c1ExamId}/batches`).set(headers).send({ batches: [b1] }).expect(200);
    await request(app).put(`${base}/academic-exams/${c1ExamId}/papers`).set(headers).send({
      papers: [{ title: 'C1 Paper', max_marks: 50, starts_at: '2026-12-21T09:00:00+05:30', ends_at: '2026-12-21T10:00:00+05:30' }],
    }).expect(200);
    const c1Preview = await request(app).get(`${base}/academic-exams/${c1ExamId}/eligibility`).set(headers).expect(200);
    expect(c1Preview.body.data.students.map((s: { enrollment_id: string }) => s.enrollment_id)).toEqual([e1]);

    // Cancel draft exam with reason (terminal)
    const cancelled = await request(app).post(`${base}/academic-exams/${c1ExamId}/cancel`).set(headers).send({ reason: 'Holiday conflict' }).expect(200);
    expect(cancelled.body.data.exam.status).toBe('cancelled');
    expect(cancelled.body.data.exam.cancellation_reason).toBe('Holiday conflict');
    await request(app).post(`${base}/academic-exams/${c1ExamId}/schedule`).set(headers).send({}).expect(409);
    await request(app).post(`${base}/academic-exams/${c1ExamId}/cancel`).set(headers).send({ reason: 'Again' }).expect(409);

    // Invalid transition from draft
    await request(app).post(`${base}/academic-exams/${examId}/start`).set(headers).send({}).expect(409);
    await request(app).post(`${base}/academic-exams/${examId}/complete`).set(headers).send({}).expect(409);

    // Schedule shared exam -> persists exact historical assignments
    await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(headers).send({}).expect(200);
    const persisted = await request(app).get(`${base}/academic-exams/${examId}/eligibility`).set(headers).expect(200);
    expect(persisted.body.data.snapshot).toBe(true);
    expect(persisted.body.data.students.map((s: { batch_assignment_id: string }) => s.batch_assignment_id).sort()).toEqual(
      [e1B1Assignment, e2B2Assignment].sort(),
    );

    // Immutability after scheduling
    await request(app).patch(`${base}/academic-exams/${examId}`).set(headers).send({ name: 'Blocked' }).expect(409);
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [b1] }).expect(409);
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({ papers: [] }).expect(409);
    await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(headers).send({}).expect(409);

    // Scheduled -> in_progress -> completed (terminal)
    await request(app).post(`${base}/academic-exams/${examId}/start`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/complete`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/cancel`).set(headers).send({ reason: 'Too late' }).expect(409);
    await request(app).post(`${base}/academic-exams/${examId}/start`).set(headers).send({}).expect(409);

    // No delete endpoint exposed
    await request(app).delete(`${base}/academic-exams/${examId}`).set(headers).expect(404);
  }, 60_000);

  it('enforces new-institute role seeding, RBAC, professor scope, branch access, cross-tenant isolation, and subscription/feature gating', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const other = await register(`${suffix}-other`);
    const noAcademic = await register(`${suffix}-noacad`, { academicEnabled: false });
    const unsub = await register(`${suffix}-unsub`, { activateSubscription: false });
    const db = adminDb();

    // Verify initialize_institute_roles seeded academic.exams.* for the newly registered institute
    const { data: roleGrants, error: rgErr } = await db
      .from('institute_role_permissions')
      .select('institute_roles!inner(system_key), institute_permissions!inner(key)')
      .eq('institute_id', owner.instituteId)
      .in('institute_permissions.key', ['academic.exams.read', 'academic.exams.manage']);
    if (rgErr) throw rgErr;
    const grants = (roleGrants ?? []).map((g) => ({
      role: (g.institute_roles as unknown as { system_key: string }).system_key,
      key: (g.institute_permissions as unknown as { key: string }).key,
    }));
    expect(grants).toContainEqual({ role: 'administrator', key: 'academic.exams.read' });
    expect(grants).toContainEqual({ role: 'administrator', key: 'academic.exams.manage' });
    expect(grants).toContainEqual({ role: 'professor', key: 'academic.exams.read' });
    expect(grants).toContainEqual({ role: 'professor', key: 'academic.exams.manage' });
    expect(grants).toContainEqual({ role: 'receptionist', key: 'academic.exams.read' });
    expect(grants).toContainEqual({ role: 'accountant', key: 'academic.exams.read' });
    expect(grants).toContainEqual({ role: 'counselor', key: 'academic.exams.read' });
    expect(grants).not.toContainEqual({ role: 'receptionist', key: 'academic.exams.manage' });

    // Create second branch and course
    const branch2Res = await request(app).post(`/v1/institutes/${owner.instituteId}/branches`).set({ Authorization: `Bearer ${owner.token}` }).send({ name: `Branch 2 ${suffix}` }).expect(201);
    const branch2Id = branch2Res.body.data.branch.id as string;
    branchIds.push(branch2Id);

    const { data: course, error: cErr } = await db.from('academic_courses').insert({
      institute_id: owner.instituteId, code: `AU-${suffix.toUpperCase()}`, name: `Auth ${suffix}`,
      base_fee: 1000, branch_availability_type: 'all', status: 'active',
    }).select('id').single();
    if (cErr || !course) throw cErr ?? new Error('Course fixture failed');
    courseIds.push(course.id);

    const base = `/v1/institutes/${owner.instituteId}`;
    const ownerHeaders = { Authorization: `Bearer ${owner.token}` };
    const b1Res = await request(app).post(`${base}/batches`).set(ownerHeaders).send({ branch_id: owner.mainBranchId, course_id: course.id, name: `B1 ${suffix}` }).expect(201);
    const b2Res = await request(app).post(`${base}/batches`).set(ownerHeaders).send({ branch_id: branch2Id, course_id: course.id, name: `B2 ${suffix}` }).expect(201);
    const b1 = b1Res.body.data.batch.id as string;
    const b2 = b2Res.body.data.batch.id as string;
    batchIds.push(b1, b2);

    const exam1Res = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({
      name: `Branch 1 Exam ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(201);
    const exam1Id = exam1Res.body.data.exam.id as string;
    examIds.push(exam1Id);
    await request(app).put(`${base}/academic-exams/${exam1Id}/batches`).set(ownerHeaders).send({ batches: [b1] }).expect(200);

    const multiBranchExamRes = await request(app).post(`${base}/academic-exams`).set(ownerHeaders).send({
      name: `Multi Branch Exam ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(201);
    const multiBranchExamId = multiBranchExamRes.body.data.exam.id as string;
    examIds.push(multiBranchExamId);
    await request(app).put(`${base}/academic-exams/${multiBranchExamId}/batches`).set(ownerHeaders).send({ batches: [b1, b2] }).expect(200);

    // Unauthenticated rejected
    await request(app).get(`${base}/academic-exams`).expect(401);

    // Receptionist: read-only
    const receptionist = await createMemberWithRole({
      instituteId: owner.instituteId, email: `rec.${suffix}@example.com`, roleSystemKey: 'receptionist', branchAccessType: 'all',
    });
    const recHeaders = { Authorization: `Bearer ${receptionist.token}` };
    await request(app).get(`${base}/academic-exams`).set(recHeaders).expect(200);
    await request(app).get(`${base}/academic-exams/${exam1Id}`).set(recHeaders).expect(200);
    await request(app).post(`${base}/academic-exams`).set(recHeaders).send({
      name: 'Denied', exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(403);

    // Branch-restricted administrator (Branch 1 only)
    const branchAdmin = await createMemberWithRole({
      instituteId: owner.instituteId, email: `ba.${suffix}@example.com`, roleSystemKey: 'administrator',
      branchAccessType: 'selected', branchIds: [owner.mainBranchId],
    });
    const baHeaders = { Authorization: `Bearer ${branchAdmin.token}` };
    await request(app).get(`${base}/academic-exams/${exam1Id}`).set(baHeaders).expect(200);
    await request(app).get(`${base}/academic-exams/${multiBranchExamId}`).set(baHeaders).expect(404);
    const deniedBranch = await request(app).put(`${base}/academic-exams/${exam1Id}/batches`).set(baHeaders).send({ batches: [b1, b2] }).expect(403);
    expect(deniedBranch.body.error.code).toBe('BRANCH_ACCESS_DENIED');

    // Professor restricted to assigned batches
    const profMember = await createMemberWithRole({
      instituteId: owner.instituteId, email: `prof.${suffix}@example.com`, roleSystemKey: 'professor', branchAccessType: 'all',
    });
    const { data: profRow, error: pErr } = await db.from('institute_professors').insert({
      institute_id: owner.instituteId, member_id: profMember.memberId, professor_code: `PR-${suffix.toUpperCase()}`, status: 'active',
    }).select('id').single();
    if (pErr || !profRow) throw pErr ?? new Error('Professor fixture failed');
    professorIds.push(profRow.id);
    await db.from('academic_professor_batch_assignments').insert({
      institute_id: owner.instituteId, professor_id: profRow.id, batch_id: b1, start_date: '2026-12-01', status: 'active',
    }).throwOnError();

    const profHeaders = { Authorization: `Bearer ${profMember.token}` };
    await request(app).get(`${base}/academic-exams/${exam1Id}`).set(profHeaders).expect(200);
    await request(app).get(`${base}/academic-exams/${multiBranchExamId}`).set(profHeaders).expect(404);
    const profDraft = await request(app).post(`${base}/academic-exams`).set(profHeaders).send({
      name: `Prof Draft ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(201);
    examIds.push(profDraft.body.data.exam.id as string);
    await request(app).put(`${base}/academic-exams/${profDraft.body.data.exam.id}/batches`).set(profHeaders).send({ batches: [b1] }).expect(200);
    const deniedProfBatch = await request(app).put(`${base}/academic-exams/${profDraft.body.data.exam.id}/batches`).set(profHeaders).send({ batches: [b2] }).expect(403);
    expect(deniedProfBatch.body.error.code).toBe('PROFESSOR_BATCH_SCOPE_DENIED');

    // Cross-institute isolation
    const otherBase = `/v1/institutes/${other.instituteId}`;
    const otherHeaders = { Authorization: `Bearer ${other.token}` };
    await request(app).get(`${otherBase}/academic-exams/${exam1Id}`).set(otherHeaders).expect(404);
    await request(app).get(`${base}/academic-exams/${exam1Id}`).set(otherHeaders).expect(403);
    const otherExam = await request(app).post(`${otherBase}/academic-exams`).set(otherHeaders).send({
      name: `Other ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(201);
    examIds.push(otherExam.body.data.exam.id as string);
    const crossBatch = await request(app).put(`${otherBase}/academic-exams/${otherExam.body.data.exam.id}/batches`).set(otherHeaders).send({ batches: [b1] }).expect(400);
    expect(crossBatch.body.error.code).toBe('EXAM_BATCH_INVALID');

    // Feature entitlement disabled: reads allowed, mutations denied
    const noAcadHeaders = { Authorization: `Bearer ${noAcademic.token}` };
    await request(app).get(`/v1/institutes/${noAcademic.instituteId}/academic-exams`).set(noAcadHeaders).expect(200);
    const noAcadMut = await request(app).post(`/v1/institutes/${noAcademic.instituteId}/academic-exams`).set(noAcadHeaders).send({
      name: 'Blocked Feature', exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(403);
    expect(noAcadMut.body.error.code).toBe('ENTITLEMENT_DISABLED');

    // Unsubscribed institute: reads allowed, mutations denied
    const unsubHeaders = { Authorization: `Bearer ${unsub.token}` };
    await request(app).get(`/v1/institutes/${unsub.instituteId}/academic-exams`).set(unsubHeaders).expect(200);
    await request(app).post(`/v1/institutes/${unsub.instituteId}/academic-exams`).set(unsubHeaders).send({
      name: 'Blocked Sub', exam_type: 'unit_test', start_date: '2026-12-20', end_date: '2026-12-20',
    }).expect(403);
  }, 60_000);
});

async function paperIds(db: ReturnType<typeof adminDb>, examIds: string[]) {
  const { data, error } = await db.from('academic_exam_subjects').select('id').in('exam_id', examIds);
  if (error) throw error;
  return (data ?? []).map((paper) => paper.id);
}
