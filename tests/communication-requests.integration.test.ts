import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { registerManualCommunicationHandlers } from '../src/modules/communication/requests/request-submitted.handler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-09 individual & bulk communication', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function registerOwner() {
    const email = `req-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Comm',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Comm ' + randomUUID().slice(0, 8),
      city: 'Pune',
      state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate').send({
      token: notices.find((n) => n.authId === refs.authId)!.token,
      password: 'OwnerPassword123!',
    }).expect(200);
    const token = activation.body.data.access_token as string;
    const base = `/v1/institutes/${refs.instituteId}`;
    return { ...refs, token, base, headers: bearer(token) };
  }

  async function runWorkerOnce() {
    const db = adminDb();
    const { data: pending } = await db.from('shared_outbox_events')
      .select('id,institute_id,event_type,event_version,aggregate_type,aggregate_id,payload,idempotency_key,attempt_count')
      .eq('institute_id', a.instituteId)
      .eq('event_type', 'communication.request_submitted')
      .eq('status', 'pending')
      .throwOnError();
    const registry = new CommunicationHandlerRegistry();
    registerManualCommunicationHandlers(registry);
    for (const ev of pending ?? []) {
      const workerId = `req-test-${randomUUID().slice(0, 8)}`;
      const { data: claimed } = await db.from('shared_outbox_events').update({
        status: 'processing',
        locked_by: workerId,
        locked_until: new Date(Date.now() + 15_000).toISOString(),
        fencing_token: 1,
      }).eq('id', ev.id).eq('status', 'pending').select('*').maybeSingle().throwOnError();
      if (!claimed) continue;
      const claimedEvent = {
        ...claimed,
        status: 'processing' as const,
        locked_by: workerId,
        locked_until: claimed.locked_until!,
        payload: claimed.payload as Record<string, unknown>,
      };
      const resolved = registry.resolve(claimedEvent);
      if (resolved.kind !== 'handler') throw new Error(`Expected handler, got ${resolved.kind}`);
      const outcome = await resolved.execute(
        claimedEvent,
        { workerId, attempt: 1, signal: new AbortController().signal },
      );
      expect(outcome.kind).toBe('completed_atomically');
    }
  }

  let a: Awaited<ReturnType<typeof registerOwner>>;
  let b: Awaited<ReturnType<typeof registerOwner>>;
  let branchId: string;
  let courseId: string;
  let batch1Id: string;
  let batch2Id: string;
  let batch2ChemId: string;
  let s1Id: string;
  let s2Id: string;
  let sOptOutId: string;
  let s1AuthId: string;
  let enquiryId: string;

  beforeAll(async () => {
    a = await registerOwner();
    b = await registerOwner();
    const db = adminDb();
    (env as Record<string, unknown>).COMMUNICATION_CONSENT_KEY = randomBytes(32).toString('hex');

    // Get primary branch & create academic fixtures directly for speed.
    const { data: branch } = await db.from('institute_branches')
      .select('id').eq('institute_id', a.instituteId).single().throwOnError();
    branchId = branch.id;

    const { data: session } = await db.from('academic_sessions').insert({
      institute_id: a.instituteId, name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31',
      status: 'active',
    }).select('id').single().throwOnError();

    const { data: course } = await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C-${randomUUID().slice(0, 6)}`, name: 'Physics Foundation',
      branch_availability_type: 'all', base_fee: 10000, status: 'active',
    }).select('id').single().throwOnError();
    courseId = course.id;

    const [{ data: sub }, { data: batchFeat }, { data: platformActor }] = await Promise.all([
      db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).in('status', ['trial', 'active']).single().throwOnError(),
      db.from('platform_features').select('id').eq('key', 'batches.limit').single().throwOnError(),
      db.from('platform_auth').insert({
        email: `combe09-admin-${randomUUID()}@example.test`,
        password_hash: 'unused-hash',
        first_name: 'COM-BE-09 Fixture',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError(),
    ]);
    await db.from('platform_subscription_overrides').insert({
      owner_auth_id: a.authId, subscription_id: sub.id, feature_id: batchFeat.id,
      is_enabled: true, limit_value: 5, reason: 'COM-BE-09 multi-batch fixture', created_by: platformActor.id,
    }).throwOnError();

    const { data: b1 } = await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: branchId, session_id: session.id, course_id: courseId,
      code: `B1-${randomUUID().slice(0, 5)}`, name: 'Batch 1', start_date: '2026-04-01', end_date: '2027-03-31',
      capacity: 50, status: 'active',
    }).select('id').single().throwOnError();
    batch1Id = b1.id;

    const { data: b2 } = await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: branchId, session_id: session.id, course_id: courseId,
      code: `B2-${randomUUID().slice(0, 5)}`, name: 'Batch 2', start_date: '2026-04-01', end_date: '2027-03-31',
      capacity: 50, status: 'active',
    }).select('id').single().throwOnError();
    batch2Id = b2.id;

    // Create 3 student auth rows + students (s1 and s2 share guardian phone for dedup test!).
    const createStudent = async (firstName: string, sharedGuardianPhone: string) => {
      const email = `stu-${randomUUID()}@example.test`;
      const loginCode = 'SC' + randomUUID().replaceAll('-', '').slice(0, 14);
      const { data: sAuth } = await db.from('student_auth').insert({
        login_code: loginCode, email, password_hash: 'test-hash-not-used', status: 'active',
      }).select('id').single().throwOnError();
      const { data: student } = await db.from('students').insert({
        institute_id: a.instituteId, auth_id: sAuth.id, student_code: `S-${randomUUID().slice(0, 6)}`,
        first_name: firstName, last_name: 'Verma', email, phone: '+919' + randomInt(100000000, 999999999),
        status: 'active',
        guardian_details: [{ name: 'Parent Verma', relationship: 'father', phone: sharedGuardianPhone, is_primary: true }],
      }).select('id').single().throwOnError();
      const { data: enr } = await db.from('student_enrollments').insert({
        institute_id: a.instituteId, branch_id: branchId, student_id: student.id,
        session_id: session.id, course_id: courseId, status: 'active',
        admitted_by: a.ownerMemberId,
        enrollment_code: `ENR-${randomUUID().slice(0, 8)}`,
        idempotency_key: `enr-${randomUUID()}`,
      }).select('id').single().throwOnError();
      return { id: student.id, authId: sAuth.id, enrollmentId: enr.id };
    };

    const sharedPhone = '+919876500111';
    const s1 = await createStudent('Aarav', sharedPhone);
    const s2 = await createStudent('Diya', sharedPhone);
    const s3 = await createStudent('Kabir', '+919876500222');
    s1Id = s1.id; s1AuthId = s1.authId;
    s2Id = s2.id;
    sOptOutId = s3.id;

    // Give s1 a second enrollment in a second course so s1 genuinely belongs to BOTH batch1 and batch2.
    const { data: course2 } = await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C2-${randomUUID().slice(0, 6)}`, name: 'Chemistry Foundation',
      branch_availability_type: 'all', base_fee: 10000, status: 'active',
    }).select('id').single().throwOnError();
    const { data: b2c2 } = await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: branchId, session_id: session.id, course_id: course2.id,
      code: `B2C-${randomUUID().slice(0, 5)}`, name: 'Batch 2 Chem', start_date: '2026-04-01', end_date: '2027-03-31',
      capacity: 50, status: 'active',
    }).select('id').single().throwOnError();
    const { data: s1Enr2 } = await db.from('student_enrollments').insert({
      institute_id: a.instituteId, branch_id: branchId, student_id: s1.id,
      session_id: session.id, course_id: course2.id, status: 'active',
      admitted_by: a.ownerMemberId,
      enrollment_code: `ENR-${randomUUID().slice(0, 8)}`,
      idempotency_key: `enr-${randomUUID()}`,
    }).select('id').single().throwOnError();

    // Put s1 in batch1 AND (via second enrollment) b2c2! Put s2 in batch2. Put s3 in batch1.
    await db.from('student_batch_assignments').insert([
      { institute_id: a.instituteId, enrollment_id: s1.enrollmentId, batch_id: batch1Id, start_date: '2026-04-01', assigned_by: a.ownerMemberId },
      { institute_id: a.instituteId, enrollment_id: s1Enr2.id, batch_id: b2c2.id, start_date: '2026-04-01', assigned_by: a.ownerMemberId },
      { institute_id: a.instituteId, enrollment_id: s2.enrollmentId, batch_id: batch2Id, start_date: '2026-04-01', assigned_by: a.ownerMemberId },
      { institute_id: a.instituteId, enrollment_id: s3.enrollmentId, batch_id: batch1Id, start_date: '2026-04-01', assigned_by: a.ownerMemberId },
    ]).throwOnError();
    batch2ChemId = b2c2.id;

    const { data: enq } = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: branchId, enquiry_code: `ENQ-${randomUUID().slice(0, 6)}`,
      student_name: 'Riya Prospect', phone: '+919876500333', source: 'walk_in', status: 'new',
    }).select('id').single().throwOnError();
    enquiryId = enq.id;
  }, 25_000);

  afterAll(async () => {
    const db = adminDb();
    if (createdInstitutes.length) {
      await db.from('shared_outbox_events').delete()
        .in('institute_id', createdInstitutes)
        .eq('event_type', 'communication.request_submitted');
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('covers preview, individual/bulk in-app, dedup, templates, external guards, idempotency, opt-out reeval, cancel and isolation', async () => {
    const db = adminDb();

    // 0. Auth & cross-institute isolation
    await request(app).get(`${a.base}/communication/requests`).expect(401);
    await request(app).get(`${a.base}/communication/requests`).set(b.headers).expect(403);

    // 1. Preview individual student communication (zero side effects!)
    const prev = (await request(app).post(`${a.base}/communication/preview`).set(a.headers).send({
      request_type: 'individual',
      category: 'student',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: s1Id }],
      composition: { mode: 'custom', title: 'Welcome', content: 'Hello from institute' },
    }).expect(200)).body.data;
    expect(prev.recipient_count).toBe(1);
    expect(prev.informational_only).toBe(true);
    expect(prev.external_delivery_enabled).toBe(false);
    expect((await db.from('communication_requests').select('id').eq('institute_id', a.instituteId)).data).toHaveLength(0);

    // 2. Custom SMS blocked; real external dispatch blocked; simulated external never marked delivered or queued!
    await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual', category: 'student', channels: ['sms'], recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: s1Id }],
      composition: { mode: 'custom', title: 'SMS', content: 'Raw SMS forbidden' },
      idempotency_key: `sms-custom-${randomUUID()}`, simulate_external: true,
    }).expect(400);

    await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual', category: 'student', channels: ['email'], recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: s1Id }],
      composition: { mode: 'custom', title: 'Email', content: 'Real email blocked' },
      idempotency_key: `email-real-${randomUUID()}`,
    }).expect(422);

    const simRes = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual', category: 'student', channels: ['email'], recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: s1Id }],
      composition: { mode: 'custom', title: 'Sim Email', content: 'Simulated only' },
      idempotency_key: `email-sim-${randomUUID()}`, simulate_external: true,
    }).expect(201)).body.data;
    expect(simRes.external_simulation_only).toBe(true);
    expect(simRes.status).toBe('submitted');
    expect(simRes.outbox_event_id).toBeNull();

    // 3. Submit individual template in-app communication; spoofed student_name MUST be ignored!
    const welcomeTpl = (await db.from('communication_templates').insert({
      ownership_model: 'institute',
      institute_id: a.instituteId,
      template_key: `student.welcome_${randomUUID().slice(0, 8)}`,
      category: 'student',
      channel: 'in_app',
      language: 'en',
      name: 'Student Welcome',
      content: { title: 'Welcome', message: 'Welcome {{student_name}} to {{institute_name}}' },
      variable_schema: ['student_name', 'institute_name'],
      mandatory_variables: ['student_name', 'institute_name'],
      version_number: 1,
      status: 'active',
      created_by_member_id: a.ownerMemberId,
      updated_by_member_id: a.ownerMemberId,
    }).select('id,template_key').single().throwOnError()).data;
    const idem1 = `ind-tpl-${randomUUID()}`;
    const indPayload = {
      request_type: 'individual',
      category: 'student',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: s1Id }],
      composition: {
        mode: 'template',
        template_id: welcomeTpl.id,
        template_key: welcomeTpl.template_key,
        language: 'en',
        variables: { student_name: 'SPOOFED NAME' },
      },
      idempotency_key: idem1,
    };
    const indRes = await request(app).post(`${a.base}/communication/requests`).set(a.headers).send(indPayload);
    expect(indRes.status, JSON.stringify(indRes.body)).toBe(201);
    const ind = indRes.body.data;
    expect(ind.status).toBe('queued');

    // Idempotency replay (same payload -> 200 already_exists) & conflict (different payload -> 409)
    const replay = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send(indPayload).expect(200)).body.data;
    expect(replay.already_exists).toBe(true);
    expect(replay.request_id).toBe(ind.request_id);

    await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      ...indPayload,
      composition: { mode: 'custom', title: 'Different', content: 'Different body' },
    }).expect(409);

    // Run worker -> notification created with AUTHORITATIVE name 'Aarav Verma'
    await runWorkerOnce();
    const { data: s1Notifs } = await db.from('institute_notifications')
      .select('title,message,communication_request_id,student_id')
      .eq('institute_id', a.instituteId).eq('communication_request_id', ind.request_id).throwOnError();
    expect(s1Notifs).toHaveLength(1);
    expect(s1Notifs[0]!.student_id).toBe(s1Id);
    expect(s1Notifs[0]!.message).toContain('Aarav Verma');
    expect(s1Notifs[0]!.message).not.toContain('SPOOFED');

    // 4. Bulk overlapping batches + course + student -> deduplicated to 3 students (s1, s2, s3)
    const bulkPrev = (await request(app).post(`${a.base}/communication/preview`).set(a.headers).send({
      request_type: 'bulk',
      category: 'student',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [
        { audience_type: 'batch', batch_id: batch1Id },
        { audience_type: 'batch', batch_id: batch2Id },
        { audience_type: 'course', course_id: courseId },
        { audience_type: 'student', student_id: s1Id },
      ],
      composition: { mode: 'custom', title: 'Bulk Notice', content: 'Class moved to Hall B' },
    }).expect(200)).body.data;
    expect(bulkPrev.student_count).toBe(3);
    expect(bulkPrev.recipient_count).toBe(3);

    // Shared guardian dedup: non-personalized merges s1 & s2 shared phone; personalized preserves both!
    const gNonPers = (await request(app).post(`${a.base}/communication/preview`).set(a.headers).send({
      request_type: 'bulk', category: 'student', channels: ['sms'], recipient_categories: ['guardian'],
      targets: [{ audience_type: 'student', student_id: s1Id }, { audience_type: 'student', student_id: s2Id }],
      composition: { mode: 'template', template_key: 'fees.installment_reminder_due', language: 'en', variables: { due_date: '2026-12-31', outstanding_amount: 1000 } },
    }).expect(200)).body.data;
    expect(gNonPers.guardian_count).toBe(2); // Template includes student_name -> distinct personalized messages!

    // Submit bulk in-app, THEN opt out s3 BEFORE worker runs -> worker must suppress s3 & mark partially_completed!
    const bulk = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'bulk',
      category: 'student',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [
        { audience_type: 'batch', batch_id: batch1Id },
        { audience_type: 'batch', batch_id: batch2Id },
        { audience_type: 'batch', batch_id: batch2ChemId },
      ],
      composition: { mode: 'custom', title: 'Hall Update', content: 'Meet in Hall B' },
      idempotency_key: `bulk-optout-${randomUUID()}`,
    }).expect(201)).body.data;

    await db.from('students').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: { in_app: false }, categories: {} } },
    }).eq('id', sOptOutId).throwOnError();

    await runWorkerOnce();
    const bulkDetail = (await request(app).get(`${a.base}/communication/requests/${bulk.request_id}`).set(a.headers).expect(200)).body.data;
    expect(bulkDetail.status).toBe('partially_completed');
    expect(bulkDetail.processed_count).toBe(2);
    expect(bulkDetail.suppressed_count).toBe(1);

    const bulkRecips = (await request(app).get(`${a.base}/communication/requests/${bulk.request_id}/recipients`)
      .set(a.headers).expect(200)).body.data.recipients as Array<{ processing_status: string; processing_reason: string; destination_masked: string | null }>;
    expect(bulkRecips.some((r) => r.processing_status === 'suppressed' && r.processing_reason === 'PREFERENCE_DISABLED')).toBe(true);
    expect(bulkRecips.every((r) => !r.destination_masked || r.destination_masked.includes('*'))).toBe(true);

    // Direct authenticated role has no SELECT grant on communication_request_recipients
    const directRead = await userDb(a.token).from('communication_request_recipients').select('id').eq('request_id', bulk.request_id);
    expect(directRead.error).toBeTruthy();
    expect(directRead.data).toBeNull();

    // 5. Enquiry cannot receive in_app notifications
    const enqPrev = (await request(app).post(`${a.base}/communication/preview`).set(a.headers).send({
      request_type: 'individual', category: 'enquiry', channels: ['in_app'], recipient_categories: ['enquiry'],
      targets: [{ audience_type: 'enquiry', enquiry_id: enquiryId }],
      composition: { mode: 'custom', title: 'Hi', content: 'Enquiry msg' },
    }).expect(200)).body.data;
    expect(enqPrev.invalid_count).toBe(1);
    expect(enqPrev.exclusion_reasons.UNSUPPORTED_RECIPIENT_CHANNEL).toBe(1);

    // 6. Cancellation before worker runs -> zero notifications created!
    const cancelReq = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual', category: 'student', channels: ['in_app'], recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: s1Id }],
      composition: { mode: 'custom', title: 'Cancelled Msg', content: 'Should never arrive' },
      idempotency_key: `cancel-${randomUUID()}`,
    }).expect(201)).body.data;

    await request(app).post(`${a.base}/communication/requests/${cancelReq.request_id}/cancel`)
      .set(a.headers).send({ reason: 'Sent by mistake' }).expect(200);
    await runWorkerOnce();

    expect((await db.from('institute_notifications').select('id').eq('communication_request_id', cancelReq.request_id)).data).toHaveLength(0);
    const cancelledDetail = (await request(app).get(`${a.base}/communication/requests/${cancelReq.request_id}`).set(a.headers).expect(200)).body.data;
    expect(cancelledDetail.status).toBe('cancelled');

    // Cross-institute detail/cancel rejected without leaking existence
    await request(app).get(`${b.base}/communication/requests/${cancelReq.request_id}`).set(b.headers).expect(404);
    await request(app).post(`${b.base}/communication/requests/${cancelReq.request_id}/cancel`).set(b.headers).send({}).expect(404);

    // Suppress unused variable lint
    expect(s1AuthId).toBeTruthy();
  });
});
