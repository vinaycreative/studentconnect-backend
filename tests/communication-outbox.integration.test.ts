import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { createClient } from '@supabase/supabase-js';
import { afterAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { publishOutboxEvent } from '../src/modules/communication/outbox/index.js';
import { getRegistrationRefs } from './helpers/registration.js';
import { describeLive } from './helpers/live-supabase.js';

const live = describeLive;

live('COM-BE-01 transactional outbox (local Supabase integration)', () => {
  const suffix = randomUUID().slice(0, 8);
  const app = createApp({ institutesRouter: createInstitutesRouter({
    sendActivation: () => undefined,
    rateLimitEnabled: false,
  }) });
  let instituteId: string | undefined;
  let authId: string | undefined;
  const eventKeys: string[] = [];

  afterAll(async () => {
    if (eventKeys.length) await adminDb().from('shared_outbox_events').delete().in('idempotency_key', eventKeys);
    if (instituteId) await adminDb().from('institutes').update({ status: 'deactivated' }).eq('id', instituteId);
    if (authId) await adminDb().from('institute_auth').update({ status: 'disabled' }).eq('id', authId);
  });

  it('creates tenant and platform events once, rejects conflicts, and denies client access', async () => {
    const email = `com-be-01-${suffix}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Outbox', last_name: 'Test', email, phone: `+9191${String(randomInt(10_000_000, 99_999_999))}`,
      institute_name: `Outbox ${suffix}`, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    instituteId = refs.instituteId;
    authId = refs.authId;

    const tenantKey = `com-be-01.tenant:${suffix}`;
    eventKeys.push(tenantKey);
    const tenantInput = {
      institute_id: refs.instituteId,
      event_type: 'enquiry.created' as const,
      aggregate_type: 'student_enquiry',
      aggregate_id: randomUUID(),
      payload: { source: 'website' as const },
      idempotency_key: tenantKey,
    };
    const first = await publishOutboxEvent(tenantInput);
    const duplicate = await publishOutboxEvent(tenantInput);
    expect(first).toMatchObject({ inserted: true, event_status: 'pending' });
    expect(duplicate).toMatchObject({ event_id: first.event_id, inserted: false });
    await expect(publishOutboxEvent({ ...tenantInput, payload: { source: 'api' } }))
      .rejects.toThrow('different event content');

    const platformKey = `com-be-01.platform:${suffix}`;
    eventKeys.push(platformKey);
    const platformEvent = await publishOutboxEvent({
      institute_id: null,
      event_type: 'platform.subscription.expired',
      aggregate_type: 'platform_subscription',
      aggregate_id: randomUUID(),
      idempotency_key: platformKey,
    });
    expect(platformEvent).toMatchObject({ inserted: true, event_status: 'pending' });

    await expect(publishOutboxEvent({
      institute_id: randomUUID(),
      event_type: 'enquiry.created',
      aggregate_type: 'student_enquiry',
      aggregate_id: randomUUID(),
      idempotency_key: `com-be-01.invalid-tenant:${suffix}`,
    })).rejects.toThrow('Unable to publish communication outbox event');

    const { data: row, error } = await adminDb().from('shared_outbox_events')
      .select('institute_id,event_type,status,attempt_count,available_at,locked_until,locked_by,fencing_token,processed_at')
      .eq('id', first.event_id).single();
    expect(error).toBeNull();
    expect(row).toMatchObject({
      institute_id: refs.instituteId, event_type: 'enquiry.created', status: 'pending',
      attempt_count: 0, locked_until: null, locked_by: null, fencing_token: 0, processed_at: null,
    });
    expect(row?.available_at).toBeTruthy();

    const publicClient = createClient(env.SUPABASE_URL!, env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const directRead = await publicClient.from('shared_outbox_events').select('id').limit(1);
    expect(directRead.error).toBeTruthy();
    const publicRpc = await publicClient.rpc('service_publish_outbox_event', {
      p_institute_id: refs.instituteId,
      p_event_type: 'enquiry.created',
      p_aggregate_type: 'student_enquiry',
      p_aggregate_id: randomUUID(),
      p_event_version: 1,
      p_payload: {},
      p_idempotency_key: `com-be-01.anon:${suffix}`,
      p_available_at: null,
    });
    expect(publicRpc.error).toBeTruthy();
  });
});
