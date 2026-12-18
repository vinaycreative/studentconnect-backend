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

describeLive('BE-13 academic performance & reporting API (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const authIds: string[] = [];
  const instituteIds: string[] = [];
  const planIds: string[] = [];
  const subscriptionIds: string[] = [];

  const auth = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });

  const register = async (suffix: string) => {
    const email = `reporting.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Report', last_name: 'Owner', email,
      phone: `+919${randomInt(10_000_000, 99_999_999)}`,
      institute_name: `Reporting ${suffix}`, city: 'Pune', state: 'MH',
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
    const { data: plan, error: pErr } = await db.from('platform_plans').insert({ code: `rpt-${suffix}`, name: `Reporting ${suffix}`, status: 'active' }).select('id').single();
    if (pErr || !plan) throw pErr ?? new Error('Plan failed');
    planIds.push(plan.id);
    const { data: actor, error: aErr } = await db.from('platform_auth').select('id').limit(1).single();
    if (aErr || !actor) throw aErr ?? new Error('Platform actor missing');
    const { data: version, error: vErr } = await db.from('platform_plan_versions').insert({ plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft', effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id }).select('id').single();
    if (vErr || !version) throw vErr ?? new Error('Version failed');
    const { data: features, error: fErr } = await db.from('platform_features').select('id,key,feature_type');
    if (fErr) throw fErr;
    await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({
      plan_version_id: version.id,
      feature_id: feature.id,
      is_enabled: ['academic.enabled', 'fees.enabled'].includes(feature.key) || feature.feature_type !== 'boolean',
      limit_value: feature.feature_type === 'limit' ? 100 : null,
    }))).throwOnError();
    await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id).throwOnError();
    const { data: sub, error: sErr } = await db.rpc('service_activate_owner_subscription', {
      p_owner_auth_id: refs.authId, p_plan_version_id: version.id, p_payment_confirmed: true, p_payment_reference: `RPT-${suffix}`,
    });
    if (sErr || !sub) throw sErr ?? new Error('Subscription failed');
    subscriptionIds.push((sub as { id: string }).id);
    return { ...refs, token };
  };

  const createMemberWithRole = async (input: {
    instituteId: string;
    email: string;
    roleSystemKey: 'administrator' | 'professor' | 'receptionist';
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
    if (authErr || !authRow) throw authErr ?? new Error('Auth failed');
    authIds.push(authRow.id);
    const { data: memberRow, error: mErr } = await db.from('institute_members').insert({
      institute_id: input.instituteId, auth_id: authRow.id, first_name: 'Staff', last_name: input.roleSystemKey,
      email: input.email.toLowerCase(), phone, branch_access_type: input.branchAccessType, status: 'active',
    }).select('id').single();
    if (mErr || !memberRow) throw mErr ?? new Error('Member failed');
    const { data: roleRow, error: rErr } = await db.from('institute_roles').select('id')
      .eq('institute_id', input.instituteId).eq('system_key', input.roleSystemKey).single();
    if (rErr || !roleRow) throw rErr ?? new Error('Role failed');
    await db.from('institute_member_roles').insert({ institute_id: input.instituteId, member_id: memberRow.id, role_id: roleRow.id }).throwOnError();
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
    if (subscriptionIds.length) await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', subscriptionIds);
    if (instituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', instituteIds);
    if (authIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', authIds);
    if (planIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', planIds);
  }, 30_000);

  it('aggregates student, batch, course, subject, and overview reports accurately with separation, weighted math, and strict scope', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const other = await register(`${suffix}-other`);
    const db = adminDb();
    const base = `/v1/institutes/${owner.instituteId}`;
    const headers = { Authorization: `Bearer ${owner.token}` };

    const branch2Id = (await request(app).post(`${base}/branches`).set(headers).send({ name: `BR2 ${suffix}` }).expect(201)).body.data.branch.id as string;

    // Two courses sharing one subject (must remain separate in subject & student reports)
    const { data: courses, error: cErr } = await db.from('academic_courses').insert([
      { institute_id: owner.instituteId, code: `C1-${suffix.toUpperCase()}`, name: `Course One ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
      { institute_id: owner.instituteId, code: `C2-${suffix.toUpperCase()}`, name: `Course Two ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' },
    ]).select('id,code');
    if (cErr || !courses) throw cErr ?? new Error('Courses failed');
    const c1 = courses.find((c) => c.code.startsWith('C1-'))!;
    const c2 = courses.find((c) => c.code.startsWith('C2-'))!;

    const { data: sharedSubj, error: sErr } = await db.from('academic_subjects').insert({
      institute_id: owner.instituteId, code: `SH-${suffix.toUpperCase()}`, name: `Math ${suffix}`, status: 'active',
    }).select('id').single();
    if (sErr || !sharedSubj) throw sErr ?? new Error('Subject failed');
    await db.from('academic_course_subjects').insert([
      { institute_id: owner.instituteId, course_id: c1.id, subject_id: sharedSubj.id },
      { institute_id: owner.instituteId, course_id: c2.id, subject_id: sharedSubj.id },
    ]).throwOnError();

    const b1 = (await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: c1.id, name: `B1 ${suffix}` }).expect(201)).body.data.batch.id as string;
    const b2 = (await request(app).post(`${base}/batches`).set(headers).send({ branch_id: branch2Id, course_id: c2.id, name: `B2 ${suffix}` }).expect(201)).body.data.batch.id as string;

    // One multi-course student enrolled in C1 (b1) and C2 (b2) + second student in C1 (b1)
    const admitA = await request(app).post(`${base}/admissions`).set(headers).send({
      course_id: c1.id, branch_id: owner.mainBranchId, idempotency_key: `a1-${suffix}`,
      student: { first_name: 'Alice', last_name: 'Multi', email: `alice.${suffix}@example.com` },
    }).expect(201);
    const aliceId = admitA.body.data.student.id as string;
    const eA1 = admitA.body.data.enrollment.id as string;
    const eA2 = (await request(app).post(`${base}/admissions`).set(headers).send({
      student_id: aliceId, course_id: c2.id, branch_id: branch2Id, idempotency_key: `a2-${suffix}`,
    }).expect(201)).body.data.enrollment.id as string;

    const admitB = await request(app).post(`${base}/admissions`).set(headers).send({
      course_id: c1.id, branch_id: owner.mainBranchId, idempotency_key: `b1-${suffix}`,
      student: { first_name: 'Bob', last_name: 'Single' },
    }).expect(201);
    const eB1 = admitB.body.data.enrollment.id as string;

    const { data: assigns, error: asErr } = await db.from('student_batch_assignments').insert([
      { institute_id: owner.instituteId, enrollment_id: eA1, batch_id: b1, start_date: '2026-12-01', assigned_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, enrollment_id: eA2, batch_id: b2, start_date: '2026-12-01', assigned_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, enrollment_id: eB1, batch_id: b1, start_date: '2026-12-01', assigned_by: owner.ownerMemberId },
    ]).select('id,enrollment_id');
    if (asErr || !assigns) throw asErr ?? new Error('Assignments failed');
    const aA1 = assigns.find((a) => a.enrollment_id === eA1)!.id;
    const aA2 = assigns.find((a) => a.enrollment_id === eA2)!.id;
    const aB1 = assigns.find((a) => a.enrollment_id === eB1)!.id;

    // Daily attendance on 2026-12-10: Alice present, Bob absent (finalized -> 50% batch)
    // Draft daily attendance on 2026-12-11 (must be excluded from reports!)
    const { data: dSessions, error: dsErr } = await db.from('academic_attendance_sessions').insert([
      { institute_id: owner.instituteId, batch_id: b1, attendance_date: '2026-12-10', attendance_type: 'daily', status: 'finalized', marked_by: owner.ownerMemberId, finalized_by: owner.ownerMemberId, finalized_at: new Date().toISOString() },
      { institute_id: owner.instituteId, batch_id: b1, attendance_date: '2026-12-11', attendance_type: 'daily', status: 'draft', marked_by: owner.ownerMemberId },
    ]).select('id,status');
    if (dsErr || !dSessions) throw dsErr ?? new Error('Daily sessions failed');
    const finDaily = dSessions.find((d) => d.status === 'finalized')!.id;
    const draftDaily = dSessions.find((d) => d.status === 'draft')!.id;
    await db.from('academic_student_attendance').insert([
      { institute_id: owner.instituteId, attendance_session_id: finDaily, batch_assignment_id: aA1, status: 'present', marked_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, attendance_session_id: finDaily, batch_assignment_id: aB1, status: 'absent', marked_by: owner.ownerMemberId },
      { institute_id: owner.instituteId, attendance_session_id: draftDaily, batch_assignment_id: aB1, status: 'present', marked_by: owner.ownerMemberId },
    ]).throwOnError();

    // Assignment published on 2026-12-10 for b1 (past deadline): Alice submitted & evaluated (18/20), Bob overdue
    // Assignment published on 2026-12-10 for b1 (future deadline): neither submitted (pending, NOT overdue)
    const asgPast = (await request(app).post(`${base}/academic-assignments`).set(headers).send({
      subject_id: sharedSubj.id, title: 'Past HW', submission_mode: 'either', max_marks: 20, due_at: '2026-12-12T10:00:00Z',
    }).expect(201)).body.data.assignment.id as string;
    await request(app).put(`${base}/academic-assignments/${asgPast}/targets`).set(headers).send({ targets: [{ batch_id: b1 }] }).expect(200);
    await request(app).post(`${base}/academic-assignments/${asgPast}/publish`).set(headers).send({}).expect(200);
    await db.from('academic_assignments').update({ published_at: '2026-12-10T06:00:00Z' }).eq('id', asgPast).throwOnError();
    const subA = (await request(app).post(`${base}/academic-assignments/${asgPast}/submissions`).set(headers).send({
      enrollment_id: eA1, submission_type: 'online', submission_text: 'Done',
    }).expect(201)).body.data.submission.id as string;
    await request(app).post(`${base}/academic-assignments/${asgPast}/submissions/${subA}/evaluation`).set(headers).send({ marks_obtained: 18 }).expect(200);

    // Exams: one PUBLISHED for b1+b2 (Alice eA1=80/100, Bob eB1=0/100 fail, Alice eA2=45/50 in C2)
    //        one UNPUBLISHED completed exam for b1 (must be EXCLUDED from reports!)
    const pubExamId = (await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Published ${suffix}`, exam_type: 'midterm', start_date: '2026-12-15', end_date: '2026-12-15',
    }).expect(201)).body.data.exam.id as string;
    await request(app).put(`${base}/academic-exams/${pubExamId}/batches`).set(headers).send({ batches: [b1, b2] }).expect(200);
    await request(app).put(`${base}/academic-exams/${pubExamId}/papers`).set(headers).send({
      papers: [{ subject_id: sharedSubj.id, title: 'Math', max_marks: 100, passing_marks: 35, starts_at: '2026-12-15T09:00:00+05:30', ends_at: '2026-12-15T11:00:00+05:30' }],
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${pubExamId}/schedule`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${pubExamId}/start`).set(headers).send({}).expect(200);
    const pubPaperId = (await request(app).get(`${base}/academic-exams/${pubExamId}`).set(headers).expect(200)).body.data.exam.papers[0].id as string;
    await request(app).put(`${base}/academic-exams/${pubExamId}/papers/${pubPaperId}/results`).set(headers).send({
      entries: [
        { enrollment_id: eA1, attendance_status: 'present', marks_obtained: 80 },
        { enrollment_id: eB1, attendance_status: 'present', marks_obtained: 0 },
        { enrollment_id: eA2, attendance_status: 'present', marks_obtained: 90 },
      ],
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${pubExamId}/complete`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${pubExamId}/results/publish`).set(headers).send({}).expect(200);

    const unpubExamId = (await request(app).post(`${base}/academic-exams`).set(headers).send({
      name: `Unpublished ${suffix}`, exam_type: 'unit_test', start_date: '2026-12-16', end_date: '2026-12-16',
    }).expect(201)).body.data.exam.id as string;
    await request(app).put(`${base}/academic-exams/${unpubExamId}/batches`).set(headers).send({ batches: [b1] }).expect(200);
    await request(app).put(`${base}/academic-exams/${unpubExamId}/papers`).set(headers).send({
      papers: [{ subject_id: sharedSubj.id, title: 'Hidden', max_marks: 50, passing_marks: 20, starts_at: '2026-12-16T09:00:00+05:30', ends_at: '2026-12-16T10:00:00+05:30' }],
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${unpubExamId}/schedule`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${unpubExamId}/start`).set(headers).send({}).expect(200);
    const unpubPaperId = (await request(app).get(`${base}/academic-exams/${unpubExamId}`).set(headers).expect(200)).body.data.exam.papers[0].id as string;
    await request(app).put(`${base}/academic-exams/${unpubExamId}/papers/${unpubPaperId}/results`).set(headers).send({
      entries: [
        { enrollment_id: eA1, attendance_status: 'present', marks_obtained: 50 },
        { enrollment_id: eB1, attendance_status: 'present', marks_obtained: 50 },
      ],
    }).expect(200);
    await request(app).post(`${base}/academic-exams/${unpubExamId}/complete`).set(headers).send({}).expect(200);

    // 1. Student report: Alice keeps C1 and C2 strictly separate; unpublished exam excluded!
    const t0 = performance.now();
    const studentRep = await request(app).get(`${base}/academic-reports/students/${aliceId}`).set(headers).expect(200);
    const studentMs = performance.now() - t0;
    expect(studentMs).toBeLessThan(1500);
    expect(studentRep.body.data.enrollments).toHaveLength(2);
    const c1Rep = studentRep.body.data.enrollments.find((e: { enrollment_id: string }) => e.enrollment_id === eA1);
    const c2Rep = studentRep.body.data.enrollments.find((e: { enrollment_id: string }) => e.enrollment_id === eA2);
    expect(c1Rep.daily_attendance).toMatchObject({ sessions: 1, present: 1, absent: 0, attendance_percentage: 100 });
    expect(c1Rep.assignments).toMatchObject({ eligible_assignments: 1, submitted_assignments: 1, evaluated_assignments: 1, awarded_marks: 18, max_marks: 20, grading_percentage: 90, completion_percentage: 100 });
    expect(c1Rep.examinations).toMatchObject({ published_exams: 1, passed: 1, failed: 0, total_obtained_marks: 80, total_max_marks: 100, percentage: 80 });
    expect(c2Rep.examinations).toMatchObject({ published_exams: 1, passed: 1, total_obtained_marks: 90, total_max_marks: 100, percentage: 90 });

    // Archive Alice -> historical report remains intact!
    await db.from('students').update({ status: 'archived' }).eq('id', aliceId).throwOnError();
    const archivedRep = await request(app).get(`${base}/academic-reports/students/${aliceId}`).set(headers).expect(200);
    expect(archivedRep.body.data.student.status).toBe('archived');
    expect(archivedRep.body.data.enrollments).toHaveLength(2);

    // 2. Batch report: aggregates remain identical across pagination pages!
    const page1 = await request(app).get(`${base}/academic-reports/batches/${b1}?limit=1&offset=0`).set(headers).expect(200);
    const page2 = await request(app).get(`${base}/academic-reports/batches/${b1}?limit=1&offset=1`).set(headers).expect(200);
    expect(page1.body.pagination).toEqual({ total: 2, limit: 1, offset: 0 });
    expect(page1.body.data.students).toHaveLength(1);
    expect(page2.body.data.students).toHaveLength(1);
    expect(page1.body.data.daily_attendance).toMatchObject({ sessions: 1, present: 1, absent: 1, attendance_percentage: 50 });
    expect(page1.body.data.examinations).toMatchObject({ published_exams: 1, total_obtained_marks: 80, total_max_marks: 200, percentage: 40, result_distribution: { passed: 1, failed: 1, excused: 0 } });
    expect(page2.body.data.examinations).toEqual(page1.body.data.examinations);
    expect(page1.body.data.assignments).toMatchObject({ eligible_pairs: 2, submitted: 1, overdue: 1, completion_percentage: 50, awarded_marks: 18, max_marks: 20, grading_percentage: 90 });

    // Empty date window yields zero counts & null percentages (no division-by-zero)
    const emptyBatch = await request(app).get(`${base}/academic-reports/batches/${b1}?from_date=2025-01-01&to_date=2025-01-31`).set(headers).expect(200);
    expect(emptyBatch.body.data.daily_attendance.attendance_percentage).toBeNull();
    expect(emptyBatch.body.data.assignments.completion_percentage).toBeNull();
    expect(emptyBatch.body.data.examinations.percentage).toBeNull();

    // 3. Course & Subject reports keep unrelated courses strictly separate
    const subjRep = await request(app).get(`${base}/academic-reports/subjects/${sharedSubj.id}`).set(headers).expect(200);
    expect(subjRep.body.data.by_course).toHaveLength(2);
    const subjC1 = subjRep.body.data.by_course.find((c: { course: { id: string } }) => c.course.id === c1.id);
    const subjC2 = subjRep.body.data.by_course.find((c: { course: { id: string } }) => c.course.id === c2.id);
    expect(subjC1.examinations).toMatchObject({ published_exams: 1, total_obtained_marks: 80, total_max_marks: 200, percentage: 40 });
    expect(subjC2.examinations).toMatchObject({ published_exams: 1, total_obtained_marks: 90, total_max_marks: 100, percentage: 90 });

    const courseRep = await request(app).get(`${base}/academic-reports/courses/${c1.id}`).set(headers).expect(200);
    expect(courseRep.body.data.participating_batch_count).toBe(1);
    expect(courseRep.body.data.examinations).toMatchObject({ published_exams: 1, total_obtained_marks: 80, total_max_marks: 200, percentage: 40 });

    // 4. Institute & branch overview (no financial keys)
    const overview = await request(app).get(`${base}/academic-reports/overview`).set(headers).expect(200);
    expect(overview.body.data).toMatchObject({
      active_courses: 2, active_batches: 2, eligible_students: 3,
      examinations: expect.objectContaining({ completed: 2, published: 1 }),
    });
    expect('fees' in overview.body.data).toBe(false);
    expect('revenue' in overview.body.data).toBe(false);

    // 5. Branch scope, professor scope, unauthenticated, and cross-institute isolation
    await request(app).get(`${base}/academic-reports/overview`).expect(401);
    const br1Admin = await createMemberWithRole({
      instituteId: owner.instituteId, email: `br1.${suffix}@example.com`, roleSystemKey: 'administrator',
      branchAccessType: 'selected', branchIds: [owner.mainBranchId],
    });
    await request(app).get(`${base}/academic-reports/overview?branch_id=${branch2Id}`).set({ Authorization: `Bearer ${br1Admin.token}` }).expect(403);
    await request(app).get(`${base}/academic-reports/batches/${b2}`).set({ Authorization: `Bearer ${br1Admin.token}` }).expect(403);

    const prof = await createMemberWithRole({
      instituteId: owner.instituteId, email: `prof.${suffix}@example.com`, roleSystemKey: 'professor', branchAccessType: 'all',
    });
    const { data: profRow, error: prErr } = await db.from('institute_professors').insert({
      institute_id: owner.instituteId, member_id: prof.memberId, professor_code: `PR-${suffix.toUpperCase()}`, status: 'active',
    }).select('id').single();
    if (prErr || !profRow) throw prErr ?? new Error('Professor failed');
    await db.from('academic_professor_batch_assignments').insert({
      institute_id: owner.instituteId, professor_id: profRow.id, batch_id: b1, start_date: '2026-12-01', status: 'active',
    }).throwOnError();
    await request(app).get(`${base}/academic-reports/batches/${b1}`).set({ Authorization: `Bearer ${prof.token}` }).expect(200);
    await request(app).get(`${base}/academic-reports/batches/${b2}`).set({ Authorization: `Bearer ${prof.token}` }).expect(403);

    const otherHeaders = { Authorization: `Bearer ${other.token}` };
    await request(app).get(`/v1/institutes/${other.instituteId}/academic-reports/students/${aliceId}`).set(otherHeaders).expect(404);
    await request(app).get(`${base}/academic-reports/overview`).set(otherHeaders).expect(403);

    // Silence unused-var lint warning on aA2 while keeping fixture explicit
    expect(aA2).toBeTruthy();
  }, 60_000);
});
