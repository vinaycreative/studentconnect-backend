import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { DEFAULT_REMINDER_POLICIES } from '../src/modules/communication/settings/policy.js';
import { evaluateCommunicationEligibility } from '../src/modules/communication/settings/eligibility.service.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-27 default notification policies & effective settings', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwnerInstitute() {
    const email = `combe27-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Default', last_name: 'Owner', email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Default Policy ${randomUUID().slice(0, 8)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    return { ...refs, email, token, headers: bearer(token), base: `/v1/institutes/${refs.instituteId}` };
  }

  async function claimAndRun(
    eventType: string,
    instituteId: string,
    aggregateId: string,
    rpcName:
      | 'service_handle_student_lifecycle_notification'
      | 'service_handle_fee_communication_event'
      | 'service_handle_academic_communication_event'
      | 'service_handle_com_be22_owner_notification',
    forceReprocess = false,
  ) {
    const db = adminDb();
    const workerId = `combe27-test-${randomUUID()}`;
    const { data: ev, error: findErr } = await db.from('shared_outbox_events')
      .select('id,fencing_token')
      .eq('institute_id', instituteId)
      .eq('event_type', eventType)
      .eq('aggregate_id', aggregateId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    if (findErr || !ev) throw new Error(`Outbox event ${eventType} for ${aggregateId} not found`);

    const nextToken = ev.fencing_token + 1;
    const lockedUntil = new Date(Date.now() + 60_000).toISOString();
    let upd = db.from('shared_outbox_events')
      .update({
        status: 'processing',
        processed_at: null,
        locked_by: workerId,
        locked_until: lockedUntil,
        fencing_token: nextToken,
      })
      .eq('id', ev.id);
    if (!forceReprocess) upd = upd.eq('status', 'pending');
    const { error: lockErr } = await upd;
    if (lockErr) throw lockErr;

    const { data, error } = await db.rpc(rpcName, {
      p_event_id: ev.id,
      p_worker_id: workerId,
      p_fencing_token: nextToken,
    });
    if (error) throw error;
    expect(data).toBe(true);
    return ev.id;
  }

  let a: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let b: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let studentId: string;
  let enrollmentId: string;
  let feeAgreementId: string;

  beforeAll(async () => {
    a = await createOwnerInstitute();
    b = await createOwnerInstitute();
    const db = adminDb();

    const identifier = `SC${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const account = await db.from('student_auth').insert({
      login_code: identifier, status: 'active', password_hash: await argon2.hash('Student-password-123!'),
      email: `${identifier.toLowerCase()}@example.test`, email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError();

    const student = await db.from('students').insert({
      auth_id: account.data.id, institute_id: a.instituteId, first_name: 'Aarav',
      student_code: identifier, status: 'active', email: 'aarav@example.test',
    }).select('id').single().throwOnError();
    studentId = student.data.id;

    const course = await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C${randomUUID().slice(0, 6)}`, name: 'Default Course', base_fee: 1000,
    }).select('id').single().throwOnError();

    const enrollment = await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: studentId, course_id: course.data.id, branch_id: a.mainBranchId,
      enrollment_code: `E${randomUUID().slice(0, 6)}`, status: 'active', admitted_by: a.ownerMemberId,
      idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    enrollmentId = enrollment.data.id;

    const agreement = await db.from('student_fee_agreements').insert({
      institute_id: a.instituteId, enrollment_id: enrollmentId, base_amount: 1000,
      discount_amount: 0, scholarship_amount: 0, agreed_amount: 1000, currency: 'INR',
      agreed_by: a.ownerMemberId,
    }).select('id').single().throwOnError();
    feeAgreementId = agreement.data.id;
  }, 30000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('exposes effective default in-app policies without writing a settings row and keeps partial overrides separate', async () => {
    const db = adminDb();
    const res = await request(app).get(`${a.base}/communication/settings`).set(a.headers).expect(200);
    expect(res.body.data.version).toBe(0);
    expect(res.body.data.channels).toEqual({ in_app: true, email: false, sms: false, whatsapp: false });
    expect(res.body.data.events['enquiry.created']).toEqual({ enabled: true, recipients: ['member'], channels: ['in_app'] });
    expect(res.body.data.events['fees.payment_confirmed']).toEqual({ enabled: true, recipients: ['student'], channels: ['in_app'] });
    expect(res.body.data.events['attendance.absence_finalized']).toEqual({ enabled: true, recipients: ['student'], channels: ['in_app'] });
    expect(res.body.data.events['academic.holiday_changed']).toEqual({ enabled: true, recipients: ['student', 'member'], channels: ['in_app'] });
    expect(res.body.data.events['website.publication_changed']).toEqual({ enabled: true, recipients: ['member'], channels: ['in_app'] });
    expect(res.body.data.events['communication.purchase_confirmed']).toEqual({ enabled: true, recipients: ['member'], channels: ['in_app'] });
    expect(res.body.data.reminders).toEqual(DEFAULT_REMINDER_POLICIES);

    // GET must not create a communication_settings row.
    const rawBefore = await db.from('communication_settings').select('institute_id').eq('institute_id', a.instituteId).maybeSingle();
    expect(rawBefore.data).toBeNull();

    // PATCH quiet_hours on Institute B (no prior settings row) must NOT freeze default event policies into stored overrides.
    const bRes = await request(app).get(`${b.base}/communication/settings`).set(b.headers).expect(200);
    expect(bRes.body.data.version).toBe(0);
    const patched = await request(app).patch(`${b.base}/communication/settings`).set(b.headers)
      .send({ expected_version: 0, quiet_hours: { enabled: true, start: '21:00', end: '08:00' } }).expect(200);
    expect(patched.body.data.events['enquiry.created']).toEqual({ enabled: true, recipients: ['member'], channels: ['in_app'] });
    const rawAfter = await db.from('communication_settings').select('events').eq('institute_id', b.instituteId).single().throwOnError();
    expect(rawAfter.data.events).toEqual({});
  });

  it('delivers COM-BE-19, COM-BE-20, COM-BE-21, COM-BE-22 in-app notices by default with no settings row and is idempotent', async () => {
    const db = adminDb();
    // Confirm Institute A genuinely has zero communication_settings row.
    expect((await db.from('communication_settings').select('institute_id').eq('institute_id', a.instituteId).maybeSingle()).data).toBeNull();

    // COM-BE-19: admission confirmation (inserted in beforeAll) + assigned enquiry
    await claimAndRun('student.admission_confirmed', a.instituteId, enrollmentId, 'service_handle_student_lifecycle_notification');
    const enq = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Lead Student', phone: '+919876543210', source: 'walk_in',
      assigned_member_id: a.ownerMemberId, status: 'new',
    }).select('id').single().throwOnError();
    await claimAndRun('enquiry.created', a.instituteId, enq.data.id, 'service_handle_student_lifecycle_notification');
    // Reprocessing the same event must not duplicate.
    await claimAndRun('enquiry.created', a.instituteId, enq.data.id, 'service_handle_student_lifecycle_notification', true);

    const memberNotices = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('member_id', a.ownerMemberId).eq('notification_type', 'enquiry_created').throwOnError();
    expect(memberNotices.data).toHaveLength(1);

    // COM-BE-20: payment confirmation
    const payment = await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: feeAgreementId,
      payment_code: `PAY-${randomUUID().slice(0, 8)}`, amount: 500,
      payment_method: 'cash', status: 'recorded', payment_date: '2026-12-28',
      recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    await claimAndRun('fees.payment_confirmed', a.instituteId, payment.data.id, 'service_handle_fee_communication_event');

    // COM-BE-21: holiday change (was default-OFF before COM-BE-27!)
    const holiday = await db.from('academic_holidays').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, name: 'Founders Day',
      start_date: '2026-12-30', end_date: '2026-12-30', created_by: a.ownerMemberId,
    }).select('id').single().throwOnError();
    await claimAndRun('academic.holiday_changed', a.instituteId, holiday.data.id, 'service_handle_academic_communication_event');

    // COM-BE-22: website publication via real publish_website RPC (default-ON with no settings row)
    const { data: sub } = await db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).single().throwOnError();
    const { data: webFeat } = await db.from('platform_features').select('id').eq('key', 'website.enabled').single().throwOnError();
    let platformActorId = (await db.from('platform_auth').select('id').limit(1).maybeSingle()).data?.id;
    if (!platformActorId) {
      platformActorId = (await db.from('platform_auth').insert({
        email: `combe27-admin-${randomUUID()}@example.test`,
        password_hash: await argon2.hash('Admin-password-123!'),
        first_name: 'COM-BE-27 Test Admin',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError()).data.id;
    }
    await db.from('platform_subscription_overrides').insert({
      owner_auth_id: a.authId, subscription_id: sub.id, feature_id: webFeat.id,
      is_enabled: true, reason: 'COM-BE-27 test', created_by: platformActorId,
    }).throwOnError();
    const siteSlug = `combe27-${randomUUID().slice(0, 8)}`;
    const website = await db.from('institute_websites').insert({
      institute_id: a.instituteId, slug: siteSlug,
      status: 'draft', draft_config: {}, created_by: a.ownerMemberId, updated_by: a.ownerMemberId,
    }).select('id').single().throwOnError();
    const snapshot = (revision: number) => ({
      snapshot_schema_version: '1',
      website_identity: { id: website.data.id, slug: siteSlug },
      draft_revision: revision,
      template: 'modern',
      pages: [{ type: 'home', enabled: true }],
      content: { courses: [], faculty: [], branches: [], achievements: [], testimonials: [] },
      asset_references: [],
    });
    const pub1 = await db.rpc('publish_website', {
      p_website_id: website.data.id, p_expected_draft_revision: 1,
      p_snapshot: snapshot(1), p_actor_member_id: a.ownerMemberId,
    });
    if (pub1.error) throw pub1.error;
    await claimAndRun('website.publication_changed', a.instituteId, website.data.id, 'service_handle_com_be22_owner_notification');
    const webNotice = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('member_id', a.ownerMemberId).eq('notification_type', 'website.publication_changed').throwOnError();
    expect(webNotice.data).toHaveLength(1);

    const studentNotices = await db.from('institute_notifications').select('notification_type')
      .eq('institute_id', a.instituteId).eq('student_id', studentId).throwOnError();
    const types = new Set(studentNotices.data.map((n) => n.notification_type));
    expect(types.has('admission_confirmed')).toBe(true);
    expect(types.has('payment_confirmed')).toBe(true);
    expect(types.has('holiday_changed')).toBe(true);

    // Cross-tenant isolation: Institute B cannot read Institute A's notifications.
    const crossTenant = await request(app).get(`${a.base}/notifications`).set(b.headers);
    expect([403, 404]).toContain(crossTenant.status);

    // In-app delivery never writes communication credit ledger entries.
    const ledger = await db.from('communication_credit_ledger').select('id').eq('institute_id', a.instituteId).throwOnError();
    expect(ledger.data).toHaveLength(0);

    // Quiet hours do not defer in-app notifications.
    const quietCheck = await evaluateCommunicationEligibility({
      institute_id: a.instituteId, recipient_id: studentId, recipient_type: 'student',
      channel: 'in_app', purpose: { event: 'fees.payment_confirmed' },
    }, new Date('2026-01-01T16:30:00Z')); // 22:00 IST (inside default 21:00-08:00 quiet hours)
    expect(quietCheck).toEqual({ status: 'eligible', reason: 'ELIGIBLE' });
  });

  it('respects explicit institute, category, event, and personal opt-outs and supports re-enabling', async () => {
    const db = adminDb();

    // 1. Institute explicitly disables fees category -> payment notification suppressed.
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers)
      .send({ expected_version: 0, categories: { fees: false } }).expect(200);
    const suppressedPayment = await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: feeAgreementId,
      payment_code: `PAY-${randomUUID().slice(0, 8)}`, amount: 100,
      payment_method: 'cash', status: 'recorded', payment_date: '2026-12-28',
      recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    await claimAndRun('fees.payment_confirmed', a.instituteId, suppressedPayment.data.id, 'service_handle_fee_communication_event');
    const suppressedRow = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('event_key', `payment_confirmed:${suppressedPayment.data.id}`).throwOnError();
    expect(suppressedRow.data).toHaveLength(0);

    // 2. Re-enable fees category, then student disables fees category in personal preferences -> suppressed.
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers)
      .send({ expected_version: 1, categories: { fees: true } }).expect(200);
    await db.from('students').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { fees: false } } },
    }).eq('id', studentId).throwOnError();
    const prefPayment = await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: feeAgreementId,
      payment_code: `PAY-${randomUUID().slice(0, 8)}`, amount: 50,
      payment_method: 'cash', status: 'recorded', payment_date: '2026-12-28',
      recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    await claimAndRun('fees.payment_confirmed', a.instituteId, prefPayment.data.id, 'service_handle_fee_communication_event');
    const prefSuppressedRow = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('event_key', `payment_confirmed:${prefPayment.data.id}`).throwOnError();
    expect(prefSuppressedRow.data).toHaveLength(0);

    // 3. Student re-enables fees category -> notification delivered.
    await db.from('students').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { fees: true } } },
    }).eq('id', studentId).throwOnError();
    const reenabledPayment = await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: feeAgreementId,
      payment_code: `PAY-${randomUUID().slice(0, 8)}`, amount: 25,
      payment_method: 'cash', status: 'recorded', payment_date: '2026-12-28',
      recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    await claimAndRun('fees.payment_confirmed', a.instituteId, reenabledPayment.data.id, 'service_handle_fee_communication_event');
    const reenabledRow = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('event_key', `payment_confirmed:${reenabledPayment.data.id}`).throwOnError();
    expect(reenabledRow.data).toHaveLength(1);

    // 3b. Owner disables website category in personal preferences -> COM-BE-22 publication notice suppressed.
    const site = await db.from('institute_websites').select('id,slug,draft_revision').eq('institute_id', a.instituteId).single().throwOnError();
    await db.from('institute_members').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { website: false } } },
    }).eq('id', a.ownerMemberId).throwOnError();
    await db.from('institute_websites').update({ draft_revision: site.data.draft_revision + 1 }).eq('id', site.data.id).throwOnError();
    const nextDraftRev = site.data.draft_revision + 1;
    const pub2 = await db.rpc('publish_website', {
      p_website_id: site.data.id, p_expected_draft_revision: nextDraftRev,
      p_snapshot: {
        snapshot_schema_version: '1',
        website_identity: { id: site.data.id, slug: site.data.slug },
        draft_revision: nextDraftRev,
        template: 'modern',
        pages: [{ type: 'home', enabled: true }],
        content: { courses: [], faculty: [], branches: [], achievements: [], testimonials: [] },
        asset_references: [],
      },
      p_actor_member_id: a.ownerMemberId,
    });
    if (pub2.error) throw pub2.error;
    await claimAndRun('website.publication_changed', a.instituteId, site.data.id, 'service_handle_com_be22_owner_notification');
    const suppressedWeb = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('event_key', `website_published:${site.data.id}:2`).throwOnError();
    expect(suppressedWeb.data).toHaveLength(0);
    await db.from('institute_members').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { website: true } } },
    }).eq('id', a.ownerMemberId).throwOnError();

    // 4. Institute explicitly disables enquiry.created + member disables enquiry category -> suppressed.
    await request(app).patch(`${a.base}/communication/events`).set(a.headers)
      .send({ expected_version: 2, events: { 'enquiry.created': { enabled: false, recipients: ['member'], channels: ['in_app'] } } }).expect(200);
    const disabledEnq = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Suppressed Lead', phone: '+919876543211', source: 'walk_in',
      assigned_member_id: a.ownerMemberId, status: 'new',
    }).select('id').single().throwOnError();
    await claimAndRun('enquiry.created', a.instituteId, disabledEnq.data.id, 'service_handle_student_lifecycle_notification');
    const disabledEnqNotice = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('event_key', `enquiry.created:${disabledEnq.data.id}`).throwOnError();
    expect(disabledEnqNotice.data).toHaveLength(0);

    // 5. Re-enable enquiry.created, disable in_app globally -> still suppressed.
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers)
      .send({
        expected_version: 3,
        channels: { in_app: false },
        events: { 'enquiry.created': { enabled: true, recipients: ['member'], channels: ['in_app'] } },
      }).expect(200);
    const chDisabledEnq = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Channel Disabled Lead', phone: '+919876543212', source: 'walk_in',
      assigned_member_id: a.ownerMemberId, status: 'new',
    }).select('id').single().throwOnError();
    await claimAndRun('enquiry.created', a.instituteId, chDisabledEnq.data.id, 'service_handle_student_lifecycle_notification');
    const chDisabledNotice = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('event_key', `enquiry.created:${chDisabledEnq.data.id}`).throwOnError();
    expect(chDisabledNotice.data).toHaveLength(0);
  });
});
