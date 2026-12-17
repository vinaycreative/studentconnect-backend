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
    await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('Authorization', `Bearer ${token}`).send({}).expect(200);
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
      is_enabled: feature.key === 'academic.enabled' || feature.feature_type !== 'boolean',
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
    if (createdCardIds.length) await db.from('student_id_cards').delete().in('id', createdCardIds);
    if (createdEnrollmentIds.length) await db.from('student_enrollments').delete().in('id', createdEnrollmentIds);
    if (createdStudentIds.length) await db.from('students').delete().in('id', createdStudentIds);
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
    const { data: enrollment, error: enrollmentError } = await db.from('student_enrollments').insert({
      institute_id: owner.instituteId, student_id: student.id, course_id: course.id,
      branch_id: owner.mainBranchId, enrollment_code: `E${suffix.toUpperCase()}`,
      admission_date: new Date().toISOString().slice(0, 10), status: 'active',
      admitted_by: owner.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single();
    if (enrollmentError || !enrollment) throw enrollmentError ?? new Error('Enrollment creation failed');
    createdEnrollmentIds.push(enrollment.id);
    const issued = await request(app).post(`${base}/student-id-cards/issue`).set(auth)
      .send({ cards: [{ student_id: student.id, external_identifier: `RECEPTION-${suffix}` }] }).expect(201);
    const card = issued.body.data.cards[0].card as { id: string; card_token: string };
    createdCardIds.push(card.id);

    const { data: attendanceBranch, error: attendanceBranchError } = await db.from('institute_branches').insert({
      institute_id: owner.instituteId, code: `TMP-${suffix.toUpperCase()}`, name: `Temporary ${suffix}`,
      status: 'active', is_default: false,
    }).select('id').single();
    if (attendanceBranchError || !attendanceBranch) throw attendanceBranchError ?? new Error('Attendance branch creation failed');
    createdBranchIds.push(attendanceBranch.id);
    const checkInBody = { branch_id: attendanceBranch.id, card_token: card.card_token };
    const concurrent = await Promise.all([
      request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody),
      request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody),
    ]);
    expect(concurrent.map((response) => response.status).sort()).toEqual([201, 409]);
    const openVisit = concurrent.find((response) => response.status === 201)?.body.data.visit as { id: string; status: string; source: string; attendance_date: string };
    createdVisitIds.push(openVisit.id);
    expect(openVisit.status).toBe('open');
    expect(openVisit.source).toBe('card_scan');
    expect(openVisit.attendance_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const onPremisesResponse = await request(app).get(`${base}/attendance/on-premises`).set(auth);
    expect(onPremisesResponse.status, JSON.stringify(onPremisesResponse.body)).toBe(200);
    const onPremises = onPremisesResponse;
    expect(onPremises.body.data.visits).toHaveLength(1);
    const { error: deactivateBranchError } = await db.from('institute_branches')
      .update({ status: 'inactive' }).eq('institute_id', owner.instituteId).eq('id', attendanceBranch.id);
    if (deactivateBranchError) throw deactivateBranchError;
    const checkOut = await request(app).post(`${base}/attendance/check-out`).set(auth).send(checkInBody).expect(200);
    expect(checkOut.body.data.visit.status).toBe('closed');
    expect(checkOut.body.data.visit.checked_out_at).toBeTruthy();
    const { error: reactivateBranchError } = await db.from('institute_branches')
      .update({ status: 'active' }).eq('institute_id', owner.instituteId).eq('id', attendanceBranch.id);
    if (reactivateBranchError) throw reactivateBranchError;
    await request(app).post(`${base}/attendance/check-out`).set(auth).send(checkInBody).expect(409);
    await request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody).expect(201)
      .then((response) => createdVisitIds.push(response.body.data.visit.id as string));
    const activeVisit = await request(app).get(`${base}/attendance/on-premises`).set(auth).expect(200);
    expect(activeVisit.body.data.visits).toHaveLength(1);
    await request(app).post(`${base}/attendance/check-out`).set(auth).send(checkInBody).expect(200);

    const pastIn = new Date(Date.now() - 3_600_000).toISOString();
    const pastOut = new Date(Date.now() - 1_800_000).toISOString();
    const manual = await request(app).post(`${base}/attendance/manual`).set(auth).send({
      branch_id: owner.mainBranchId, student_id: student.id, checked_in_at: pastIn,
      checked_out_at: pastOut, reason: 'Paper register entry',
    }).expect(201);
    const manualVisit = manual.body.data.visit as { id: string; status: string };
    createdVisitIds.push(manualVisit.id);
    expect(manualVisit.status).toBe('closed');
    await request(app).patch(`${base}/attendance/visits/${manualVisit.id}/correction`).set(auth)
      .send({ checked_in_at: new Date(Date.now() - 3_300_000).toISOString(), reason: 'Corrected entry time' }).expect(200);
    const events = await request(app).get(`${base}/attendance/visits/${manualVisit.id}/events`).set(auth).expect(200);
    expect(events.body.data.events.map((event: { event_type: string }) => event.event_type)).toEqual(['manually_recorded', 'corrected']);
    await request(app).patch(`${base}/attendance/visits/${manualVisit.id}/correction`).set(auth)
      .send({ void: true, reason: 'Duplicate paper entry' }).expect(200);

    const cardReplacement = await request(app).post(`${base}/student-id-cards/${card.id}/replace`).set(auth)
      .send({ external_identifier: `NEW-RECEPTION-${suffix}` }).expect(201);
    createdCardIds.push(cardReplacement.body.data.card.card.id as string);
    const dayVisits = await request(app).get(`${base}/attendance/visits`)
      .query({ attendance_date: openVisit.attendance_date, branch_id: attendanceBranch.id }).set(auth).expect(200);
    expect(dayVisits.body.data.visits.some((visit: { visit: { id: string } }) => visit.visit.id === openVisit.id)).toBe(true);
    const studentHistory = await request(app).get(`${base}/attendance/students/${student.id}/visits`).set(auth).expect(200);
    expect(studentHistory.body.data.visits.length).toBeGreaterThanOrEqual(2);
    const crossTenant = await request(app).get(`${base}/attendance/on-premises`).set(otherAuth);
    expect([403, 404]).toContain(crossTenant.status);
    await request(app).post(`${base}/attendance/check-in`).set(auth).send(checkInBody).expect(404);
    await request(app).post(`${base}/attendance/check-in`).send(checkInBody).expect(401);
  }, 30_000);
});
