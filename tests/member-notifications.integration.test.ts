import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { signJwt } from '../src/utils/jwt.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { publishOutboxEvent } from '../src/modules/communication/outbox/index.js';
import { createMemberNotifications } from '../src/modules/communication/notifications/member-notifications.service.js';
import { registerMemberNotificationHandlers } from '../src/modules/communication/notifications/member-invitation.handler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-03 member notification database integration', () => {
  const suffix = randomUUID();
  const eventKeys: string[] = [];
  const notificationKeys: string[] = [];
  const creationKeys: string[] = [];
  const createdInstitutes: string[] = [];
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  let primary: { authId: string; instituteId: string; ownerMemberId: string; mainBranchId: string };
  let other: { authId: string; instituteId: string; ownerMemberId: string; mainBranchId: string };
  let invitationId: string;

  async function registerOwner(label: string) {
    const email = `mem-notif-${label}-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Notif',
      last_name: label,
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: `Notif ${label} ${randomUUID().slice(0, 8)}`,
      city: 'Pune',
      state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    await request(app).post('/v1/institutes/activate').send({
      token: notices.find((n) => n.authId === refs.authId)!.token,
      password: 'OwnerPassword123!',
    }).expect(200);
    return refs;
  }

  beforeAll(async () => {
    primary = await registerOwner('Primary');
    other = await registerOwner('Other');
    const db = adminDb();
    const { data: invitedMember } = await db.from('institute_members').insert({
      institute_id: primary.instituteId,
      first_name: 'Invited',
      last_name: 'Staff',
      email: `invited-${suffix}@example.test`,
      status: 'active',
    }).select('id').single().throwOnError();
    const { data: inv } = await db.from('institute_member_invitations').insert({
      institute_id: primary.instituteId,
      member_id: invitedMember.id,
      email: `invited-${suffix}@example.test`,
      token_hash: `hash-${suffix}`,
      status: 'pending',
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      invited_by_member_id: primary.ownerMemberId,
    }).select('id').single().throwOnError();
    invitationId = inv.id;
  }, 30_000);

  afterAll(async () => {
    if (notificationKeys.length) await adminDb().from('institute_notifications').delete().in('event_key', notificationKeys);
    if (creationKeys.length) await adminDb().from('institute_notifications').delete().in('event_key', creationKeys);
    if (eventKeys.length) await adminDb().from('shared_outbox_events').delete().in('idempotency_key', eventKeys);
    if (createdInstitutes.length) await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
  });

  it('persists a member notification and completes its outbox event atomically under the current fence', async () => {
    const eventKey = `com-be-03.${suffix}`;
    const notificationKey = `member_invitation_issued:${invitationId}`;
    eventKeys.push(eventKey);
    notificationKeys.push(notificationKey);
    const published = await publishOutboxEvent({
      institute_id: primary.instituteId,
      event_type: 'auth.member_invitation_issued',
      aggregate_type: 'member_invitation',
      aggregate_id: invitationId,
      idempotency_key: eventKey,
    });
    const workerId = `com-be-03-${suffix}`;
    const fencingToken = 31;
    const { error: claimError } = await adminDb().from('shared_outbox_events').update({
      status: 'processing', locked_by: workerId, locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: fencingToken,
    }).eq('id', published.event_id).eq('status', 'pending');
    expect(claimError).toBeNull();
    const { data: event, error: eventError } = await adminDb().from('shared_outbox_events').select('*').eq('id', published.event_id).single();
    expect(eventError).toBeNull();
    const registry = new CommunicationHandlerRegistry();
    registerMemberNotificationHandlers(registry);
    const resolved = registry.resolve({ ...event!, status: 'processing', locked_by: workerId, fencing_token: fencingToken });
    expect(resolved.kind).toBe('handler');
    if (resolved.kind !== 'handler') return;
    const outcome = await resolved.execute({ ...event!, status: 'processing', locked_by: workerId, fencing_token: fencingToken }, {
      workerId, attempt: 1, signal: new AbortController().signal,
    });
    expect(outcome).toEqual({ kind: 'completed_atomically' });
    const [{ data: completed }, { data: notification }] = await Promise.all([
      adminDb().from('shared_outbox_events').select('status,processed_at').eq('id', published.event_id).single(),
      adminDb().from('institute_notifications').select('id,member_id,notification_type').eq('institute_id', primary.instituteId).eq('event_key', notificationKey).maybeSingle(),
    ]);
    expect(completed?.status).toBe('processed');
    expect(completed?.processed_at).not.toBeNull();
    expect(notification).toMatchObject({ notification_type: 'member_invitation_issued' });
  });

  it('deduplicates recipients and repeated event keys, and rejects cross-institute recipients', async () => {
    const key = `com-be-03-create:${suffix}`;
    creationKeys.push(key);
    const input = {
      instituteId: primary.instituteId,
      memberIds: [primary.ownerMemberId, primary.ownerMemberId],
      notificationType: 'member_invitation_issued' as const, title: 'Notification test', message: 'Database notification test',
      eventKey: key, actionData: { resource_type: 'enquiry', resource_id: randomUUID(), action: 'view' } as const,
    };
    await expect(createMemberNotifications(input)).resolves.toEqual({ created_count: 1, recipient_count: 1 });
    await expect(createMemberNotifications(input)).resolves.toEqual({ created_count: 0, recipient_count: 1 });
    await expect(createMemberNotifications({ ...input, memberIds: [other.ownerMemberId] })).rejects.toThrow();
  });

  it('serves list, count, individual, bulk and read-all APIs to an active institute member', async () => {
    const { data: otherSession } = await adminDb().from('institute_auth_sessions').select('id')
      .eq('auth_id', other.authId).is('revoked_at', null).gt('expires_at', new Date().toISOString())
      .limit(1).single().throwOnError();
    const fixture = { memberId: other.ownerMemberId, instituteId: other.instituteId, authId: other.authId, sessionId: otherSession.id };
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const keys = ids.map((id) => `com-be-03-api:${suffix}:${id}`);
    creationKeys.push(...keys);
    await createMemberNotifications({
      instituteId: fixture.instituteId, memberIds: [fixture.memberId], notificationType: 'member_invitation_issued',
      title: 'API notification', message: 'CRM notification API test', eventKey: keys[0]!,
    });
    await createMemberNotifications({
      instituteId: fixture.instituteId, memberIds: [fixture.memberId], notificationType: 'member_invitation_issued',
      title: 'API notification', message: 'CRM notification API test', eventKey: keys[1]!,
    });
    await createMemberNotifications({
      instituteId: fixture.instituteId, memberIds: [fixture.memberId], notificationType: 'member_invitation_issued',
      title: 'API notification', message: 'CRM notification API test', eventKey: keys[2]!,
    });
    const now = Math.floor(Date.now() / 1000);
    const token = signJwt({ sub: fixture.authId, role: 'authenticated', aud: 'authenticated', iss: 'studentconnect:institute-auth',
      session_id: fixture.sessionId, iat: now, exp: now + 300, app_metadata: { actor_type: 'institute', institute_id: fixture.instituteId } }, env.SUPABASE_JWT_SECRET!);
    const base = `/v1/institutes/${fixture.instituteId}/notifications`;
    const listed = await request(app).get(base).query({ notification_type: 'member_invitation_issued', limit: 10 }).set('Authorization', `Bearer ${token}`).expect(200);
    expect(listed.body.data.notifications).toHaveLength(3);
    const firstId = listed.body.data.notifications[0].id as string;
    const otherIds = listed.body.data.notifications.slice(1).map((row: { id: string }) => row.id);
    await request(app).get(`${base}/unread-count`).query({ notification_type: 'member_invitation_issued' }).set('Authorization', `Bearer ${token}`).expect(200).expect(({ body }) => expect(body.data.unread_count).toBe(3));
    const firstRead = await request(app).patch(`${base}/${firstId}/read`).set('Authorization', `Bearer ${token}`).expect(200);
    const repeatedRead = await request(app).patch(`${base}/${firstId}/read`).set('Authorization', `Bearer ${token}`).expect(200);
    expect(repeatedRead.body.data.read_at).toBe(firstRead.body.data.read_at);
    await request(app).post(`${base}/read`).set('Authorization', `Bearer ${token}`).send({ notification_ids: [...otherIds, otherIds[0]] }).expect(200).expect(({ body }) => expect(body.data.updated_count).toBe(2));
    await request(app).post(`${base}/read-all`).set('Authorization', `Bearer ${token}`).expect(200).expect(({ body }) => expect(body.data.updated_count).toBe(0));
    await request(app).get(`${base}/unread-count`).set('Authorization', `Bearer ${token}`).expect(200).expect(({ body }) => expect(body.data.unread_count).toBe(0));
  });
});
