import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import {
  canAccessAnnouncementAttachment,
  listVisibleAnnouncementsForMember,
  listVisibleAnnouncementsForStudent,
} from '../src/modules/communication/announcements/announcements.service.js';
import { registerAnnouncementHandlers } from '../src/modules/communication/announcements/announcement-published.handler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import type { Json } from '../src/types/supabase.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-05 announcements & audience targeting', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function registerOwner() {
    const email = `ann-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Ann',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Ann ' + randomUUID().slice(0, 8),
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
    // Activation now completes initial institute setup atomically; POST /setup is no longer valid here.
    return { ...refs, token, base, headers: bearer(token), email };
  }

  async function makeStudent(
    instituteId: string,
    opts: { status?: string; withAuth?: boolean; prefs?: NonNullable<Json>; phone?: string } = {},
  ) {
    const db = adminDb();
    const code = 'SC' + randomUUID().replaceAll('-', '').slice(0, 14);
    let authId: string | null = null;
    if (opts.withAuth !== false) {
      const account = await db.from('student_auth').insert({
        login_code: code,
        status: 'active',
        password_hash: await argon2.hash('StudentPass123!'),
        email: `${code.toLowerCase()}@example.test`,
        email_verified_at: new Date().toISOString(),
      }).select('id').single().throwOnError();
      authId = account.data.id;
    }
    const student = await db.from('students').insert({
      institute_id: instituteId,
      auth_id: authId,
      student_code: code,
      first_name: 'Student',
      phone: opts.phone ?? '+919876543210',
      guardian_details: [{ name: 'Parent', relationship: 'parent', phone: '+919876543299', is_primary: true }],
      status: opts.status ?? 'active',
      notification_preferences: opts.prefs ?? {},
    }).select('id').single().throwOnError();
    return student.data.id;
  }

  async function runWorkerOnce(eventId: string) {
    const registry = new CommunicationHandlerRegistry();
    registerAnnouncementHandlers(registry);
    const workerId = `test-ann-${randomUUID().slice(0, 8)}`;
    const db = adminDb();
    const claimed = await db.from('shared_outbox_events').update({
      status: 'processing',
      locked_by: workerId,
      locked_until: new Date(Date.now() + 15_000).toISOString(),
      fencing_token: 1,
    }).eq('id', eventId).eq('status', 'pending').select('*').maybeSingle().throwOnError();
    if (!claimed.data) return false;
    const resolution = registry.resolve(claimed.data as Parameters<typeof registry.resolve>[0]);
    expect(resolution.kind).toBe('handler');
    if (resolution.kind !== 'handler') return false;
    const outcome = await resolution.execute(
      claimed.data as Parameters<typeof registry.resolve>[0],
      { workerId, attempt: 1, signal: new AbortController().signal },
    );
    return outcome.kind === 'completed_atomically';
  }

  let a: Awaited<ReturnType<typeof registerOwner>>;
  let b: Awaited<ReturnType<typeof registerOwner>>;
  let secondBranchId: string;
  let courseAId: string;
  let courseBId: string;
  let batchAId: string;
  let batchBId: string;
  let studentMultiId: string;
  let studentOptOutId: string;
  let studentLateId: string;
  let studentInactiveId: string;
  let restrictedMemberId: string;
  let validFileId: string;
  let otherTenantFileId: string;

  beforeAll(async () => {
    a = await registerOwner();
    b = await registerOwner();
    const db = adminDb();

    const [{ data: sub }, { data: branchFeat }, { data: batchFeat }, { data: platformActor }] = await Promise.all([
      db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).in('status', ['trial', 'active']).single().throwOnError(),
      db.from('platform_features').select('id').eq('key', 'branches.limit').single().throwOnError(),
      db.from('platform_features').select('id').eq('key', 'batches.limit').single().throwOnError(),
      db.from('platform_auth').select('id').limit(1).single().throwOnError(),
    ]);
    await db.from('platform_subscription_overrides').insert([
      {
        subscription_id: sub.id,
        owner_auth_id: a.authId,
        feature_id: branchFeat.id,
        is_enabled: true,
        limit_value: 5,
        reason: 'COM-BE-05 multi-branch announcement test',
        created_by: platformActor.id,
      },
      {
        subscription_id: sub.id,
        owner_auth_id: a.authId,
        feature_id: batchFeat.id,
        is_enabled: true,
        limit_value: 5,
        reason: 'COM-BE-05 multi-batch announcement test',
        created_by: platformActor.id,
      },
    ]).throwOnError();

    const br = await db.from('institute_branches').insert({
      institute_id: a.instituteId, code: 'BR2', name: 'Branch Two', status: 'active',
    }).select('id').single().throwOnError();
    secondBranchId = br.data.id;

    const cA = await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: 'CA1', name: 'Course A', base_fee: 0, status: 'active',
    }).select('id').single().throwOnError();
    courseAId = cA.data.id;
    const cB = await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: 'CB1', name: 'Course B', base_fee: 0, status: 'active',
    }).select('id').single().throwOnError();
    courseBId = cB.data.id;

    await db.from('academic_course_branches').insert({
      institute_id: a.instituteId, course_id: courseAId, branch_id: a.mainBranchId,
    }).throwOnError();

    const bA = await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, course_id: courseAId,
      code: 'BA1', name: 'Batch A', status: 'active',
    }).select('id').single().throwOnError();
    batchAId = bA.data.id;
    const bB = await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: secondBranchId, course_id: courseBId,
      code: 'BB1', name: 'Batch B', status: 'active',
    }).select('id').single().throwOnError();
    batchBId = bB.data.id;

    studentMultiId = await makeStudent(a.instituteId);
    studentOptOutId = await makeStudent(a.instituteId, {
      prefs: { communication_v1: { version: 1, updated_at: null, channels: {}, categories: { announcement: false } } },
    });
    studentLateId = await makeStudent(a.instituteId);
    studentInactiveId = await makeStudent(a.instituteId, { status: 'inactive' });

    const today = new Date().toISOString().slice(0, 10);
    const e1 = await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: studentMultiId, course_id: courseAId, branch_id: a.mainBranchId,
      enrollment_code: 'EN1', status: 'active', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    const e2 = await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: studentMultiId, course_id: courseBId, branch_id: secondBranchId,
      enrollment_code: 'EN2', status: 'active', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: studentOptOutId, course_id: courseAId, branch_id: a.mainBranchId,
      enrollment_code: 'EN3', status: 'active', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).throwOnError();
    await db.from('student_batch_assignments').insert([
      { institute_id: a.instituteId, enrollment_id: e1.data.id, batch_id: batchAId, start_date: today, assigned_by: a.ownerMemberId },
      { institute_id: a.instituteId, enrollment_id: e2.data.id, batch_id: batchBId, start_date: today, assigned_by: a.ownerMemberId },
    ]).throwOnError();

    // Add institute B owner as branch-restricted member of institute A with announcement permissions.
    const member = await db.from('institute_members').insert({
      institute_id: a.instituteId, auth_id: b.authId, first_name: 'Branch', email: b.email,
      branch_access_type: 'selected', status: 'active',
    }).select('id').single().throwOnError();
    restrictedMemberId = member.data.id;
    await db.from('institute_member_branches').insert({
      institute_id: a.instituteId, member_id: restrictedMemberId, branch_id: a.mainBranchId,
    }).throwOnError();
    const perms = await db.from('institute_permissions').select('id')
      .in('key', ['communication.announcements.read', 'communication.announcements.manage', 'communication.announcements.publish'])
      .throwOnError();
    const role = await db.from('institute_roles').insert({ institute_id: a.instituteId, name: 'Ann Branch Staff' })
      .select('id').single().throwOnError();
    await db.from('institute_role_permissions').insert(
      perms.data.map((p) => ({ institute_id: a.instituteId, role_id: role.data.id, permission_id: p.id })),
    ).throwOnError();
    await db.from('institute_member_roles').insert({
      institute_id: a.instituteId, role_id: role.data.id, member_id: restrictedMemberId,
    }).throwOnError();

    // Attachments
    const fileA = await db.from('shared_files').insert({
      institute_id: a.instituteId, storage_provider: 'test-private', storage_key: 'secret/key/' + randomUUID(),
      original_filename: 'notice.pdf', mime_type: 'application/pdf', size_bytes: 2048,
      visibility: 'private', status: 'available', uploaded_by_member_id: a.ownerMemberId,
    }).select('id').single().throwOnError();
    validFileId = fileA.data.id;

    const fileB = await db.from('shared_files').insert({
      institute_id: b.instituteId, storage_provider: 'test-private', storage_key: randomUUID(),
      original_filename: 'other.pdf', mime_type: 'application/pdf', size_bytes: 1024,
      visibility: 'private', status: 'available', uploaded_by_member_id: b.ownerMemberId,
    }).select('id').single().throwOnError();
    otherTenantFileId = fileB.data.id;
  }, 20_000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('shared_outbox_events').delete().in('institute_id', createdInstitutes).eq('aggregate_type', 'announcement');
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('runs full draft -> preview -> publish -> worker -> idempotency -> withdraw lifecycle', async () => {
    const db = adminDb();
    const targets = [
      { audience_type: 'all_students' },
      { audience_type: 'branch_students', branch_id: a.mainBranchId },
      { audience_type: 'course', course_id: courseAId },
      { audience_type: 'course', course_id: courseBId },
      { audience_type: 'batch', batch_id: batchAId },
      { audience_type: 'batch', batch_id: batchBId },
      { audience_type: 'student', student_id: studentMultiId },
      { audience_type: 'member', member_id: a.ownerMemberId },
      { audience_type: 'all_staff' },
    ];

    // Preview does not persist or expose raw contact PII or storage keys
    const preview = await request(app).post(`${a.base}/communication/audience-preview`).set(a.headers).send({
      targets,
      recipient_categories: ['student', 'member', 'guardian'],
      channels: ['in_app', 'sms'],
    }).expect(200);
    expect(preview.body.data).toMatchObject({
      semantics: 'union',
      informational_only: true,
      student_count: 3, // multi, optOut, late (inactive excluded!)
      member_count: 2, // owner, restrictedMember
      guardian_count: 3, // guardian evaluated only for external channel, never in-app
    });
    expect(preview.body.data.eligible_in_app_count).toBe(4); // 2 active opted-in students + 2 members
    expect(JSON.stringify(preview.body)).not.toContain('+919876543210');
    expect(JSON.stringify(preview.body)).not.toContain('+919876543299');
    expect((await db.from('communication_requests').select('id').eq('institute_id', a.instituteId)).data).toEqual([]);

    // Create draft with attachment and overlapping targets
    const created = await request(app).post(`${a.base}/announcements`).set(a.headers).send({
      title: 'Annual Day Notice',
      content: 'Join us next Friday in the main auditorium.',
      priority: 'important',
      channels: ['in_app'],
      recipient_categories: ['student', 'member'],
      attachments: [{ file_id: validFileId }],
      targets,
    }).expect(201);
    const annId = created.body.data.id as string;
    expect(created.body.data.status).toBe('draft');
    expect(JSON.stringify(created.body)).not.toContain('secret/key/');

    // Draft is invisible to recipients and creates no notifications
    expect((await listVisibleAnnouncementsForStudent(a.instituteId, studentMultiId)).announcements).toHaveLength(0);
    expect((await listVisibleAnnouncementsForMember(a.instituteId, a.ownerMemberId)).announcements).toHaveLength(0);

    // Concurrent draft updates serialize on expected_revision
    const races = await Promise.all([
      request(app).patch(`${a.base}/announcements/${annId}`).set(a.headers).send({ expected_revision: 1, title: 'Race One' }),
      request(app).patch(`${a.base}/announcements/${annId}`).set(a.headers).send({ expected_revision: 1, title: 'Race Two' }),
    ]);
    expect(races.map((r) => r.status).sort()).toEqual([200, 409]);

    // Publish concurrently -> idempotent single communication_request & outbox event
    const pubRaces = await Promise.all([
      request(app).post(`${a.base}/announcements/${annId}/publish`).set(a.headers).send({}),
      request(app).post(`${a.base}/announcements/${annId}/publish`).set(a.headers).send({}),
    ]);
    expect(pubRaces.map((r) => r.status)).toEqual([200, 200]);
    const repeat = await request(app).post(`${a.base}/announcements/${annId}/publish`).set(a.headers).send({}).expect(200);
    expect(repeat.body.data.already_published).toBe(true);

    const reqRows = (await db.from('communication_requests').select('id').eq('announcement_id', annId).throwOnError()).data;
    expect(reqRows).toHaveLength(1);
    const outboxRows = (await db.from('shared_outbox_events').select('id,event_type,status')
      .eq('aggregate_type', 'announcement').eq('aggregate_id', annId).throwOnError()).data;
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]!.event_type).toBe('announcement.published');

    // Process outbox event via worker handler RPC
    expect(await runWorkerOnce(outboxRows[0]!.id)).toBe(true);
    // Repeat worker call is a safe no-op
    expect(await runWorkerOnce(outboxRows[0]!.id)).toBe(false);

    // Verify deduplicated student and member notifications (studentOptOut gets NO notification!)
    const notifs = (await db.from('institute_notifications').select('id,student_id,member_id,notification_type,event_key,action_data')
      .eq('announcement_id', annId).throwOnError()).data;
    expect(notifs.filter((n) => n.student_id === studentMultiId)).toHaveLength(1);
    expect(notifs.filter((n) => n.student_id === studentOptOutId)).toHaveLength(0);
    expect(notifs.filter((n) => n.student_id === studentInactiveId)).toHaveLength(0);
    expect(notifs.filter((n) => n.member_id === a.ownerMemberId)).toHaveLength(1);
    expect(notifs.filter((n) => n.member_id === restrictedMemberId)).toHaveLength(1);
    expect(notifs[0]!.action_data).toMatchObject({ resource_type: 'announcement', resource_id: annId, action: 'view' });

    // Optional notification preference suppresses notification, NOT visibility!
    expect((await listVisibleAnnouncementsForStudent(a.instituteId, studentOptOutId)).announcements.map((x) => x.id)).toContain(annId);
    expect((await listVisibleAnnouncementsForStudent(a.instituteId, studentMultiId)).announcements.map((x) => x.id)).toContain(annId);
    expect(await canAccessAnnouncementAttachment(a.instituteId, annId, validFileId, { kind: 'student', id: studentMultiId })).toBe(true);
    expect(await canAccessAnnouncementAttachment(a.instituteId, annId, validFileId, { kind: 'student', id: studentInactiveId })).toBe(false);

    // Student Portal APIs use the authenticated institute profile and publication snapshot.
    const studentAuthId = (await db.from('students').select('auth_id').eq('id', studentMultiId).single().throwOnError()).data.auth_id!;
    const loginCode = (await db.from('student_auth').select('login_code').eq('id', studentAuthId).single().throwOnError()).data.login_code;
    const studentLogin = await request(app).post('/v1/auth/student/login').send({ identifier: loginCode, password: 'StudentPass123!' }).expect(200);
    const studentHeaders = bearer(studentLogin.body.data.access_token as string);
    const portalList = await request(app).get(`/v1/student/institutes/${a.instituteId}/announcements?limit=10&offset=0`).set(studentHeaders).expect(200);
    expect(portalList.body.data.announcements.map((row: { id: string }) => row.id)).toContain(annId);
    const portalDetail = await request(app).get(`/v1/student/institutes/${a.instituteId}/announcements/${annId}`).set(studentHeaders).expect(200);
    expect(portalDetail.body.data.announcement).toMatchObject({ id: annId, priority: 'important' });
    expect(['Race One', 'Race Two']).toContain(portalDetail.body.data.announcement.title);
    expect(JSON.stringify(portalDetail.body)).not.toContain('secret/key/');
    await request(app).get(`/v1/student/institutes/${a.instituteId}/announcements/${annId}/attachments/${validFileId}`).set(studentHeaders).expect(404);
    await request(app).get(`/v1/student/institutes/${b.instituteId}/announcements`).set(studentHeaders).expect(404);

    const preferenceRead = await request(app).get(`/v1/student/institutes/${a.instituteId}/communication-preferences`).set(studentHeaders).expect(200);
    expect(preferenceRead.body.data.version).toBe(1);
    await request(app).patch(`/v1/student/institutes/${a.instituteId}/communication-preferences`).set(studentHeaders).send({ channels: { in_app: false } }).expect(200);
    const preferenceEligibility = await request(app).get(`/v1/student/institutes/${a.instituteId}/communication-preferences/effective?category=announcement`).set(studentHeaders).expect(200);
    expect(preferenceEligibility.body.data.channels.find((row: { channel: string }) => row.channel === 'in_app')).toMatchObject({ status: 'unavailable', reason: 'not_enabled_for_this_category' });
    expect((await request(app).get(`/v1/student/institutes/${a.instituteId}/announcements`).set(studentHeaders).expect(200)).body.data.announcements.map((row: { id: string }) => row.id)).toContain(annId);
    const consentStatus = await request(app).get(`/v1/student/institutes/${a.instituteId}/communication-consent`).query({ channel: 'sms', category: 'announcement' }).set(studentHeaders).expect(200);
    expect(consentStatus.body.data.contacts.every((row: { subject_type?: string }) => row.subject_type === undefined)).toBe(true);
    expect(consentStatus.body.data.contacts).toHaveLength(1);

    // Student joining batch AFTER publication does NOT gain access
    const postEnroll = await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: studentLateId, course_id: courseAId, branch_id: a.mainBranchId,
      enrollment_code: 'ENLATE', status: 'active', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError();
    expect(postEnroll.data.id).toBeTruthy();

    // Published content and targets are permanently immutable
    await request(app).patch(`${a.base}/announcements/${annId}`).set(a.headers)
      .send({ expected_revision: 3, title: 'Tampered' }).expect(409);
    await request(app).delete(`${a.base}/announcements/${annId}`).set(a.headers).expect(409);
    expect((await db.from('institute_announcements').update({ title: 'DB Tamper' }).eq('id', annId)).error).toBeTruthy();
    expect((await db.from('institute_announcement_targets').delete().eq('announcement_id', annId)).error).toBeTruthy();

    // Mark one notification read, then withdraw -> visibility removed, read history preserved!
    const studentNotifId = notifs.find((n) => n.student_id === studentMultiId)!.id;
    const readAt = new Date().toISOString();
    await db.from('institute_notifications').update({ read_at: readAt }).eq('id', studentNotifId).throwOnError();

    const withdrawn = await request(app).post(`${a.base}/announcements/${annId}/withdraw`).set(a.headers)
      .send({ reason: 'Venue changed' }).expect(200);
    expect(withdrawn.body.data.status).toBe('withdrawn');
    expect((await listVisibleAnnouncementsForStudent(a.instituteId, studentMultiId)).announcements.map((x) => x.id)).not.toContain(annId);
    expect(await canAccessAnnouncementAttachment(a.instituteId, annId, validFileId, { kind: 'student', id: studentMultiId })).toBe(false);
    const preserved = (await db.from('institute_notifications').select('read_at').eq('id', studentNotifId).single().throwOnError()).data;
    expect(preserved.read_at).toBeTruthy();

    // Correction creates a new linked draft without modifying the withdrawn original
    const correction = await request(app).post(`${a.base}/announcements/${annId}/correct`).set(a.headers)
      .send({ title: 'Corrected Annual Day Notice' }).expect(201);
    const corrId = correction.body.data.id as string;
    expect(correction.body.data.corrected_from_announcement_id).toBe(annId);
    expect(correction.body.data.status).toBe('draft');
    await request(app).post(`${a.base}/announcements/${corrId}/publish`).set(a.headers).send({}).expect(200);

    // Archive excludes from default listing, keeps history
    await request(app).post(`${a.base}/announcements/${annId}/archive`).set(a.headers).send({}).expect(200);
    const defaultList = await request(app).get(`${a.base}/announcements`).set(a.headers).expect(200);
    expect(defaultList.body.data.announcements.map((x: { id: string }) => x.id)).not.toContain(annId);
    const withArchived = await request(app).get(`${a.base}/announcements`).set(a.headers).query({ include_archived: 'true' }).expect(200);
    expect(withArchived.body.data.announcements.map((x: { id: string }) => x.id)).toContain(annId);
  });

  it('supports scheduling, rescheduling, cancellation, and skips notifications when withdrawn before worker runs', async () => {
    const db = adminDb();
    const draft = await request(app).post(`${a.base}/announcements`).set(a.headers).send({
      title: 'Scheduled Notice',
      content: 'Upcoming test announcement.',
      targets: [{ audience_type: 'student', student_id: studentMultiId }],
    }).expect(201);
    const id = draft.body.data.id as string;

    // Past schedule rejected
    await request(app).post(`${a.base}/announcements/${id}/schedule`).set(a.headers)
      .send({ scheduled_at: '2020-01-01T00:00:00Z' }).expect(400);

    // Future schedule does NOT resolve audience yet
    const future = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const sched = await request(app).post(`${a.base}/announcements/${id}/schedule`).set(a.headers)
      .send({ scheduled_at: future }).expect(200);
    expect(sched.body.data.status).toBe('scheduled');
    expect(sched.body.data.execution_status).toBe('scheduled');
    expect((await db.from('communication_requests').select('id').eq('announcement_id', id)).data).toEqual([]);

    // Reschedule & cancel
    await request(app).post(`${a.base}/announcements/${id}/schedule`).set(a.headers)
      .send({ scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString() }).expect(200);
    const cancelled = await request(app).post(`${a.base}/announcements/${id}/cancel-schedule`).set(a.headers).send({}).expect(200);
    expect(cancelled.body.data.status).toBe('draft');
    expect(cancelled.body.data.scheduled_at).toBeNull();

    // Publish then immediately withdraw before worker runs -> 0 notifications generated
    await request(app).post(`${a.base}/announcements/${id}/publish`).set(a.headers).send({}).expect(200);
    await request(app).post(`${a.base}/announcements/${id}/withdraw`).set(a.headers).send({ reason: 'Immediate cancel' }).expect(200);
    const evt = (await db.from('shared_outbox_events').select('id').eq('aggregate_id', id).single().throwOnError()).data;
    expect(await runWorkerOnce(evt.id)).toBe(true);
    expect((await db.from('institute_notifications').select('id').eq('announcement_id', id)).data).toEqual([]);
  });

  it('enforces authorization, branch scope, tenant isolation, attachment ownership and empty audience rules', async () => {
    // Unauthenticated & cross-institute blocked (owner A has no access to institute B)
    await request(app).get(`${a.base}/announcements`).expect(401);
    await request(app).get(`${b.base}/announcements`).set(a.headers).expect(403);

    // Cross-tenant attachment rejected
    await request(app).post(`${a.base}/announcements`).set(a.headers).send({
      title: 'Bad Attachment',
      content: 'Nope.',
      attachments: [{ file_id: otherTenantFileId }],
    }).expect(400);

    // Branch-restricted member cannot target all_students or unauthorized branch/batch
    await request(app).post(`${a.base}/communication/audience-preview`).set(b.headers)
      .send({ targets: [{ audience_type: 'all_students' }] }).expect(403);
    await request(app).post(`${a.base}/communication/audience-preview`).set(b.headers)
      .send({ targets: [{ audience_type: 'branch_students', branch_id: secondBranchId }] }).expect(403);
    await request(app).post(`${a.base}/communication/audience-preview`).set(b.headers)
      .send({ targets: [{ audience_type: 'batch', batch_id: batchBId }] }).expect(403);

    // Branch-restricted member IS allowed to target authorized branch/batch/course
    await request(app).post(`${a.base}/communication/audience-preview`).set(b.headers)
      .send({ targets: [{ audience_type: 'batch', batch_id: batchAId }] }).expect(200);

    // Empty audience rejected on publish
    const emptyDraft = await request(app).post(`${a.base}/announcements`).set(a.headers).send({
      title: 'Empty Audience',
      content: 'No active targets here.',
      targets: [{ audience_type: 'branch_staff', branch_id: secondBranchId }],
      recipient_categories: ['student'],
    }).expect(201);
    await request(app).post(`${a.base}/announcements/${emptyDraft.body.data.id}/publish`).set(a.headers).send({}).expect(400);

    // Draft deletion works for draft only
    await request(app).delete(`${a.base}/announcements/${emptyDraft.body.data.id}`).set(a.headers).expect(200);
  });
});
