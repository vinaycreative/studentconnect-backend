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

describeLive('Student ID card management API (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];
  const createdCardIds: string[] = [];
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
      first_name: 'Card', last_name: 'Owner', email, phone: randPhone(), institute_name: instituteName, city: 'Pune', state: 'MH',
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

  const activateSubscription = async (ownerAuthId: string, suffix: string) => {
    await retireTrialForFixture(ownerAuthId);
    const db = adminDb();
    const { data: plan, error: planError } = await db.from('platform_plans').insert({
      code: `cards-${suffix}`, name: `Cards ${suffix}`, status: 'active',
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
      plan_version_id: version.id,
      feature_id: feature.id,
      is_enabled: true,
      limit_value: feature.feature_type === 'limit' ? 500 : null,
    })));
    if (entitlementError) throw entitlementError;
    const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (publishError) throw publishError;
    const { data: subscription, error: subscriptionError } = await db.rpc('service_activate_owner_subscription', {
      p_owner_auth_id: ownerAuthId, p_plan_version_id: version.id, p_payment_confirmed: true,
      p_payment_reference: `CARD-${suffix}`,
    });
    if (subscriptionError || !subscription) throw subscriptionError ?? new Error('Subscription activation failed');
    createdSubscriptionIds.push((subscription as { id: string }).id);
  };

  const createStudent = async (instituteId: string, token: string, suffix: string) => {
    const response = await request(app).post(`/v1/institutes/${instituteId}/students`).set('Authorization', `Bearer ${token}`).send({
      first_name: `Student ${suffix}`, last_name: 'Card', photo_url: `https://cdn.example.com/${suffix}.png`,
    }).expect(201);
    return response.body.data.student as { id: string; student_code: string };
  };

  afterAll(async () => {
    const db = adminDb();
    if (createdCardIds.length) await db.from('student_id_cards').delete().in('id', createdCardIds);
    if (createdSubscriptionIds.length) await db.from('platform_subscriptions')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', createdSubscriptionIds);
    if (createdInstituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstituteIds);
    if (createdAuthIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    if (createdPlanIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', createdPlanIds);
  }, 20_000);

  it('issues, resolves, replaces, revokes and bulk issues cards with tenant and lifecycle protections', async () => {
    const suffix = randomUUID().slice(0, 8);
    const ownerA = await registerOwner(`idcard.a.${suffix}@example.com`, `ID Cards A ${suffix}`);
    const ownerB = await registerOwner(`idcard.b.${suffix}@example.com`, `ID Cards B ${suffix}`);
    await activateSubscription(ownerA.authId, `a-${suffix}`);
    await activateSubscription(ownerB.authId, `b-${suffix}`);
    const authA = { Authorization: `Bearer ${ownerA.token}` };
    const authB = { Authorization: `Bearer ${ownerB.token}` };
    const baseA = `/v1/institutes/${ownerA.instituteId}`;
    const baseB = `/v1/institutes/${ownerB.instituteId}`;
    await request(app).patch(baseA).set(authA).send({ branding: { logo_url: 'https://cdn.example.com/institute.png' } }).expect(200);

    const studentA = await createStudent(ownerA.instituteId, ownerA.token, `a-${suffix}`);
    const studentB = await createStudent(ownerA.instituteId, ownerA.token, `b-${suffix}`);
    const studentC = await createStudent(ownerA.instituteId, ownerA.token, `c-${suffix}`);
    const generated = await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({
      cards: [{ student_id: studentA.id }],
    }).expect(201);
    const initialCard = generated.body.data.cards[0] as { card: { id: string; card_token: string; source: string }; student: { student_code: string; photo_url: string }; institute: { logo_url: string } };
    createdCardIds.push(initialCard.card.id);
    expect(initialCard.card.card_token).toMatch(/^SC-[A-F0-9]{32}$/);
    expect(initialCard.card.source).toBe('studentconnect');
    expect(initialCard.student.student_code).toBe(studentA.student_code);
    expect(initialCard.student.photo_url).toContain('a-');
    expect(initialCard.institute.logo_url).toBe('https://cdn.example.com/institute.png');

    await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({ cards: [{ student_id: studentA.id }] })
      .expect(409).then((response) => expect(response.body.error.code).toBe('CARD_ALREADY_ACTIVE'));
    await request(app).post(`${baseA}/student-id-cards/resolve`).set(authA).send({ card_token: initialCard.card.card_token })
      .expect(200).then((response) => expect(response.body.data.student.student_id).toBe(studentA.id));
    await request(app).post(`${baseB}/student-id-cards/resolve`).set(authB).send({ card_token: initialCard.card.card_token }).expect(404);
    await request(app).post(`${baseA}/student-id-cards/resolve`).set(authA).send({ card_token: initialCard.card.card_token.toLowerCase() }).expect(404);

    const external = await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({
      cards: [{ student_id: studentB.id, external_identifier: `SCHOOL-${suffix}` }],
    }).expect(201);
    const externalCard = external.body.data.cards[0] as { card: { id: string; card_token: string; source: string } };
    createdCardIds.push(externalCard.card.id);
    expect(externalCard.card.card_token).toBe(`SCHOOL-${suffix}`);
    expect(externalCard.card.source).toBe('external');

    const concurrentIssue = await Promise.all([
      request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({ cards: [{ student_id: studentC.id }] }),
      request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({ cards: [{ student_id: studentC.id }] }),
    ]);
    expect(concurrentIssue.map((response) => response.status).sort()).toEqual([201, 409]);
    const studentCCards = await request(app).get(`${baseA}/students/${studentC.id}/id-cards`).set(authA).expect(200);
    const studentCCard = studentCCards.body.data.cards[0].card as { id: string };
    createdCardIds.push(studentCCard.id);

    const bulk = await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({
      cards: [{ student_id: studentA.id }, { student_id: studentB.id }],
    });
    expect(bulk.status).toBe(409);
    const failedBulkStudent = await createStudent(ownerA.instituteId, ownerA.token, `rollback-${suffix}`);
    const validBulk = await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({
      cards: [{ student_id: failedBulkStudent.id }, { student_id: studentC.id }],
    });
    expect(validBulk.status).toBe(409);
    await request(app).get(`${baseA}/students/${failedBulkStudent.id}/id-cards`).set(authA).expect(200)
      .then((response) => expect(response.body.data.cards).toHaveLength(0));
    const bulkStudentA = await createStudent(ownerA.instituteId, ownerA.token, `bulk-a-${suffix}`);
    const bulkStudentB = await createStudent(ownerA.instituteId, ownerA.token, `bulk-b-${suffix}`);
    const successfulBulk = await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({
      cards: [{ student_id: bulkStudentA.id }, { student_id: bulkStudentB.id, external_identifier: `BULK-${suffix}` }],
    }).expect(201);
    const successfulBulkCards = successfulBulk.body.data.cards as Array<{ card: { id: string } }>;
    expect(successfulBulkCards).toHaveLength(2);
    createdCardIds.push(...successfulBulkCards.map((item) => item.card.id));

    const replaced = await request(app).post(`${baseA}/student-id-cards/${initialCard.card.id}/replace`).set(authA).send({
      external_identifier: `REPLACEMENT-${suffix}`,
    }).expect(201);
    const replacementCard = replaced.body.data.card as { card: { id: string; card_token: string; source: string } };
    createdCardIds.push(replacementCard.card.id);
    expect(replacementCard.card.card_token).toBe(`REPLACEMENT-${suffix}`);
    expect(replacementCard.card.source).toBe('external');
    await request(app).post(`${baseA}/student-id-cards/resolve`).set(authA).send({ card_token: initialCard.card.card_token }).expect(404);
    await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({
      cards: [{ student_id: failedBulkStudent.id, external_identifier: initialCard.card.card_token }],
    }).expect(409).then((response) => expect(response.body.error.code).toBe('CARD_IDENTIFIER_IN_USE'));
    const history = await request(app).get(`${baseA}/students/${studentA.id}/id-cards`).set(authA).expect(200);
    expect(history.body.data.cards).toHaveLength(2);
    expect(history.body.data.cards.find((item: { card: { id: string } }) => item.card.id === initialCard.card.id).card.card_token).toBeNull();

    await request(app).post(`${baseA}/student-id-cards/${replacementCard.card.id}/revoke`).set(authA).send({ reason: 'Lost card' }).expect(200);
    await request(app).post(`${baseA}/student-id-cards/resolve`).set(authA).send({ card_token: `REPLACEMENT-${suffix}` }).expect(404);

    const concurrentReplacement = await Promise.all([
      request(app).post(`${baseA}/student-id-cards/${externalCard.card.id}/replace`).set(authA).send({ external_identifier: `RACE-A-${suffix}` }),
      request(app).post(`${baseA}/student-id-cards/${externalCard.card.id}/replace`).set(authA).send({ external_identifier: `RACE-B-${suffix}` }),
    ]);
    expect(concurrentReplacement.map((response) => response.status).sort()).toEqual([201, 409]);
    const winningReplacement = concurrentReplacement.find((response) => response.status === 201)?.body.data.card as { card: { id: string } };
    createdCardIds.push(winningReplacement.card.id);
    await request(app).post(`${baseA}/student-id-cards/resolve`).set(authA).send({ card_token: `SCHOOL-${suffix}` }).expect(404);

    const inactiveStudent = await createStudent(ownerA.instituteId, ownerA.token, `inactive-${suffix}`);
    const inactiveCard = await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({ cards: [{ student_id: inactiveStudent.id }] }).expect(201);
    const inactiveCardId = (inactiveCard.body.data.cards[0] as { card: { id: string; card_token: string } }).card;
    createdCardIds.push(inactiveCardId.id);
    await request(app).patch(`${baseA}/students/${inactiveStudent.id}`).set(authA).send({ status: 'inactive' }).expect(200);
    await request(app).post(`${baseA}/student-id-cards/resolve`).set(authA).send({ card_token: inactiveCardId.card_token }).expect(404);

    const archivedStudent = await createStudent(ownerA.instituteId, ownerA.token, `archived-${suffix}`);
    const archivedIssue = await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({ cards: [{ student_id: archivedStudent.id }] }).expect(201);
    const archivedCard = (archivedIssue.body.data.cards[0] as { card: { id: string; card_token: string } }).card;
    createdCardIds.push(archivedCard.id);
    await request(app).patch(`${baseA}/students/${archivedStudent.id}`).set(authA).send({ status: 'archived' }).expect(200);
    await request(app).post(`${baseA}/student-id-cards/resolve`).set(authA).send({ card_token: archivedCard.card_token }).expect(404);
    await request(app).get(`${baseA}/students/${archivedStudent.id}/id-cards`).set(authA).expect(200)
      .then((response) => expect(response.body.data.cards[0].card.status).toBe('revoked'));

    await request(app).post(`${baseA}/student-id-cards/issue`).set(authA).send({ cards: [{ student_id: studentC.id }, { student_id: randomUUID() }] }).expect(404);
    await request(app).get(`${baseB}/students/${studentA.id}/id-cards`).set(authB).expect(404);
    await request(app).post(`${baseA}/student-id-cards/resolve`).send({ card_token: 'unauthenticated' }).expect(401);
  }, 30_000);
});
