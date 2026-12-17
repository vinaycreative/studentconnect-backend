import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter, type MemberInvitationNotice } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY &&
  (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET,
);
const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('BE-02 academic holidays API (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];
  const seededLectureIds: string[] = [];
  const seededBatchIds: string[] = [];
  const seededCourseIds: string[] = [];
  const seededProfessorIds: string[] = [];
  const seededBranchIds: string[] = [];
  const createdHolidayIds: string[] = [];
  const authService = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({
    institutesRouter: createInstitutesRouter({
      auth: authService,
      sendMemberInvitation: (_notice: MemberInvitationNotice) => undefined,
      rateLimitEnabled: false,
    }),
  });
  const randPhone = () => `+9192${randomInt(10_000_000, 99_999_999)}`;

  const registerOwner = async (email: string, name: string) => {
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Holiday', last_name: 'Owner', email, phone: randPhone(), institute_name: name, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdAuthIds.push(refs.authId); createdInstituteIds.push(refs.instituteId);
    const activation = notices.slice().reverse().find((n) => n.authId === refs.authId)?.token;
    if (!activation) throw new Error('Activation notice not captured');
    const response = await request(app).post('/v1/institutes/activate')
      .send({ token: activation, password: 'OwnerPassword123!' }).expect(200);
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`)
      .set('Authorization', `Bearer ${response.body.data.access_token as string}`).send({}).expect(200);
    return { ...refs, accessToken: response.body.data.access_token as string };
  };

  const activateAcademicSubscription = async (ownerAuthId: string, suffix: string) => {
    const db = adminDb();
    if (seededBranchIds.length) await db.from('institute_branches').delete().in('id', seededBranchIds);
    const { data: plan, error: planError } = await db.from('platform_plans').insert({
      code: `holiday-${suffix}`, name: `Holiday ${suffix}`, status: 'active',
    }).select('id').single();
    if (planError || !plan) throw planError ?? new Error('Plan creation failed');
    createdPlanIds.push(plan.id);
    const { data: actor, error: actorError } = await db.from('platform_auth').select('id').limit(1).single();
    if (actorError || !actor) throw actorError ?? new Error('Platform actor not found');
    const { data: version, error: versionError } = await db.from('platform_plan_versions').insert({
      plan_id: plan.id, version_number: 1, billing_interval: 'monthly', price: 1000,
      currency: 'INR', status: 'draft', effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id,
    }).select('id').single();
    if (versionError || !version) throw versionError ?? new Error('Plan version creation failed');
    const { data: features, error: featureError } = await db.from('platform_features').select('id, key, feature_type');
    if (featureError) throw featureError;
    const { error: entitlementError } = await db.from('platform_plan_entitlements').insert((features ?? []).map((f) => ({
      plan_version_id: version.id, feature_id: f.id,
      is_enabled: f.key === 'academic.enabled' || f.feature_type !== 'boolean',
      limit_value: f.feature_type === 'limit' ? 20 : null,
    })));
    if (entitlementError) throw entitlementError;
    const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (publishError) throw publishError;
    const { data: subscription, error: subscriptionError } = await db.rpc('service_activate_owner_subscription', {
      p_owner_auth_id: ownerAuthId, p_plan_version_id: version.id, p_payment_confirmed: true,
      p_payment_reference: `HOLIDAY-${suffix}`,
    });
    if (subscriptionError || !subscription) throw subscriptionError ?? new Error('Subscription activation failed');
    createdSubscriptionIds.push((subscription as { id: string }).id);
  };

  afterAll(async () => {
    const db = adminDb();
    if (createdHolidayIds.length) await db.from('academic_holidays').delete().in('id', createdHolidayIds);
    if (seededLectureIds.length) await db.from('academic_lectures').delete().in('id', seededLectureIds);
    if (seededBatchIds.length) await db.from('academic_batches').delete().in('id', seededBatchIds);
    if (seededProfessorIds.length) await db.from('institute_professors').delete().in('id', seededProfessorIds);
    if (seededCourseIds.length) await db.from('academic_courses').delete().in('id', seededCourseIds);
    if (createdSubscriptionIds.length) await db.from('platform_subscriptions')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', createdSubscriptionIds);
    if (createdInstituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstituteIds);
    if (createdAuthIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    if (createdPlanIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', createdPlanIds);
  }, 20_000);

  it('manages overlapping institute-wide and branch holidays while enforcing tenant access', async () => {
    const uid = randomUUID().slice(0, 8);
    const ownerA = await registerOwner(`holiday.a.${uid}@example.com`, `Holiday A ${uid}`);
    const ownerB = await registerOwner(`holiday.b.${uid}@example.com`, `Holiday B ${uid}`);
    await retireTrialForFixture(ownerA.authId);
    await activateAcademicSubscription(ownerA.authId, uid);

    const db = adminDb();
    const code = `H${uid.toUpperCase()}`;
    const { data: course, error: courseError } = await db.from('academic_courses').insert({
      institute_id: ownerA.instituteId, code, name: `Holiday test ${uid}`, base_fee: 0,
    }).select('id').single();
    if (courseError || !course) throw courseError ?? new Error('Course fixture failed');
    seededCourseIds.push(course.id);
    const { data: batch, error: batchError } = await db.from('academic_batches').insert({
      institute_id: ownerA.instituteId, branch_id: ownerA.mainBranchId, course_id: course.id,
      code: `B${uid.toUpperCase()}`, name: `Holiday batch ${uid}`, status: 'active',
    }).select('id').single();
    if (batchError || !batch) throw batchError ?? new Error('Batch fixture failed');
    seededBatchIds.push(batch.id);
    const { data: professor, error: professorError } = await db.from('institute_professors').insert({
      institute_id: ownerA.instituteId, member_id: ownerA.ownerMemberId,
      professor_code: `P${uid.toUpperCase()}`, status: 'active',
    }).select('id').single();
    if (professorError || !professor) throw professorError ?? new Error('Professor fixture failed');
    seededProfessorIds.push(professor.id);
    const lectureStart = '2030-12-24T09:00:00.000Z';
    const { data: lecture, error: lectureError } = await db.from('academic_lectures').insert({
      institute_id: ownerA.instituteId, batch_id: batch.id, professor_id: professor.id,
      starts_at: lectureStart, ends_at: '2030-12-24T10:00:00.000Z', status: 'scheduled',
    }).select('id, starts_at, status').single();
    if (lectureError || !lecture) throw lectureError ?? new Error('Lecture fixture failed');
    seededLectureIds.push(lecture.id);

    const urlA = `/v1/institutes/${ownerA.instituteId}/holidays`;
    const urlB = `/v1/institutes/${ownerB.instituteId}/holidays`;
    const authA = { Authorization: `Bearer ${ownerA.accessToken}` };
    const authB = { Authorization: `Bearer ${ownerB.accessToken}` };

    const { data: inactiveBranch, error: inactiveBranchError } = await db.from('institute_branches').insert({
      institute_id: ownerA.instituteId, code: `I${uid.toUpperCase()}`, name: `Inactive ${uid}`, status: 'inactive',
    }).select('id').single();
    if (inactiveBranchError || !inactiveBranch) throw inactiveBranchError ?? new Error('Inactive branch fixture failed');
    seededBranchIds.push(inactiveBranch.id);

    const inactivePayload = {
      branch_id: inactiveBranch.id, name: 'Inactive branch holiday', start_date: '2027-12-24', end_date: '2027-12-24',
    };
    await request(app).post(urlA).set(authA).send(inactivePayload).expect(409)
      .then((res) => expect(res.body.error.code).toBe('BRANCH_NOT_ACTIVE'));
    const { data: rejectedHoliday, error: rejectedHolidayError } = await userDb(ownerA.accessToken).rpc('manage_academic_holiday', {
      p_institute_id: ownerA.instituteId, p_action: 'create', p_holiday_id: null, p_payload: inactivePayload,
    });
    const unexpectedHoliday = rejectedHoliday as { id?: string } | null;
    if (unexpectedHoliday?.id) createdHolidayIds.push(unexpectedHoliday.id);
    expect(rejectedHoliday).toBeNull();
    expect(rejectedHolidayError?.message).toContain('BRANCH_NOT_ACTIVE');

    const activeHoliday = await request(app).post(urlA).set(authA).send({
      branch_id: ownerA.mainBranchId, name: 'Active branch holiday', start_date: '2027-12-24', end_date: '2027-12-24',
    }).expect(201);
    createdHolidayIds.push(activeHoliday.body.data.holiday.id as string);
    await request(app).patch(`${urlA}/${activeHoliday.body.data.holiday.id as string}`).set(authA).send({
      branch_id: inactiveBranch.id,
    }).expect(409).then((res) => expect(res.body.error.code).toBe('BRANCH_NOT_ACTIVE'));
    await request(app).delete(`${urlA}/${activeHoliday.body.data.holiday.id as string}`).set(authA).expect(204);

    await request(app).get(urlA).expect(401);
    await request(app).get(urlB).set(authA).expect(403);
    const instituteHoliday = await request(app).post(urlA).set(authA).send({
      branch_id: null, name: 'Winter break', description: 'All branches', start_date: '2027-12-20', end_date: '2027-12-31',
    }).expect(201);
    createdHolidayIds.push(instituteHoliday.body.data.holiday.id as string);
    const branchHoliday = await request(app).post(urlA).set(authA).send({
      branch_id: ownerA.mainBranchId, name: 'Local event', start_date: '2027-12-24', end_date: '2027-12-24',
    }).expect(201);
    createdHolidayIds.push(branchHoliday.body.data.holiday.id as string);
    expect(instituteHoliday.body.data.holiday.branch_id).toBeNull();
    expect(branchHoliday.body.data.holiday.branch_id).toBe(ownerA.mainBranchId);

    await request(app).post(urlA).set(authA).send({
      branch_id: ownerA.mainBranchId, name: 'Bad range', start_date: '2027-12-25', end_date: '2027-12-24',
    }).expect(400);
    const overlappingHoliday = await request(app).post(urlA).set(authA).send({
      branch_id: ownerA.mainBranchId, name: 'Overlap allowed', start_date: '2027-12-24', end_date: '2027-12-26',
    }).expect(201);
    createdHolidayIds.push(overlappingHoliday.body.data.holiday.id as string);

    await request(app).get(urlA).set(authA).query({ branch_id: ownerA.mainBranchId, from_date: '2027-12-24', to_date: '2027-12-24' })
      .expect(200).then((res) => expect(res.body.data.holidays).toHaveLength(3));
    await request(app).get(urlA).set(authA).query({ branch_id: ownerA.mainBranchId, limit: 1, offset: 1 })
      .expect(200).then((res) => {
        expect(res.body.data.holidays).toHaveLength(1);
        expect(res.body.pagination.total).toBe(3);
      });
    const holidayId = instituteHoliday.body.data.holiday.id as string;
    await request(app).get(`${urlA}/${holidayId}`).set(authA).expect(200);
    await request(app).get(`${urlB}/${holidayId}`).set(authB).expect(404);
    await request(app).patch(`${urlA}/${holidayId}`).set(authA).send({
      name: 'Must roll back', end_date: '2020-01-01',
    }).expect(400);
    await request(app).get(`${urlA}/${holidayId}`).set(authA).expect(200)
      .then((res) => expect(res.body.data.holiday.name).toBe('Winter break'));
    const concurrentUpdates = await Promise.all([
      request(app).patch(`${urlA}/${holidayId}`).set(authA).send({ name: 'Concurrent update A' }),
      request(app).patch(`${urlA}/${holidayId}`).set(authA).send({ name: 'Concurrent update B' }),
    ]);
    expect(concurrentUpdates.map((res) => res.status)).toEqual([200, 200]);
    await request(app).patch(`${urlA}/${holidayId}`).set(authA).send({ name: 'Updated winter break' }).expect(200)
      .then((res) => expect(res.body.data.holiday.name).toBe('Updated winter break'));
    await request(app).delete(`${urlA}/${holidayId}`).set(authA).expect(204);
    await request(app).get(`${urlA}/${holidayId}`).set(authA).expect(404);
    const { data: unchangedLecture, error: lectureCheckError } = await db.from('academic_lectures')
      .select('starts_at, status').eq('institute_id', ownerA.instituteId).eq('id', lecture.id).single();
    if (lectureCheckError) throw lectureCheckError;
    expect(new Date(unchangedLecture.starts_at).toISOString()).toBe(lectureStart);
    expect(unchangedLecture.status).toBe('scheduled');
  });
});
