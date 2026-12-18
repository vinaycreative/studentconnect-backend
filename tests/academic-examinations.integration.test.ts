import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const live = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const describeLive = live ? describe : describe.skip;

describeLive('BE-11 academic examinations API (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const authIds: string[] = [];
  const instituteIds: string[] = [];
  const planIds: string[] = [];
  const subscriptionIds: string[] = [];
  const courseIds: string[] = [];
  const batchIds: string[] = [];
  const enrollmentIds: string[] = [];
  const assignmentIds: string[] = [];
  const examIds: string[] = [];
  const auth = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });

  const register = async (suffix: string) => {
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
    const { data: plan, error: planError } = await db.from('platform_plans').insert({ code: `exam-${suffix}`, name: `Examination ${suffix}`, status: 'active' }).select('id').single();
    if (planError || !plan) throw planError ?? new Error('Plan fixture failed');
    planIds.push(plan.id);
    const { data: actor, error: actorError } = await db.from('platform_auth').select('id').limit(1).single();
    if (actorError || !actor) throw actorError ?? new Error('Platform actor missing');
    const { data: version, error: versionError } = await db.from('platform_plan_versions').insert({ plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft', effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id }).select('id').single();
    if (versionError || !version) throw versionError ?? new Error('Plan version fixture failed');
    const { data: features, error: featuresError } = await db.from('platform_features').select('id,key,feature_type');
    if (featuresError) throw featuresError;
    const { error: entitlementError } = await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({ plan_version_id: version.id, feature_id: feature.id, is_enabled: ['academic.enabled', 'fees.enabled'].includes(feature.key) || feature.feature_type !== 'boolean', limit_value: feature.feature_type === 'limit' ? 100 : null })));
    if (entitlementError) throw entitlementError;
    const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (publishError) throw publishError;
    const { data: subscription, error: subscriptionError } = await db.rpc('service_activate_owner_subscription', { p_owner_auth_id: refs.authId, p_plan_version_id: version.id, p_payment_confirmed: true, p_payment_reference: `EXAM-${suffix}` });
    if (subscriptionError || !subscription) throw subscriptionError ?? new Error('Subscription fixture failed');
    subscriptionIds.push((subscription as { id: string }).id);
    return { ...refs, token };
  };

  afterAll(async () => {
    const db = adminDb();
    if (examIds.length) {
      await db.from('academic_student_exam_results').delete().in('exam_subject_id', await paperIds(db, examIds));
      await db.from('academic_exam_batches').delete().in('exam_id', examIds);
      await db.from('academic_exam_subjects').delete().in('exam_id', examIds);
      await db.from('academic_exams').delete().in('id', examIds);
    }
    if (assignmentIds.length) await db.from('student_batch_assignments').delete().in('id', assignmentIds);
    if (batchIds.length) await db.from('academic_batches').delete().in('id', batchIds);
    if (enrollmentIds.length) await db.from('student_enrollments').delete().in('id', enrollmentIds);
    if (courseIds.length) await db.from('academic_courses').delete().in('id', courseIds);
    if (subscriptionIds.length) await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', subscriptionIds);
    if (instituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', instituteIds);
    if (authIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', authIds);
    if (planIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', planIds);
  }, 30_000);

  it('previews eligibility, snapshots a roster, and enforces lifecycle immutability', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const db = adminDb();
    const { data: course, error: courseError } = await db.from('academic_courses').insert({ institute_id: owner.instituteId, code: `EX-${suffix.toUpperCase()}`, name: `Exams ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' }).select('id').single();
    if (courseError || !course) throw courseError ?? new Error('Course fixture failed');
    courseIds.push(course.id);
    const base = `/v1/institutes/${owner.instituteId}`;
    const headers = { Authorization: `Bearer ${owner.token}` };
    const admission = await request(app).post(`${base}/admissions`).set(headers).send({ course_id: course.id, branch_id: owner.mainBranchId, idempotency_key: `exam-admit-${suffix}`, student: { first_name: 'Exam', last_name: 'Student' } }).expect(201);
    const enrollmentId = admission.body.data.enrollment.id as string;
    enrollmentIds.push(enrollmentId);
    const batchResponse = await request(app).post(`${base}/batches`).set(headers).send({ branch_id: owner.mainBranchId, course_id: course.id, name: `Exam batch ${suffix}` }).expect(201);
    const batchId = batchResponse.body.data.batch.id as string;
    batchIds.push(batchId);

    const paperDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const { data: assignment, error: assignmentError } = await db.from('student_batch_assignments').insert({ institute_id: owner.instituteId, enrollment_id: enrollmentId, batch_id: batchId, start_date: paperDate, assigned_by: owner.ownerMemberId }).select('id').single();
    if (assignmentError || !assignment) throw assignmentError ?? new Error('Batch assignment fixture failed');
    assignmentIds.push(assignment.id);

    const created = await request(app).post(`${base}/academic-exams`).set(headers).send({ name: 'December unit test', exam_type: 'unit_test', start_date: paperDate, end_date: paperDate }).expect(201);
    const examId = created.body.data.exam.id as string;
    examIds.push(examId);
    await request(app).put(`${base}/academic-exams/${examId}/batches`).set(headers).send({ batches: [batchId] }).expect(200);
    const startsAt = `${paperDate}T10:00:00+05:30`;
    await request(app).put(`${base}/academic-exams/${examId}/papers`).set(headers).send({ papers: [{ title: 'Mathematics', max_marks: 100, passing_marks: 35, starts_at: startsAt, ends_at: `${paperDate}T12:00:00+05:30` }] }).expect(200);

    const preview = await request(app).get(`${base}/academic-exams/${examId}/eligibility`).set(headers).expect(200);
    expect(preview.body.data.students).toHaveLength(1);
    expect(preview.body.pagination.total).toBe(1);
    expect(preview.body.data.snapshot).toBe(false);

    await request(app).post(`${base}/academic-exams/${examId}/schedule`).set(headers).send({}).expect(200);
    const papers = await db.from('academic_exam_subjects').select('id').eq('exam_id', examId);
    if (papers.error || !papers.data?.length) throw papers.error ?? new Error('Exam paper not found after scheduling');
    const paperId = papers.data[0]?.id;
    if (!paperId) throw new Error('Scheduled paper identifier missing');
    const results = await db.from('academic_student_exam_results').select('enrollment_id,batch_assignment_id').eq('exam_subject_id', paperId);
    if (results.error) throw results.error;
    expect(results.data).toEqual([{ enrollment_id: enrollmentId, batch_assignment_id: assignment.id }]);
    const persisted = await request(app).get(`${base}/academic-exams/${examId}/eligibility`).set(headers).expect(200);
    expect(persisted.body.data.snapshot).toBe(true);
    await request(app).patch(`${base}/academic-exams/${examId}`).set(headers).send({ name: 'Changed after schedule' }).expect(409);
    await request(app).post(`${base}/academic-exams/${examId}/start`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/complete`).set(headers).send({}).expect(200);
    await request(app).post(`${base}/academic-exams/${examId}/start`).set(headers).send({}).expect(409);
  }, 60_000);
});

async function paperIds(db: ReturnType<typeof adminDb>, examIds: string[]) {
  const { data, error } = await db.from('academic_exam_subjects').select('id').in('exam_id', examIds);
  if (error) throw error;
  return (data ?? []).map((paper) => paper.id);
}
