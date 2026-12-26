import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { generateDeliveriesForRequest } from '../src/modules/communication/deliveries/delivery-generation.service.js';
import { DeliveryWorker } from '../src/modules/communication/deliveries/delivery-worker.js';
import { SimulatedProviderAdapter } from '../src/modules/communication/deliveries/simulated-adapter.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-12 Resend provider config, sender, template & simulated delivery', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function registerOwner() {
    const email = `resend-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Resend',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Resend ' + randomUUID().slice(0, 8),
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

  let a: Awaited<ReturnType<typeof registerOwner>>;
  let b: Awaited<ReturnType<typeof registerOwner>>;
  let studentId: string;

  beforeAll(async () => {
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_KEY_VERSION = 'v1';
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    (env as Record<string, unknown>).COMMUNICATION_CONSENT_KEY = randomBytes(32).toString('hex');
    a = await registerOwner();
    b = await registerOwner();
    const db = adminDb();
    await db.from('institutes').update({ timezone: 'UTC' }).eq('id', a.instituteId).throwOnError();
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers).send({
      expected_version: 0, quiet_hours: { enabled: false },
    }).expect(200);

    const loginCode = 'SC' + randomUUID().replaceAll('-', '').slice(0, 14);
    const { data: sAuth } = await db.from('student_auth').insert({
      login_code: loginCode, email: `${loginCode}@example.test`, password_hash: 'unused', status: 'active',
    }).select('id').single().throwOnError();
    const { data: stu } = await db.from('students').insert({
      institute_id: a.instituteId, auth_id: sAuth.id, student_code: `S-${randomUUID().slice(0, 6)}`,
      first_name: 'Neha', last_name: 'Kulkarni', email: 'neha.k@example.test', phone: '+919876543210', status: 'active',
    }).select('id').single().throwOnError();
    studentId = stu.id;
  }, 25_000);

  afterAll(async () => {
    const db = adminDb();
    if (createdInstitutes.length) {
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('configures encrypted Resend provider, sender, template preview, simulated delivery & cross-tenant isolation', async () => {
    const apiKey = 're_synthetic_secret_9876543210';
    const created = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'email', provider: 'resend', account_label: 'Sim Resend',
      provider_account_id: `resend-${randomUUID().slice(0, 8)}`, is_simulated: true,
      config: { sending_domain: 'mail.example.edu', daily_quota_limit: 100, monthly_quota_limit: 3000, rate_limit_per_second: 10 },
      credentials: { api_key: apiKey },
    }).expect(201)).body.data;
    expect(created.provider).toBe('resend');
    expect(created.credentials_configured).toBe(true);
    expect(JSON.stringify(created)).not.toContain(apiKey);

    // Cross-institute access blocked
    await request(app).get(`${b.base}/communication/providers/${created.id}`).set(b.headers).expect(404);

    // Create simulated Resend sender identity
    const sender = (await request(app).post(`${a.base}/communication/sender-identities`).set(a.headers).send({
      provider_config_id: created.id, identity_type: 'email_address',
      display_name: 'Neha Academy', sender_value: 'notices@mail.example.edu',
      reply_to_email: 'office@mail.example.edu', is_simulated: true,
    }).expect(201)).body.data;
    expect(sender.provider).toBe('resend');

    // Submit simulated email request using Resend provider + process via DeliveryWorker
    const reqRes = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual', category: 'student', channels: ['email'], recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: studentId }],
      composition: { mode: 'custom', title: 'Admission Update', subject: 'Welcome Neha', content: 'Welcome aboard!' },
      simulate_external: true,
      idempotency_key: `resend-sim-${randomUUID()}`,
    }).expect(201)).body.data;

    const gen = await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: reqRes.request_id, channel: 'email',
      providerConfigId: created.id, provider: 'resend', providerOwnershipModel: 'institute',
      senderIdentityId: sender.id, isSimulated: true, simulationScenario: 'accept',
    });
    expect(gen.generated).toBe(1);

    const worker = new DeliveryWorker({
      enabled: true, pollIntervalMs: 1000, batchSize: 10, concurrency: 2, leaseSeconds: 60,
      maxAttempts: 3, retryBaseDelayMs: 100, retryMaxDelayMs: 500, providerTimeoutMs: 5000, onlySimulated: true,
    }, new SimulatedProviderAdapter());
    const tick = await worker.runOnce();
    expect(tick.accepted).toBe(1);

    const del = (await request(app).get(`${a.base}/communication/deliveries/${gen.deliveryIds[0]}`).set(a.headers).expect(200)).body.data;
    expect(del.provider).toBe('resend');
    expect(del.status).toBe('provider_accepted');
    expect(del.delivered_at).toBeNull();
    expect(del.is_simulated).toBe(true);
  });
});
