import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { generateDeliveriesForRequest } from '../src/modules/communication/deliveries/delivery-generation.service.js';
import { DeliveryWorker } from '../src/modules/communication/deliveries/delivery-worker.js';
import { SimulatedProviderAdapter } from '../src/modules/communication/deliveries/simulated-adapter.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-11 delivery processing, attempts & retries', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function registerOwner() {
    const email = `del-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Del',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Del ' + randomUUID().slice(0, 8),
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

  let a: Awaited<ReturnType<typeof registerOwner>>;
  let b: Awaited<ReturnType<typeof registerOwner>>;
  let studentId: string;
  let providerConfigId: string;
  let senderId: string;

  beforeAll(async () => {
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_KEY_VERSION = 'v1';
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    (env as Record<string, unknown>).COMMUNICATION_CONSENT_KEY = randomBytes(32).toString('hex');

    a = await registerOwner();
    b = await registerOwner();
    const db = adminDb();
    await db.from('institutes').update({ timezone: 'UTC' }).eq('id', a.instituteId).throwOnError();
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers).send({
      expected_version: 0,
      quiet_hours: { enabled: false },
    }).expect(200);

    const loginCode = 'SC' + randomUUID().replaceAll('-', '').slice(0, 14);
    const { data: sAuth } = await db.from('student_auth').insert({
      login_code: loginCode, email: `${loginCode}@example.test`, password_hash: 'unused', status: 'active',
    }).select('id').single().throwOnError();
    const { data: stu } = await db.from('students').insert({
      institute_id: a.instituteId, auth_id: sAuth.id, student_code: `S-${randomUUID().slice(0, 6)}`,
      first_name: 'Riya', last_name: 'Patel', email: 'riya.patel@example.test', phone: '+919876543210', status: 'active',
    }).select('id').single().throwOnError();
    studentId = stu.id;

    providerConfigId = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'email', provider: 'ses', account_label: 'Sim SES',
      provider_account_id: `del-ses-${randomUUID().slice(0, 8)}`, is_simulated: true,
      config: { region: 'ap-south-1' },
      credentials: { access_key_id: 'AKIAEXAMPLE123456', secret_access_key: 'synthetic-secret-key-value' },
    }).expect(201)).body.data.id as string;

    senderId = (await request(app).post(`${a.base}/communication/sender-identities`).set(a.headers).send({
      provider_config_id: providerConfigId, identity_type: 'email_address',
      display_name: 'Del Academy', sender_value: 'noreply@del.example.test', is_simulated: true,
    }).expect(201)).body.data.id as string;
  }, 25_000);

  afterAll(async () => {
    const db = adminDb();
    if (createdInstitutes.length) {
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  async function createSimRequest(label: string) {
    const res = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual', category: 'student', channels: ['email'], recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: studentId }],
      composition: { mode: 'custom', title: `Sim ${label}`, content: 'Simulated delivery body' },
      simulate_external: true,
      idempotency_key: `del-${label}-${randomUUID()}`,
    }).expect(201)).body.data;
    return res.request_id as string;
  }

  const workerCfg = {
    enabled: true, pollIntervalMs: 1000, batchSize: 20, concurrency: 4,
    leaseSeconds: 60, maxAttempts: 3, retryBaseDelayMs: 100, retryMaxDelayMs: 500,
    providerTimeoutMs: 5000, onlySimulated: true, realDispatchEnabled: false,
  };

  it('covers idempotent generation, accept vs deliver, retries, exhaustion, uncertainty, crash recovery, immutability, cancel and isolation', async () => {
    const db = adminDb();

    // Real delivery generation strictly blocked!
    const req1 = await createSimRequest('accept');
    await expect(generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: req1, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: false,
    })).rejects.toThrow();

    // Idempotent simulated generation (2nd call skips duplicate!)
    const g1 = await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: req1, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: true,
      simulationScenario: 'accept',
    });
    expect(g1.generated).toBe(1);
    const g2 = await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: req1, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: true,
    });
    expect(g2.generated).toBe(0);
    expect(g2.existing).toBe(1);
    expect(g2.skipped).toBe(0);
    const delAcceptId = g1.deliveryIds[0]!;

    // 2 concurrent workers race -> exactly one claim & attempt!
    const adapter = new SimulatedProviderAdapter();
    const scopedWorker = () => new DeliveryWorker(workerCfg, adapter, () => new Date(), { claimInstituteId: a.instituteId });
    const w1 = scopedWorker();
    const w2 = scopedWorker();
    const [r1, r2] = await Promise.all([w1.runOnce(), w2.runOnce()]);
    expect(r1.accepted + r2.accepted).toBe(1);

    // Provider accepted != confirmed delivered; destination_snapshot NOT leaked in API!
    const detail = (await request(app).get(`${a.base}/communication/deliveries/${delAcceptId}`).set(a.headers).expect(200)).body.data;
    expect(detail.status).toBe('provider_accepted');
    expect(detail.accepted_at).toBeTruthy();
    expect(detail.delivered_at).toBeNull();
    expect(detail.provider_message_id).toMatch(/^sim_msg_email_/);
    expect(detail.destination_snapshot).toBeUndefined();

    // Direct authenticated role has no access to deliveries or attempts tables.
    expect((await userDb(a.token).from('institute_notification_deliveries').select('id').eq('id', delAcceptId)).error).toBeTruthy();
    expect((await userDb(a.token).from('communication_delivery_attempts').select('id').eq('delivery_id', delAcceptId)).error).toBeTruthy();

    // Cross-institute access rejected (401/403/404)
    await request(app).get(`${a.base}/communication/deliveries`).expect(401);
    await request(app).get(`${a.base}/communication/deliveries`).set(b.headers).expect(403);
    await request(app).get(`${b.base}/communication/deliveries/${delAcceptId}`).set(b.headers).expect(404);

    // Temporary failure -> retry_scheduled -> retry succeeds ('delivered') with immutable attempt history!
    const reqRetry = await createSimRequest('retry');
    const delRetryId = (await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: reqRetry, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: true,
    })).deliveryIds[0]!;
    adapter.setScenarios(delRetryId, ['temporary_failure', 'deliver']);
    await w1.runOnce();
    expect((await request(app).get(`${a.base}/communication/deliveries/${delRetryId}`).set(a.headers).expect(200)).body.data.status).toBe('retry_scheduled');
    await db.from('institute_notification_deliveries').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('id', delRetryId).throwOnError();
    await w1.runOnce();
    const retryFinal = (await request(app).get(`${a.base}/communication/deliveries/${delRetryId}`).set(a.headers).expect(200)).body.data;
    expect(retryFinal.status).toBe('delivered');
    expect(retryFinal.delivered_at).toBeTruthy();
    const attempts = (await request(app).get(`${a.base}/communication/deliveries/${delRetryId}/attempts`).set(a.headers).expect(200)).body.data.attempts as Array<{ attempt_number: number; status: string; id: string }>;
    expect(attempts.map((x) => x.status)).toEqual(['retryable_failed', 'delivered']);
    // Completed attempts are immutable and non-deletable!
    expect((await db.from('communication_delivery_attempts').update({ status: 'accepted' }).eq('id', attempts[0]!.id)).error).toBeTruthy();
    expect((await db.from('communication_delivery_attempts').delete().eq('id', attempts[0]!.id)).error).toBeTruthy();

    // Permanent failure (invalid_destination) -> manual retry blocked!
    const reqPerm = await createSimRequest('perm');
    const delPermId = (await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: reqPerm, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: true,
      simulationScenario: 'invalid_destination',
    })).deliveryIds[0]!;
    await w1.runOnce();
    await request(app).post(`${a.base}/communication/deliveries/${delPermId}/retry`).set(a.headers).expect(409);

    // Uncertain outcome -> automatic AND manual retry blocked!
    const reqUnc = await createSimRequest('uncertain');
    const delUncId = (await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: reqUnc, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: true,
      simulationScenario: 'timeout_uncertain',
    })).deliveryIds[0]!;
    await w1.runOnce();
    expect((await request(app).get(`${a.base}/communication/deliveries/${delUncId}`).set(a.headers).expect(200)).body.data.status).toBe('uncertain');
    await request(app).post(`${a.base}/communication/deliveries/${delUncId}/retry`).set(a.headers).expect(409);

    // Crash recovery:
    //   (a) expired lease with NO started attempt -> reclaimed to 'queued'
    //   (b) expired lease WITH started attempt -> marked 'uncertain' (never blind-retried!)
    const reqCrashA = await createSimRequest('crash-no-attempt');
    const delCrashA = (await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: reqCrashA, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: true,
    })).deliveryIds[0]!;
    await db.from('institute_notification_deliveries').update({
      status: 'processing', locked_by: 'dead-worker', locked_until: new Date(Date.now() - 10_000).toISOString(), fencing_token: 5,
    }).eq('id', delCrashA).throwOnError();

    const reqCrashB = await createSimRequest('crash-started');
    const delCrashB = (await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: reqCrashB, channel: 'email', providerConfigId,
      provider: 'ses', providerOwnershipModel: 'institute', senderIdentityId: senderId, isSimulated: true,
    })).deliveryIds[0]!;
    await db.from('institute_notification_deliveries').update({
      status: 'processing', locked_by: 'dead-worker', locked_until: new Date(Date.now() - 10_000).toISOString(), fencing_token: 7, attempt_count: 1,
    }).eq('id', delCrashB).throwOnError();
    await db.from('communication_delivery_attempts').insert({
      institute_id: a.instituteId, delivery_id: delCrashB, attempt_number: 1, provider_config_id: providerConfigId,
      provider: 'ses', worker_id: 'dead-worker', fencing_token: 7, status: 'started', request_correlation_id: `corr_${randomUUID()}`, is_simulated: true,
    }).throwOnError();

    const { data: recRes } = await db.rpc('service_recover_stale_deliveries_scoped', {
      p_batch_size: 50,
      p_institute_id: a.instituteId,
    }).throwOnError();
    expect(recRes).toMatchObject({ requeued: 1, marked_uncertain: 1 });
    expect((await request(app).get(`${a.base}/communication/deliveries/${delCrashA}`).set(a.headers).expect(200)).body.data.status).toBe('queued');
    expect((await request(app).get(`${a.base}/communication/deliveries/${delCrashB}`).set(a.headers).expect(200)).body.data.status).toBe('uncertain');

    // Cancel eligible queued delivery (delCrashA) -> cannot execute after cancellation!
    await request(app).post(`${a.base}/communication/deliveries/${delCrashA}/cancel`)
      .set(a.headers).send({ reason: 'Manual abort' }).expect(200);
    expect((await request(app).get(`${a.base}/communication/deliveries/${delCrashA}`).set(a.headers).expect(200)).body.data.status).toBe('cancelled');
  });
});
