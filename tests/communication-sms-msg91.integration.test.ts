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

describeLive('COM-BE-13 MSG91 SMS config, sender, template, preview & simulated delivery', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function registerOwner() {
    const email = `sms-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Sms',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Sms ' + randomUUID().slice(0, 8),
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
  let student1Id: string;
  let student2Id: string;
  let sysSmsTemplateId: string;
  let sysSmsTemplateKey: string;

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
      channels: { sms: true },
    }).expect(200);

    for (const [idx, phone] of [[1, '+919876543210'], [2, '+919876543211']] as const) {
      const loginCode = 'SC' + randomUUID().replaceAll('-', '').slice(0, 14);
      const { data: sAuth } = await db.from('student_auth').insert({
        login_code: loginCode, email: `${loginCode}@example.test`, password_hash: 'unused', status: 'active',
      }).select('id').single().throwOnError();
      const { data: stu } = await db.from('students').insert({
        institute_id: a.instituteId, auth_id: sAuth.id, student_code: `SMS-${idx}-${randomUUID().slice(0, 5)}`,
        first_name: `Student${idx}`, last_name: 'Patil', email: `s${idx}-${randomUUID().slice(0, 6)}@example.test`,
        phone, status: 'active',
      }).select('id').single().throwOnError();
      if (idx === 1) student1Id = stu.id;
      else student2Id = stu.id;
    }

    const { data: tpl } = await db
      .from('communication_templates')
      .select('id,template_key')
      .eq('ownership_model', 'system')
      .eq('channel', 'sms')
      .eq('status', 'active')
      .eq('language', 'en')
      .limit(1)
      .single()
      .throwOnError();
    sysSmsTemplateId = tpl.id;
    sysSmsTemplateKey = tpl.template_key;
  }, 25_000);

  afterAll(async () => {
    const db = adminDb();
    if (createdInstitutes.length) {
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('configures encrypted MSG91 SMS provider, DLT sender, template approval, preview segments, and simulated delivery lifecycle', async () => {
    const authKey = 'msg91_synthetic_authkey_987654321';
    const provider = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'sms',
      provider: 'msg91',
      account_label: 'Sim MSG91 SMS',
      provider_account_id: `msg91-sms-${randomUUID().slice(0, 8)}`,
      is_simulated: true,
      config: {
        route: 'transactional',
        country_code: '91',
        region: 'IN',
        dlt_entity_id: '1201159999999999999',
        daily_quota_limit: 5000,
        rate_limit_per_second: 10,
      },
      credentials: { auth_key: authKey },
    }).expect(201)).body.data;
    expect(provider.provider).toBe('msg91');
    expect(provider.channel).toBe('sms');
    expect(provider.credentials_configured).toBe(true);
    expect(JSON.stringify(provider)).not.toContain(authKey);

    // Cross-institute access blocked
    await request(app).get(`${b.base}/communication/providers/${provider.id}`).set(b.headers).expect(404);

    // Create simulated SMS sender identity with DLT metadata
    const sender = (await request(app).post(`${a.base}/communication/sender-identities`).set(a.headers).send({
      provider_config_id: provider.id,
      identity_type: 'sms_sender_id',
      display_name: 'Apex Academy SMS',
      sender_value: 'APEXAC',
      metadata: { principal_entity_id: '1201159999999999999', route: 'transactional' },
      is_simulated: true,
    }).expect(201)).body.data;
    expect(sender.provider).toBe('msg91');
    expect(sender.sender_value).toBe('APEXAC');

    // Create simulated DLT template approval bound to exact template/provider/sender (initially unapproved!)
    const approval = (await request(app).post(`${a.base}/communication/templates/approvals`).set(a.headers).send({
      template_id: sysSmsTemplateId,
      provider_config_id: provider.id,
      sender_identity_id: sender.id,
      provider_template_ref: '1207169999999999999',
      provider_template_category: 'transactional',
      is_simulated: true,
    }).expect(201)).body.data;
    expect(approval.provider_template_ref).toBe('1207169999999999999');

    // Submitting SMS BEFORE approval is established must fail closed (400 TEMPLATE_APPROVAL_REQUIRED)
    const unapprovedRes = await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'individual',
      category: 'student',
      channels: ['sms'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: student1Id }],
      composition: { mode: 'template', template_key: sysSmsTemplateKey, template_id: sysSmsTemplateId, language: 'en' },
      simulate_external: true,
      idempotency_key: `sms-unapproved-${randomUUID()}`,
    }).expect(400);
    expect(unapprovedRes.body.error.code).toBe('TEMPLATE_APPROVAL_REQUIRED');

    // Also approve sender identity (simulated) and select default SMS sender + provider so resolver finds the exact approval scope
    await request(app).post(`${a.base}/communication/sender-identities/${sender.id}/simulate-verification`).set(a.headers).send({
      expected_version: sender.version_number ?? 1,
      outcome: 'verified',
    }).expect(200);
    await request(app).post(`${a.base}/communication/sender-identities/${sender.id}/activate`).set(a.headers).send({
      expected_version: (sender.version_number ?? 1) + 1,
    }).expect(200);
    await request(app).post(`${a.base}/communication/providers/${provider.id}/activate`).set(a.headers).send({
      expected_version: provider.version_number ?? 1,
    }).expect(200);
    await request(app).post(`${a.base}/communication/providers/select`).set(a.headers).send({
      expected_version: 1,
      channel: 'sms',
      provider_config_id: provider.id,
    }).expect(200);
    await request(app).put(`${a.base}/communication/sender-identities/defaults`).set(a.headers).send({
      channel: 'sms',
      provider_config_id: provider.id,
      sender_identity_id: sender.id,
    }).expect(200);
    await request(app).post(`${a.base}/communication/templates/approvals/${approval.id}/simulate-outcome`).set(a.headers).send({
      expected_version: approval.version_number ?? 1,
      outcome: 'approved',
      provider_template_ref: '1207169999999999999',
    }).expect(200);

    // Custom SMS content must be blocked (cannot bypass template approval)
    await request(app).post(`${a.base}/communication/preview`).set(a.headers).send({
      request_type: 'individual',
      category: 'student',
      channels: ['sms'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: student1Id }],
      composition: { mode: 'custom', title: 'Bypass', content: 'Freeform SMS' },
    }).expect(400);

    // Template preview returns SMS encoding & segment estimate (English GSM-7)
    const previewEn = (await request(app).post(`${a.base}/communication/preview`).set(a.headers).send({
      request_type: 'individual',
      category: 'student',
      channels: ['sms'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: student1Id }],
      composition: { mode: 'template', template_key: sysSmsTemplateKey, template_id: sysSmsTemplateId, language: 'en' },
    }).expect(200)).body.data;
    if (previewEn.channel_readiness.sms.sample_rendered) {
      expect(previewEn.channel_readiness.sms.sms_estimate.encoding).toBe('GSM-7');
      expect(previewEn.channel_readiness.sms.sms_estimate.segments).toBeGreaterThanOrEqual(1);
    }

    // Submit simulated bulk SMS request to 2 students
    const bulkHttp = await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
      request_type: 'bulk',
      category: 'student',
      channels: ['sms'],
      recipient_categories: ['student'],
      targets: [
        { audience_type: 'student', student_id: student1Id },
        { audience_type: 'student', student_id: student2Id },
      ],
      composition: { mode: 'template', template_key: sysSmsTemplateKey, template_id: sysSmsTemplateId, language: 'en' },
      simulate_external: true,
      idempotency_key: `sms-bulk-${randomUUID()}`,
    });
    expect(bulkHttp.status, JSON.stringify(bulkHttp.body)).toBe(201);
    const bulkReq = bulkHttp.body.data;

    // Real SMS delivery generation strictly blocked
    await expect(generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: bulkReq.request_id, channel: 'sms',
      providerConfigId: provider.id, provider: 'msg91', providerOwnershipModel: 'institute',
      senderIdentityId: sender.id, templateId: sysSmsTemplateId, templateApprovalId: approval.id,
      isSimulated: false,
    })).rejects.toThrow();

    // Generate simulated deliveries (2 students)
    const gen = await generateDeliveriesForRequest({
      instituteId: a.instituteId, requestId: bulkReq.request_id, channel: 'sms',
      providerConfigId: provider.id, provider: 'msg91', providerOwnershipModel: 'institute',
      senderIdentityId: sender.id, templateId: sysSmsTemplateId, templateApprovalId: approval.id,
      isSimulated: true, simulationScenario: 'accept',
    });
    expect(gen.generated).toBe(2);

    const workerCfg = {
      enabled: true, pollIntervalMs: 1000, batchSize: 10, concurrency: 2, leaseSeconds: 60,
      maxAttempts: 3, retryBaseDelayMs: 100, retryMaxDelayMs: 500, providerTimeoutMs: 5000, onlySimulated: true,
    };
    const sim = new SimulatedProviderAdapter();
    sim.setScenarios(gen.deliveryIds[0]!, ['accept']);
    sim.setScenarios(gen.deliveryIds[1]!, ['deliver']);

    const worker = new DeliveryWorker(workerCfg, sim);
    const tick = await worker.runOnce();
    expect(tick.accepted).toBe(1);
    expect(tick.delivered).toBe(1);

    const d0 = (await request(app).get(`${a.base}/communication/deliveries/${gen.deliveryIds[0]}`).set(a.headers).expect(200)).body.data;
    const d1 = (await request(app).get(`${a.base}/communication/deliveries/${gen.deliveryIds[1]}`).set(a.headers).expect(200)).body.data;
    expect(d0.provider).toBe('msg91');
    expect(d0.status).toBe('provider_accepted');
    expect(d0.delivered_at).toBeNull();
    expect(d1.status).toBe('delivered');
    expect(d1.is_simulated).toBe(true);

    // Cross-institute delivery access rejected
    await request(app).get(`${b.base}/communication/deliveries/${gen.deliveryIds[0]}`).set(b.headers).expect(404);

    // Verify rate-limit retry, balance exhaustion, missing DLT approval, and uncertain outcomes
    const scenarioList = [
      ['rate_limited', 'retry_scheduled', 'PROVIDER_RATE_LIMITED'],
      ['balance_exhausted', 'failed', 'PROVIDER_BALANCE_EXHAUSTED'],
      ['missing_dlt_approval', 'failed', 'DLT_APPROVAL_MISSING'],
      ['timeout_uncertain', 'uncertain', 'PROVIDER_TIMEOUT_UNKNOWN'],
    ] as const;

    for (const [scenario, expectedStatus, expectedCode] of scenarioList) {
      const r = (await request(app).post(`${a.base}/communication/requests`).set(a.headers).send({
        request_type: 'individual', category: 'student', channels: ['sms'], recipient_categories: ['student'],
        targets: [{ audience_type: 'student', student_id: student1Id }],
        composition: { mode: 'template', template_key: sysSmsTemplateKey, template_id: sysSmsTemplateId, language: 'en' },
        simulate_external: true,
        idempotency_key: `sms-${scenario}-${randomUUID()}`,
      }).expect(201)).body.data;
      const g = await generateDeliveriesForRequest({
        instituteId: a.instituteId, requestId: r.request_id, channel: 'sms',
        providerConfigId: provider.id, provider: 'msg91', providerOwnershipModel: 'institute',
        senderIdentityId: sender.id, templateId: sysSmsTemplateId, templateApprovalId: approval.id,
        isSimulated: true, simulationScenario: scenario,
      });
      await worker.runOnce();
      const row = (await request(app).get(`${a.base}/communication/deliveries/${g.deliveryIds[0]}`).set(a.headers).expect(200)).body.data;
      expect(row.status).toBe(expectedStatus);
      expect(row.last_error_code).toBe(expectedCode);
    }
  });
});
