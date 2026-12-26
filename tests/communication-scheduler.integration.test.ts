import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { registerAnnouncementHandlers } from '../src/modules/communication/announcements/announcement-published.handler.js';
import { registerManualCommunicationHandlers } from '../src/modules/communication/requests/request-submitted.handler.js';
import { ReminderHandlerRegistry } from '../src/modules/communication/scheduler/reminder-registry.js';
import { CommunicationScheduler } from '../src/modules/communication/scheduler/scheduler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-10 scheduled communication & reminders', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function registerOwner() {
    const email = `sched-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Sched',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Sched ' + randomUUID().slice(0, 8),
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
    await request(app).post(`${base}/setup`).set(bearer(token)).send({}).expect(200);
    return { ...refs, token, base, headers: bearer(token) };
  }

  async function drainOutbox(instituteId: string) {
    const db = adminDb();
    const { data: events } = await db.from('shared_outbox_events')
      .select('*')
      .eq('institute_id', instituteId)
      .eq('status', 'pending')
      .in('event_type', ['announcement.published', 'communication.request_submitted'])
      .throwOnError();
    const registry = new CommunicationHandlerRegistry();
    registerAnnouncementHandlers(registry);
    registerManualCommunicationHandlers(registry);
    for (const ev of events ?? []) {
      const workerId = `sched-worker-${randomUUID().slice(0, 8)}`;
      const { data: claimed } = await db.from('shared_outbox_events').update({
        status: 'processing',
        locked_by: workerId,
        locked_until: new Date(Date.now() + 15_000).toISOString(),
        fencing_token: 1,
      }).eq('id', ev.id).eq('status', 'pending').select('*').maybeSingle().throwOnError();
      if (!claimed) continue;
      const eventObj = {
        ...claimed,
        status: 'processing' as const,
        locked_by: workerId,
        locked_until: claimed.locked_until!,
        payload: claimed.payload as Record<string, unknown>,
      };
      const resolved = registry.resolve(eventObj);
      if (resolved.kind !== 'handler') throw new Error(`Expected handler, got ${resolved.kind}`);
      await resolved.execute(eventObj, { workerId, attempt: 1, signal: new AbortController().signal });
    }
  }

  let a: Awaited<ReturnType<typeof registerOwner>>;
  let b: Awaited<ReturnType<typeof registerOwner>>;
  let studentId: string;

  beforeAll(async () => {
    a = await registerOwner();
    b = await registerOwner();
    const db = adminDb();
    (env as Record<string, unknown>).COMMUNICATION_CONSENT_KEY = randomBytes(32).toString('hex');
    await db.from('institutes').update({ timezone: 'UTC' }).eq('id', a.instituteId).throwOnError();

    // Turn off quiet hours by default for deterministic execution tests; quiet-hours test toggles explicitly.
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers).send({
      expected_version: 0,
      quiet_hours: { enabled: false },
      reminders: {
        fee_upcoming: { enabled: true, recipients: ['student'], channels: ['in_app'], days_before: [2] },
      },
    }).expect(200);

    const loginCode = 'SC' + randomUUID().replaceAll('-', '').slice(0, 14);
    const { data: sAuth } = await db.from('student_auth').insert({
      login_code: loginCode, email: `${loginCode}@example.test`, password_hash: 'unused', status: 'active',
    }).select('id').single().throwOnError();
    const { data: student } = await db.from('students').insert({
      institute_id: a.instituteId, auth_id: sAuth.id, student_code: `S-${randomUUID().slice(0, 6)}`,
      first_name: 'Meera', last_name: 'Joshi', phone: '+919876543210', status: 'active',
    }).select('id').single().throwOnError();
    studentId = student.id;
  }, 25_000);

  afterAll(async () => {
    const db = adminDb();
    if (createdInstitutes.length) {
      await db.from('shared_outbox_events').delete()
        .in('institute_id', createdInstitutes)
        .in('event_type', ['announcement.published', 'communication.request_submitted']);
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('executes scheduled announcements, individual/bulk requests, rescheduling, cancellation, quiet-hours deferral, multi-instance safety and reminder revalidation', async () => {
    const db = adminDb();

    // 1. Create & schedule announcement in the future -> verify NOT published before due time.
    const ann = (await request(app).post(`${a.base}/announcements`).set(a.headers).send({
      title: 'Scheduled Assembly',
      content: 'Assembly at 10 AM tomorrow',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: studentId }],
    }).expect(201)).body.data;

    const futureIso = new Date(Date.now() + 600_000).toISOString();
    const scheduledAnn = (await request(app).post(`${a.base}/announcements/${ann.id}/schedule`)
      .set(a.headers).send({ scheduled_at: futureIso }).expect(200)).body.data;
    expect(scheduledAnn.execution_status).toBe('scheduled');

    const sched1 = new CommunicationScheduler({ enabled: true, intervalMs: 10_000, batchSize: 10, leaseSeconds: 30 });
    const sched2 = new CommunicationScheduler({ enabled: true, intervalMs: 10_000, batchSize: 10, leaseSeconds: 30 });

    await sched1.runTick();
    expect((await request(app).get(`${a.base}/announcements/${ann.id}`).set(a.headers).expect(200)).body.data.status).toBe('scheduled');

    // Move DB scheduled_at into the past to simulate due/missed schedule recovery without mutating system clock!
    await db.from('institute_announcements').update({ scheduled_at: new Date(Date.now() - 120_000).toISOString() })
      .eq('id', ann.id).throwOnError();

    // Two concurrent schedulers race -> SKIP LOCKED guarantees exactly one publication!
    const [r1, r2] = await Promise.all([sched1.runTick(), sched2.runTick()]);
    expect(r1.announcementsPublished + r2.announcementsPublished).toBe(1);
    await drainOutbox(a.instituteId);
    expect((await db.from('institute_notifications').select('id').eq('announcement_id', ann.id)).data).toHaveLength(1);

    // 2. Schedule individual in-app request, reschedule it, reject cross-institute reschedule.
    const reqSched = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual',
      category: 'student',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: studentId }],
      composition: { mode: 'custom', title: 'Exam Prep', content: 'Bring your ID card' },
      scheduled_at: new Date(Date.now() + 900_000).toISOString(),
      idempotency_key: `sched-ind-${randomUUID()}`,
    }).expect(201)).body.data;
    expect(reqSched.status).toBe('scheduled');
    expect(reqSched.schedule_revision).toBe(1);

    await request(app).post(`${b.base}/communication/requests/${reqSched.request_id}/reschedule`)
      .set(b.headers).send({ scheduled_at: new Date(Date.now() + 1_200_000).toISOString() }).expect(404);

    const resched = (await request(app).post(`${a.base}/communication/requests/${reqSched.request_id}/reschedule`)
      .set(a.headers).send({ scheduled_at: new Date(Date.now() + 1_800_000).toISOString(), expected_schedule_revision: 1 }).expect(200)).body.data;
    expect(resched.schedule_revision).toBe(2);

    // 3. Quiet-hours deferral -> turn quiet hours ON covering current UTC minute -> scheduler defers instead of failing!
    const currentSettings = (await request(app).get(`${a.base}/communication/settings`).set(a.headers).expect(200)).body.data;
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers).send({
      expected_version: currentSettings.version,
      quiet_hours: { enabled: true, start: '00:00', end: '23:59' },
    }).expect(200);

    await db.from('communication_requests').update({ scheduled_at: new Date(Date.now() - 30_000).toISOString() })
      .eq('id', reqSched.request_id).throwOnError();
    const deferredTick = await sched1.runTick();
    expect(deferredTick.requestsDeferred).toBe(1);
    const afterDefer = (await request(app).get(`${a.base}/communication/requests/${reqSched.request_id}`).set(a.headers).expect(200)).body.data;
    expect(afterDefer.status).toBe('scheduled');
    expect(afterDefer.deferred_until).toBeTruthy();

    // Turn quiet hours OFF and clear deferred_until to simulate next eligible window -> executes and notifies student!
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers).send({
      expected_version: currentSettings.version + 1,
      quiet_hours: { enabled: false },
    }).expect(200);
    await db.from('communication_requests').update({ deferred_until: new Date(Date.now() - 5_000).toISOString() })
      .eq('id', reqSched.request_id).throwOnError();
    const execTick = await sched1.runTick();
    expect(execTick.requestsQueued).toBe(1);
    await drainOutbox(a.instituteId);
    expect((await db.from('institute_notifications').select('id').eq('communication_request_id', reqSched.request_id)).data).toHaveLength(1);

    // 4. Scheduled bulk communication cancelled before due time -> zero notifications!
    const cancelSched = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'bulk', category: 'student', channels: ['in_app'], recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: studentId }],
      composition: { mode: 'custom', title: 'Cancelled Scheduled', content: 'Should never send' },
      scheduled_at: new Date(Date.now() + 900_000).toISOString(),
      idempotency_key: `sched-cancel-${randomUUID()}`,
    }).expect(201)).body.data;
    await request(app).post(`${a.base}/communication/requests/${cancelSched.request_id}/cancel`)
      .set(a.headers).send({ reason: 'Obsolete' }).expect(200);
    await db.from('communication_requests').update({ scheduled_at: new Date(Date.now() - 5_000).toISOString() })
      .eq('id', cancelSched.request_id).throwOnError();
    await sched1.runTick();
    expect((await db.from('institute_notifications').select('id').eq('communication_request_id', cancelSched.request_id)).data).toHaveLength(0);

    // 5. Controlled reminder handler: due resource queued once; paid resource suppressed as ALREADY_PAID!
    const dueId = randomUUID();
    const paidId = randomUUID();
    const remRegistry = new ReminderHandlerRegistry();
    remRegistry.register({
      category: 'fee_upcoming',
      listDueResources: async () => [
        { instituteId: a.instituteId, resourceType: 'fee_installment', resourceId: dueId, deadline: new Date(Date.now() + 3600_000), deadlineRevision: '1' },
        { instituteId: a.instituteId, resourceType: 'fee_installment', resourceId: paidId, deadline: new Date(Date.now() + 3600_000), deadlineRevision: '1' },
      ],
      revalidate: async ({ occurrence }) => occurrence.resourceId === paidId
        ? { relevant: false, reasonCode: 'ALREADY_PAID' }
        : { relevant: true, channels: ['in_app'], title: 'Fee due', message: 'Reminder' },
    });
    const remSched = new CommunicationScheduler({ enabled: true, intervalMs: 10_000, batchSize: 10, leaseSeconds: 30 }, remRegistry);
    const rem1 = await remSched.runTick();
    expect(rem1.remindersRecorded).toBe(1);
    expect(rem1.remindersSuppressed).toBe(1);

    // Repeat tick -> idempotent, zero duplicate occurrences recorded!
    const rem2 = await remSched.runTick();
    expect(rem2.remindersRecorded).toBe(0);
    expect(rem2.remindersSuppressed).toBe(0);

    const { data: occs } = await db.from('communication_reminder_occurrences')
      .select('resource_id,status,reason_code')
      .eq('institute_id', a.instituteId)
      .in('resource_id', [dueId, paidId])
      .throwOnError();
    expect(occs).toHaveLength(2);
    expect(occs!.find((o) => o.resource_id === dueId)?.status).toBe('queued');
    expect(occs!.find((o) => o.resource_id === paidId)).toMatchObject({ status: 'suppressed', reason_code: 'ALREADY_PAID' });
  });
});
