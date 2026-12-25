import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { signJwt } from '../src/utils/jwt.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { publishOutboxEvent } from '../src/modules/communication/outbox/index.js';
import { createMemberNotifications } from '../src/modules/communication/notifications/member-notifications.service.js';
import { registerMemberNotificationHandlers } from '../src/modules/communication/notifications/member-invitation.handler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { describeLive } from './helpers/live-supabase.js';

describeLive('COM-BE-03 member notification database integration', () => {
  const suffix = randomUUID();
  const eventKeys: string[] = [];
  const notificationKeys: string[] = [];
  const creationKeys: string[] = [];
  afterAll(async () => {
    if (notificationKeys.length) await adminDb().from('institute_notifications').delete().in('event_key', notificationKeys);
    if (creationKeys.length) await adminDb().from('institute_notifications').delete().in('event_key', creationKeys);
    if (eventKeys.length) await adminDb().from('shared_outbox_events').delete().in('idempotency_key', eventKeys);
  });

  it('persists a member notification and completes its outbox event atomically under the current fence', async () => {
    const { data: invitation, error: invitationError } = await adminDb().from('institute_member_invitations')
      .select('id,institute_id').limit(1).maybeSingle();
    expect(invitationError).toBeNull();
    expect(invitation).not.toBeNull();
    const eventKey = `com-be-03.${suffix}`;
    const notificationKey = `member_invitation_issued:${invitation!.id}`;
    eventKeys.push(eventKey);
    notificationKeys.push(notificationKey);
    const published = await publishOutboxEvent({
      institute_id: invitation!.institute_id,
      event_type: 'auth.member_invitation_issued',
      aggregate_type: 'member_invitation',
      aggregate_id: invitation!.id,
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
      adminDb().from('institute_notifications').select('id,member_id,notification_type').eq('institute_id', invitation!.institute_id).eq('event_key', notificationKey).maybeSingle(),
    ]);
    expect(completed?.status).toBe('processed');
    expect(completed?.processed_at).not.toBeNull();
    expect(notification).toMatchObject({ notification_type: 'member_invitation_issued' });
  });

  it('deduplicates recipients and repeated event keys, and rejects cross-institute recipients', async () => {
    const { data: member, error } = await adminDb().from('institute_members').select('id,institute_id').limit(1).single();
    expect(error).toBeNull();
    const key = `com-be-03-create:${suffix}`;
    creationKeys.push(key);
    const input = {
      instituteId: member!.institute_id,
      memberIds: [member!.id, member!.id],
      notificationType: 'member_invitation_issued' as const, title: 'Notification test', message: 'Database notification test',
      eventKey: key, actionData: { resource_type: 'enquiry', resource_id: randomUUID(), action: 'view' } as const,
    };
    await expect(createMemberNotifications(input)).resolves.toEqual({ created_count: 1, recipient_count: 1 });
    await expect(createMemberNotifications(input)).resolves.toEqual({ created_count: 0, recipient_count: 1 });
    const { data: other } = await adminDb().from('institute_members').select('id,institute_id').neq('institute_id', member!.institute_id).limit(1).maybeSingle();
    if (other) {
      await expect(createMemberNotifications({ ...input, memberIds: [other.id] })).rejects.toThrow();
    }
  });

  it('serves list, count, individual, bulk and read-all APIs to an active institute member', async () => {
    const { data: candidates, error } = await adminDb().from('institute_members').select('id,institute_id,auth_id')
      .eq('status', 'active').limit(200);
    expect(error).toBeNull();
    let fixture: { memberId: string; instituteId: string; authId: string; sessionId: string } | undefined;
    for (const candidate of candidates ?? []) {
      const authId = candidate.auth_id;
      if (!authId) continue;
      const { data: account } = await adminDb().from('institute_auth').select('status').eq('id', authId).maybeSingle();
      if (account?.status !== 'active') continue;
      const { data: institute } = await adminDb().from('institutes').select('status').eq('id', candidate.institute_id).maybeSingle();
      if (!institute || institute.status === 'deactivated') continue;
      const { data: unread } = await adminDb().from('institute_notifications').select('id').eq('institute_id', candidate.institute_id)
        .eq('member_id', candidate.id).is('read_at', null).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).limit(1);
      if (unread?.length) continue;
      const { data: session } = await adminDb().from('institute_auth_sessions').select('id').eq('auth_id', authId)
        .is('revoked_at', null).gt('expires_at', new Date().toISOString()).limit(1).maybeSingle();
      if (session?.id) { fixture = { memberId: candidate.id, instituteId: candidate.institute_id, authId, sessionId: session.id }; break; }
    }
    expect(fixture, 'an active local institute member session with no unread notifications is required').toBeDefined();
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const keys = ids.map((id) => `com-be-03-api:${suffix}:${id}`);
    creationKeys.push(...keys);
    await createMemberNotifications({
      instituteId: fixture!.instituteId, memberIds: [fixture!.memberId], notificationType: 'member_invitation_issued',
      title: 'API notification', message: 'CRM notification API test', eventKey: keys[0]!,
    });
    await createMemberNotifications({
      instituteId: fixture!.instituteId, memberIds: [fixture!.memberId], notificationType: 'member_invitation_issued',
      title: 'API notification', message: 'CRM notification API test', eventKey: keys[1]!,
    });
    await createMemberNotifications({
      instituteId: fixture!.instituteId, memberIds: [fixture!.memberId], notificationType: 'member_invitation_issued',
      title: 'API notification', message: 'CRM notification API test', eventKey: keys[2]!,
    });
    const now = Math.floor(Date.now() / 1000);
    const token = signJwt({ sub: fixture!.authId, role: 'authenticated', aud: 'authenticated', iss: 'studentconnect:institute-auth',
      session_id: fixture!.sessionId, iat: now, exp: now + 300, app_metadata: { actor_type: 'institute', institute_id: fixture!.instituteId } }, env.SUPABASE_JWT_SECRET!);
    const app = createApp({ institutesRouter: createInstitutesRouter() });
    const base = `/v1/institutes/${fixture!.instituteId}/notifications`;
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
