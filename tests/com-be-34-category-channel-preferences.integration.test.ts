import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { evaluateCommunicationEligibility } from '../src/modules/communication/settings/eligibility.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

const CANONICAL_CATEGORIES = [
  'announcement', 'enquiry', 'student', 'fees', 'attendance',
  'academic', 'exam', 'website', 'communication',
] as const;

describeLive('COM-BE-34 category-based communication & channel preferences', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createActiveOwner(slugPrefix: string) {
    const email = `${slugPrefix}-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Cat', last_name: 'Owner', email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: `Cat ${slugPrefix} ${randomUUID().slice(0, 6)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' })
      .expect(200);
    const token = activation.body.data.access_token as string;
    const base = `/v1/institutes/${refs.instituteId}`;
    return { ...refs, token, base, headers: bearer(token), email };
  }

  async function claimAndProcess(eventId: string, handler: string) {
    const db = adminDb();
    const workerId = `com-be-34-${randomUUID().slice(0, 8)}`;
    const { data: ev, error } = await db.from('shared_outbox_events')
      .select('id,status,fencing_token')
      .eq('id', eventId).single();
    if (error) throw error;
    if (ev.status === 'processed') return 'already_processed';
    const nextToken = (ev.fencing_token ?? 0) + 1;
    await db.from('shared_outbox_events').update({
      status: 'processing',
      locked_by: workerId,
      locked_until: new Date(Date.now() + 60_000).toISOString(),
      fencing_token: nextToken,
    }).eq('id', eventId).throwOnError();
    const rpcRes = await db.rpc(handler as 'service_handle_student_lifecycle_notification', {
      p_event_id: eventId, p_worker_id: workerId, p_fencing_token: nextToken,
    });
    if (rpcRes.error) throw rpcRes.error;
    return 'processed';
  }

  let instA: Awaited<ReturnType<typeof createActiveOwner>>;
  let instB: Awaited<ReturnType<typeof createActiveOwner>>;
  let branchId: string;
  let studentId: string;
  let enrollmentId: string;
  let agreementId: string;
  let installmentId: string;

  beforeAll(async () => {
    instA = await createActiveOwner('alpha');
    instB = await createActiveOwner('beta');
    const db = adminDb();

    const { data: branch } = await db.from('institute_branches')
      .select('id').eq('institute_id', instA.instituteId).limit(1).single().throwOnError();
    branchId = branch.id;

    const { data: course } = await db.from('academic_courses').insert({
      institute_id: instA.instituteId, code: `C-${randomUUID().slice(0, 6)}`, name: 'Physics',
      status: 'active', base_fee: 10000,
    }).select('id').single().throwOnError();

    const studentCode = 'SC' + randomUUID().replaceAll('-', '').slice(0, 12);
    const { data: stuAuth } = await db.from('student_auth').insert({
      login_code: studentCode, status: 'active',
      password_hash: await argon2.hash('StudentPass123!'),
      email: `${studentCode.toLowerCase()}@example.test`,
      email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError();

    const { data: student } = await db.from('students').insert({
      auth_id: stuAuth.id, institute_id: instA.instituteId,
      first_name: 'Aarav', last_name: 'Mehta', student_code: studentCode,
      email: `${studentCode.toLowerCase()}@example.test`,
      status: 'active',
    }).select('id').single().throwOnError();
    studentId = student.id;

    const { data: enrollment } = await db.from('student_enrollments').insert({
      institute_id: instA.instituteId, student_id: studentId,
      course_id: course.id, branch_id: branchId,
      enrollment_code: `ENR-${randomUUID().slice(0, 6)}`,
      admitted_by: instA.ownerMemberId,
      idempotency_key: randomUUID(),
      admission_date: '2026-01-01',
      status: 'active',
    }).select('id').single().throwOnError();
    enrollmentId = enrollment.id;

    const { data: agreement } = await db.from('student_fee_agreements').insert({
      institute_id: instA.instituteId, enrollment_id: enrollmentId,
      base_amount: 10000, agreed_amount: 10000, currency: 'INR', agreed_by: instA.ownerMemberId,
    }).select('id').single().throwOnError();
    agreementId = agreement.id;

    const today = new Date().toISOString().slice(0, 10);
    const { data: inst } = await db.from('student_fee_installments').insert({
      institute_id: instA.instituteId, fee_agreement_id: agreementId,
      installment_number: 1, amount: 5000, due_date: today, created_by: instA.ownerMemberId,
    }).select('id').single().throwOnError();
    installmentId = inst.id;
  }, 20000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('returns default category_channels without creating a DB row and isolates tenants', async () => {
    const db = adminDb();
    const res = await request(app).get(`${instA.base}/communication/settings`).set(instA.headers).expect(200);
    expect(res.body.data.version).toBe(0);
    for (const cat of CANONICAL_CATEGORIES) {
      expect(res.body.data.categories[cat]).toBe(true);
      expect(res.body.data.category_channels[cat]).toEqual({
        in_app: true, email: false, sms: false, whatsapp: false,
      });
    }
    expect(res.body.data.overrides).toEqual({ category_channels: {}, events: {}, reminders: {} });

    const { data: row } = await db.from('communication_settings')
      .select('institute_id').eq('institute_id', instA.instituteId).maybeSingle();
    expect(row).toBeNull();

    // Cross-tenant access denied.
    await request(app).get(`${instA.base}/communication/settings`).set(instB.headers).expect(403);
    await request(app).patch(`${instA.base}/communication/settings`).set(instB.headers)
      .send({ expected_version: 0, category_channels: { enquiry: { in_app: false } } }).expect(403);
  });

  it('enforces category_channels.in_app across SQL handlers and reminder RPCs without replaying history', async () => {
    const db = adminDb();

    // 1. Disable enquiry in_app via category_channels while adding an explicit enquiry.created override.
    //    Event override MUST NOT bypass category_channels.enquiry.in_app = false.
    const patch1 = await request(app).patch(`${instA.base}/communication/settings`).set(instA.headers)
      .send({
        expected_version: 0,
        category_channels: { enquiry: { in_app: false } },
        events: { 'enquiry.created': { enabled: true, recipients: ['member'], channels: ['in_app'] } },
      }).expect(200);
    expect(patch1.body.data.version).toBe(1);
    expect(patch1.body.data.category_channels.enquiry.in_app).toBe(false);
    expect(patch1.body.data.category_channels.fees.in_app).toBe(true);
    expect(patch1.body.data.overrides.category_channels).toEqual({ enquiry: { in_app: false } });

    // Stale expected_version returns 409.
    await request(app).patch(`${instA.base}/communication/settings`).set(instA.headers)
      .send({ expected_version: 0, category_channels: { fees: { in_app: false } } }).expect(409);

    // 2. Create website enquiry -> suppressed because category_channels.enquiry.in_app = false.
    const { data: enq1 } = await db.from('student_enquiries').insert({
      institute_id: instA.instituteId, branch_id: branchId,
      enquiry_code: `ENQ-${randomUUID().slice(0, 6)}`,
      student_name: 'Suppressed Enquiry', phone: '+919876543210',
      source: 'website', status: 'new',
    }).select('id').single().throwOnError();

    const { data: ev1 } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId).eq('event_type', 'enquiry.created')
      .eq('aggregate_id', enq1.id).single().throwOnError();
    await claimAndProcess(ev1.id, 'service_handle_student_lifecycle_notification');

    const { data: notif1 } = await db.from('institute_notifications')
      .select('id').eq('institute_id', instA.instituteId).eq('event_key', `enquiry.created:${enq1.id}`);
    expect(notif1).toEqual([]);

    // 3. Meanwhile fees payment notification STILL delivers (independent category).
    const { data: pay } = await db.from('student_fee_payments').insert({
      institute_id: instA.instituteId, fee_agreement_id: agreementId, branch_id: branchId,
      payment_code: `PAY-${randomUUID().slice(0, 6)}`,
      amount: 1000, payment_date: new Date().toISOString().slice(0, 10),
      payment_method: 'cash', status: 'recorded',
      recorded_by: instA.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    const { data: payEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId).eq('event_type', 'fees.payment_confirmed')
      .eq('aggregate_id', pay.id).single().throwOnError();
    await claimAndProcess(payEv.id, 'service_handle_fee_communication_event');
    const { data: payNotif } = await db.from('institute_notifications')
      .select('id').eq('institute_id', instA.instituteId).eq('student_id', studentId)
      .eq('event_key', `payment_confirmed:${pay.id}`);
    expect(payNotif?.length).toBe(1);

    // 4. Disable category_channels.fees.in_app = false -> fee reminder candidates exclude installment.
    await request(app).patch(`${instA.base}/communication/settings`).set(instA.headers)
      .send({ expected_version: 1, category_channels: { fees: { in_app: false } } }).expect(200);
    const { data: feeCands } = await db.rpc('service_list_fee_installment_reminder_candidates', {
      p_category: 'fee_upcoming', p_batch_size: 200,
    });
    expect((feeCands ?? []).some((r) => r.installment_id === installmentId)).toBe(false);

    // 5. Reset enquiry.in_app (null) and event override (null) -> new enquiry delivers; suppressed one is NOT replayed.
    const patch3 = await request(app).patch(`${instA.base}/communication/settings`).set(instA.headers)
      .send({
        expected_version: 2,
        category_channels: { enquiry: { in_app: null } },
        events: { 'enquiry.created': null },
      }).expect(200);
    expect(patch3.body.data.category_channels.enquiry.in_app).toBe(true);
    expect(patch3.body.data.overrides.category_channels.enquiry).toBeUndefined();
    expect(patch3.body.data.overrides.events['enquiry.created']).toBeUndefined();
    // Unrelated fees override is preserved.
    expect(patch3.body.data.overrides.category_channels.fees).toEqual({ in_app: false });

    const { data: enq2 } = await db.from('student_enquiries').insert({
      institute_id: instA.instituteId, branch_id: branchId,
      enquiry_code: `ENQ-${randomUUID().slice(0, 6)}`,
      student_name: 'Delivered Enquiry', phone: '+919876543211',
      source: 'website', status: 'new',
    }).select('id').single().throwOnError();
    const { data: ev2 } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId).eq('event_type', 'enquiry.created')
      .eq('aggregate_id', enq2.id).single().throwOnError();
    await claimAndProcess(ev2.id, 'service_handle_student_lifecycle_notification');

    const { data: notif2 } = await db.from('institute_notifications')
      .select('id,member_id').eq('institute_id', instA.instituteId).eq('event_key', `enquiry.created:${enq2.id}`);
    expect(notif2?.length).toBeGreaterThanOrEqual(1);

    // Previously suppressed enquiry was NOT replayed.
    const { data: notif1After } = await db.from('institute_notifications')
      .select('id').eq('institute_id', instA.instituteId).eq('event_key', `enquiry.created:${enq1.id}`);
    expect(notif1After).toEqual([]);
  });

  it('prevents category external flags from bypassing global channel disables or consent', async () => {
    const db = adminDb();
    const cur = await request(app).get(`${instA.base}/communication/settings`).set(instA.headers).expect(200);
    // Enable category_channels.fees.email = true while global channels.email stays false.
    const res = await request(app).patch(`${instA.base}/communication/settings`).set(instA.headers)
      .send({ expected_version: cur.body.data.version, category_channels: { fees: { email: true } } }).expect(200);
    expect(res.body.data.channels.email).toBe(false);
    expect(res.body.data.category_channels.fees.email).toBe(false);
    expect(res.body.data.overrides.category_channels.fees.email).toBe(true);

    // Quiet hours never block eligible in_app (using enquiry category which is enabled).
    expect(await evaluateCommunicationEligibility({
      institute_id: instA.instituteId, recipient_id: instA.ownerMemberId,
      recipient_type: 'member', channel: 'in_app', purpose: { category: 'enquiry' },
    }, new Date('2026-01-01T16:30:00Z'))).toMatchObject({ status: 'eligible', reason: 'ELIGIBLE' });

    // Email stays blocked by global channel disable even though category override is true.
    expect(await evaluateCommunicationEligibility({
      institute_id: instA.instituteId, recipient_id: studentId,
      recipient_type: 'student', channel: 'email', purpose: { category: 'fees' },
    })).toMatchObject({ status: 'suppressed', reason: 'CHANNEL_DISABLED' });

    // Zero communication credits consumed.
    const { data: ledger } = await db.from('communication_credit_ledger')
      .select('id').eq('institute_id', instA.instituteId);
    expect(ledger).toEqual([]);
  });
});
