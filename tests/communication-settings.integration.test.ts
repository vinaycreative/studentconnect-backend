import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { evaluateCommunicationEligibility as evaluate } from '../src/modules/communication/settings/eligibility.service.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-04 institute communication policies', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: n => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
  const created: string[] = [];
  async function owner() {
    const email = `policy-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Policy', last_name: 'Owner',
      email, phone: '+919' + randomInt(100000000, 999999999), institute_name: 'Policy ' + randomUUID().slice(0, 8),
      city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email);
    created.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find(n => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    const base = '/v1/institutes/' + refs.instituteId;
    return { ...refs, token, base, headers: bearer(token), email };
  }
  let a: Awaited<ReturnType<typeof owner>>, b: typeof a;
  let studentId: string, memberId: string, portal: string, consent: string, studentToken: string, settings: string;
  const guardians = [
    { name: 'One', relationship: 'parent', phone: '+91 (987) 654-3210', is_primary: true },
    { name: 'Two', relationship: 'parent', phone: '+919876543210' },
    { name: 'Three', relationship: 'guardian', phone: '+919876543211' },
  ];
  beforeAll(async () => {
    a = await owner();
    b = await owner();
    const db = adminDb();
    const member = await db.from('institute_members').insert({ institute_id: a.instituteId, auth_id: b.authId,
      first_name: 'Restricted', email: b.email, branch_access_type: 'selected', status: 'active',
      notification_preferences: { marketing_enabled: false } }).select('id').single().throwOnError();
    memberId = member.data.id;
    const identifier = 'SC' + randomUUID().replaceAll('-', '').slice(0, 14);
    const password = 'Student-password-123!';
    const account = await db.from('student_auth').insert({ login_code: identifier, status: 'active',
      password_hash: await argon2.hash(password), email: identifier.toLowerCase() + '@example.test',
      email_verified_at: new Date().toISOString() }).select('id').single().throwOnError();
    const profile = await db.from('students').insert({ auth_id: account.data.id, institute_id: a.instituteId,
      first_name: 'Test', student_code: identifier, guardian_details: guardians, status: 'active',
      email: 'Student@Example.test', notification_preferences: { legacy: true, email_enabled: true } })
      .select('id').single().throwOnError();
    studentId = profile.data.id;
    studentToken = (await request(app).post('/v1/auth/student/login').send({ identifier, password }).expect(200)).body.data.access_token;
    settings = a.base + '/communication/settings';
    portal = '/v1/student/institutes/' + a.instituteId + '/communication-preferences';
    consent = a.base + '/students/' + studentId + '/communication-consent';
  }, 15000);
  afterAll(async () => {
    if (created.length) await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', created);
  });

  it('isolates defaults, checks permissions, and serializes competing creates and edits', async () => {
    await request(app).get(settings).expect(401);
    await request(app).patch(settings).set(b.headers).send({ expected_version: 0, channels: { sms: true } }).expect(403);
    const initial = await request(app).get(settings).set(a.headers).expect(200);
    expect(initial.body.data).toMatchObject({ version: 0, timezone: 'Asia/Kolkata', quiet_hours: { start: '21:00', end: '08:00' } });
    const race = async (expected_version: number) => {
      const results = await Promise.all([true, false].map(enabled => request(app).patch(settings).set(a.headers)
        .send({ expected_version, guardians: { enabled }, channels: { sms: true, email: true } })));
      expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    };
    await race(0);
    await race(1);
    const enabled = await request(app).patch(settings).set(a.headers)
      .send({ expected_version: 2, guardians: { enabled: true } }).expect(200);
    expect(enabled.body.data.channels.sms).toBe(true);
    await request(app).patch(settings).set(a.headers).send({ expected_version: 3, channels: { push: true } }).expect(400);
    expect((await request(app).get(b.base + '/communication/settings').set(b.headers).expect(200)).body.data.version).toBe(0);
    expect((await userDb(b.token).from('communication_settings').select('*').eq('institute_id', a.instituteId)).data).toEqual([]);
    expect((await userDb(a.token).from('communication_settings').update({ version: 5 }).eq('institute_id', a.instituteId)).error).toBeTruthy();
    const policy = { enabled: true, channels: ['sms'], recipients: ['guardian'] };
    const events = a.base + '/communication/events';
    const reminders = a.base + '/communication/reminders';
    await request(app).patch(events).set(a.headers).send({ expected_version: 3, events: { 'fees.payment_confirmed': policy } }).expect(200);
    await request(app).put(reminders).set(a.headers).send({ expected_version: 4,
      reminders: { fee_overdue: { ...policy, days_after: [1, 4] } } }).expect(200);
    expect((await request(app).get(events).set(a.headers).expect(200)).body.data.events['fees.payment_confirmed']).toEqual(policy);
    expect((await request(app).get(reminders).set(a.headers).expect(200)).body.data.reminders.fee_overdue.days_after).toEqual([1, 4]);
  });

  it('binds preferences to authenticated profiles and preserves unrelated JSON', async () => {
    const path = '/members/me/communication-preferences';
    await request(app).patch(a.base + path).set(b.headers).send({ channels: { email: false } }).expect(200);
    expect((await request(app).get(b.base + path).set(b.headers).expect(200)).body.data.channels.email).toBeUndefined();
    const preferences = (await adminDb().from('institute_members').select('notification_preferences').eq('id', memberId).single()).data;
    expect(preferences?.notification_preferences).toMatchObject({ marketing_enabled: false, communication_v1: { channels: { email: false } } });
    await request(app).get(a.base + path).set(bearer(studentToken)).expect(401);
    await request(app).get(portal).set(a.headers).expect(401);
    await request(app).get(portal.replace(a.instituteId, b.instituteId)).set(bearer(studentToken)).expect(404);
    await request(app).patch(portal).set(bearer(studentToken)).send({ student_id: randomUUID(), channels: { sms: false } }).expect(400);
    await request(app).patch(portal).set(bearer(studentToken)).send({ categories: { exam: false } }).expect(200);
    const read = await request(app).get(portal).set(bearer(studentToken)).expect(200);
    expect(read.body.data).toMatchObject({ channels: { email: true }, categories: { exam: false }, version: 1 });
    expect((await adminDb().from('students').select('notification_preferences').eq('id', studentId).single()).data?.notification_preferences)
      .toMatchObject({ legacy: true, email_enabled: true });
    const input = { institute_id: a.instituteId, recipient_id: studentId, recipient_type: 'student', channel: 'in_app',
      purpose: { category: 'announcement' } } as const;
    expect((await evaluate(input, new Date('2026-01-01T10:00Z'))).status).toBe('eligible');
    // Quiet hours apply to external channels only, never in-app notifications (COM-BE-27).
    expect(await evaluate(input, new Date('2026-01-01T16:00Z'))).toMatchObject({ status: 'eligible', reason: 'ELIGIBLE' });
    expect((await evaluate({ ...input, purpose: { category: 'exam' } })).reason).toBe('PREFERENCE_DISABLED');
    expect((await evaluate({ ...input, institute_id: b.instituteId })).status).toBe('invalid');
  });

  it('protects evidence and rechecks guardian destination, targeting and latest decision', async () => {
    const db = adminDb();
    const filter = { channel: 'sms', category: 'fees' };
    const read = async () => (await request(app).get(consent).query(filter).set(a.headers).expect(200)).body.data.contacts;
    const list = await read();
    expect(list).toHaveLength(2);
    const ref = list[0].contact_ref;
    expect(list[0]).toMatchObject({ subject_type: 'guardian', guardian_slot: 0, state: 'missing' });
    const input = { institute_id: a.instituteId, recipient_id: studentId, recipient_type: 'guardian',
      channel: 'sms', contact_ref: ref, purpose: { event: 'fees.payment_confirmed' } } as const;
    expect((await evaluate(input)).reason).toBe('CONSENT_MISSING');
    expect((await evaluate({ ...input, contact_ref: list[1].contact_ref })).reason).toBe('GUARDIAN_DISABLED');
    const record = { ...filter, contact_ref: ref, action: 'consent' };
    await request(app).patch(consent).set(b.headers).send(record).expect(403);
    await request(app).patch(consent).set(a.headers).send(record).expect(400);
    await request(app).patch(consent).set(a.headers).send({ ...record, evidence_document_id: randomUUID() }).expect(400);
    const file = await db.from('shared_files').insert({ institute_id: a.instituteId, storage_provider: 'test-private',
      storage_key: randomUUID(), original_filename: 'consent.pdf', mime_type: 'application/pdf', size_bytes: 40,
      visibility: 'private', status: 'available', uploaded_by_member_id: a.ownerMemberId }).select('id').single().throwOnError();
    const doc = await db.from('student_documents').insert({ institute_id: a.instituteId, student_id: studentId,
      file_id: file.data.id, document_type: 'communication_consent', name: 'Consent', verification_status: 'verified',
      verified_by: a.ownerMemberId, verified_at: new Date().toISOString(), uploaded_by: a.ownerMemberId }).select('id').single().throwOnError();
    const granted = await request(app).patch(consent).set(a.headers).send({ ...record, evidence_document_id: doc.data.id }).expect(200);
    expect(JSON.stringify(granted.body)).not.toContain(doc.data.id);
    expect((await evaluate(input)).reason).toBe('EXTERNAL_POLICY_PENDING');
    await db.from('students').update({ guardian_details: [...guardians].reverse() }).eq('id', studentId).throwOnError();
    expect((await evaluate(input)).reason).toBe('EXTERNAL_POLICY_PENDING');
    await request(app).patch(consent).set(a.headers).send({ ...record, action: 'revoke' }).expect(200);
    expect((await evaluate(input)).reason).toBe('CONSENT_REVOKED');
    await request(app).patch(consent).set(a.headers).send({ ...record, action: 'opt_out' }).expect(200);
    expect((await evaluate(input)).reason).toBe('OPTED_OUT');
    const history = await db.from('communication_consent_events').select('id,action,destination_hash')
      .eq('student_id', studentId).order('effective_at').throwOnError();
    expect(history.data.map(row => row.action)).toEqual(['consent', 'revoke', 'opt_out']);
    expect(history.data[0]?.destination_hash).toMatch(/^[a-f0-9]{64}$/);
    expect((await userDb(a.token).from('communication_consent_events').select('*')).error).toBeTruthy();
    expect((await db.from('communication_consent_events').update({ action: 'consent' }).eq('id', history.data[0]!.id)).error).toBeTruthy();
    expect((await db.from('communication_consent_events').delete().eq('id', history.data[0]!.id)).error).toBeTruthy();
    // Shared guardian destination honors suppression and never transfers consent to another guardian.
    await db.from('students').update({ guardian_details: [{ ...guardians[1], is_primary: true }] }).eq('id', studentId).throwOnError();
    expect((await read())[0].state).toBe('opt_out');
    await db.from('students').update({ guardian_details: [{ ...guardians[0], phone: '+919876543219' }] }).eq('id', studentId).throwOnError();
    expect((await read())[0].state).toBe('missing');
    expect((await evaluate(input)).reason).toBe('CONTACT_CHANGED');
    await request(app).patch(consent).set(a.headers).send({ ...record, action: 'revoke' }).expect(409);
  });

  it('uses exact account and destination scope and rejects stale or inactive recipients', async () => {
    const path = a.base + '/members/me/communication-preferences';
    const filter = { category: 'fees', channel: 'email' } as const;
    const self = await request(app).get(path).set(a.headers).query(filter).expect(200);
    const contact_ref = self.body.data.contacts[0].contact_ref;
    await request(app).patch(path).set(a.headers).send({ consent: { ...filter, contact_ref, action: 'consent' } }).expect(200);
    const input = { institute_id: a.instituteId, recipient_type: 'member', recipient_id: a.ownerMemberId,
      channel: 'email', purpose: { category: 'fees' }, contact_ref } as const;
    expect((await evaluate(input)).reason).toBe('EXTERNAL_POLICY_PENDING');
    await request(app).patch(path).set(a.headers).send({ consent: { ...filter, contact_ref, action: 'revoke' } }).expect(200);
    expect((await evaluate(input)).reason).toBe('CONSENT_REVOKED');
    await request(app).patch(path).set(a.headers).send({ consent: { ...filter, contact_ref, action: 'opt_out' } }).expect(200);
    expect((await evaluate(input)).reason).toBe('OPTED_OUT');
    const student = { ...input, recipient_type: 'student', recipient_id: studentId, contact_ref: undefined } as const;
    expect((await evaluate(student)).reason).toBe('CONSENT_MISSING');
    const reference = async () => (await request(app).get(consent).set(a.headers).query(filter).expect(200)).body.data.contacts[0].contact_ref;
    const before = await reference();
    await request(app).patch(consent).set(a.headers).send({ ...filter, contact_ref: before, action: 'opt_out' }).expect(200);
    await adminDb().from('students').update({ email: 'student@example.test' }).eq('id', studentId).throwOnError();
    expect(await reference()).toBe(before);
    expect((await evaluate(student)).reason).toBe('OPTED_OUT');
    await adminDb().from('students').update({ email: 'another@example.test' }).eq('id', studentId).throwOnError();
    expect((await evaluate(student)).reason).toBe('CONSENT_MISSING');
    await adminDb().from('students').update({ email: null }).eq('id', studentId).throwOnError();
    expect((await evaluate(student)).reason).toBe('CONTACT_UNAVAILABLE');
    await adminDb().from('students').update({ status: 'inactive' }).eq('id', studentId).throwOnError();
    expect((await evaluate(student)).reason).toBe('RECIPIENT_UNAVAILABLE');
  });

  it('allows fee reminder email eligibility only after explicit institute opt-in and valid student consent', async () => {
    const db = adminDb();
    await db.from('students').update({ status: 'active', email: 'fee-reminder@example.test' })
      .eq('id', studentId).throwOnError();
    const filter = { category: 'fees', channel: 'email' } as const;
    const input = { institute_id: a.instituteId, recipient_id: studentId, recipient_type: 'student',
      channel: 'email', purpose: { event: 'fees.installment_reminder_due' } } as const;
    expect((await evaluate(input)).reason).toBe('POLICY_DISABLED');

    const current = (await request(app).get(settings).set(a.headers).expect(200)).body.data;
    const configured = await request(app).patch(settings).set(a.headers).send({
      expected_version: current.version,
      channels: { email: true },
      category_channels: { fees: { email: true } },
    }).expect(200);
    const eventsPath = a.base + '/communication/events';
    const eventPolicy = { enabled: true, channels: ['email'], recipients: ['student'] };
    await request(app).patch(eventsPath).set(a.headers).send({
      expected_version: configured.body.data.version,
      events: { 'fees.installment_reminder_due': eventPolicy },
    }).expect(200);

    const contact = (await request(app).get(consent).set(a.headers).query(filter).expect(200)).body.data.contacts[0];
    const file = await db.from('shared_files').insert({ institute_id: a.instituteId, storage_provider: 'test-private',
      storage_key: randomUUID(), original_filename: 'fee-email-consent.pdf', mime_type: 'application/pdf', size_bytes: 50,
      visibility: 'private', status: 'available', uploaded_by_member_id: a.ownerMemberId }).select('id').single().throwOnError();
    const doc = await db.from('student_documents').insert({ institute_id: a.instituteId, student_id: studentId,
      file_id: file.data.id, document_type: 'communication_consent', name: 'Email consent', verification_status: 'verified',
      verified_by: a.ownerMemberId, verified_at: new Date().toISOString(), uploaded_by: a.ownerMemberId })
      .select('id').single().throwOnError();
    await request(app).patch(consent).set(a.headers).send({ ...filter, contact_ref: contact.contact_ref,
      action: 'consent', evidence_document_id: doc.data.id }).expect(200);

    expect(await evaluate(input)).toEqual({ status: 'eligible', reason: 'ELIGIBLE' });
    expect((await evaluate({ ...input, purpose: { event: 'fees.payment_confirmed' } })).reason)
      .toBe('TARGET_DISABLED');
    await request(app).patch(eventsPath).set(a.headers).send({
      expected_version: (await request(app).get(settings).set(a.headers).expect(200)).body.data.version,
      events: { 'fees.installment_reminder_due': null },
    }).expect(200);
    expect((await evaluate(input)).reason).toBe('POLICY_DISABLED');
  });

  it('denies cross-tenant and branch-restricted access even with a consent role', async () => {
    const db = adminDb();
    const permission = await db.from('institute_permissions').select('id').eq('key', 'communication.consent.manage').single().throwOnError();
    const role = await db.from('institute_roles').insert({ institute_id: a.instituteId, name: 'Consent staff' }).select('id').single().throwOnError();
    const base = { institute_id: a.instituteId, role_id: role.data.id };
    await db.from('institute_role_permissions').insert({ ...base, permission_id: permission.data.id }).throwOnError();
    await db.from('institute_member_roles').insert({ ...base, member_id: memberId }).throwOnError();
    const filter = { channel: 'email', category: 'fees' };
    await request(app).get(consent).set(b.headers).query(filter).expect(404);
    await request(app).get(consent.replace(a.instituteId, b.instituteId)).set(b.headers).query(filter).expect(404);
    await request(app).patch(consent).set(b.headers).send({ ...filter, contact_ref: 'a'.repeat(64), action: 'revoke' }).expect(404);
    await db.from('students').update({ status: 'active' }).eq('id', studentId).throwOnError();
    const course = await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: 'C' + randomUUID().slice(0, 6), name: 'Consent course', base_fee: 0,
    }).select('id').single().throwOnError();
    await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: studentId, course_id: course.data.id, branch_id: a.mainBranchId,
      enrollment_code: 'E' + randomUUID().slice(0, 6), status: 'active',
      admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).throwOnError();
    await db.from('institute_member_branches').insert({
      institute_id: a.instituteId, member_id: memberId, branch_id: a.mainBranchId,
    }).throwOnError();
    await request(app).get(consent).set(b.headers).query(filter).expect(200);
    // Verify in-app notifications are not deferred by quiet hours (COM-BE-27).
    await db.from('institutes').update({ timezone: 'America/New_York' }).eq('id', a.instituteId).throwOnError();
    try {
      const dst = await evaluate({
        institute_id: a.instituteId, recipient_id: studentId, recipient_type: 'student', channel: 'in_app',
        purpose: { category: 'announcement' },
      }, new Date('2026-03-08T03:00:00Z'));
      expect(dst).toMatchObject({ status: 'eligible', reason: 'ELIGIBLE' });
    } finally {
      await db.from('institutes').update({ timezone: 'Asia/Kolkata' }).eq('id', a.instituteId).throwOnError();
    }
  });
});
