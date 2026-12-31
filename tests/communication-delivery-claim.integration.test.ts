import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { ResendEmailAdapter } from '../src/modules/communication/deliveries/email/resend-adapter.js';
import { DeliveryWorker } from '../src/modules/communication/deliveries/delivery-worker.js';
import { parseDeliveryWorkerConfig } from '../src/modules/communication/deliveries/config.js';
import { encryptCredentialEnvelope, loadCredentialKeyRing } from '../src/modules/communication/providers/crypto.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-43A scoped managed Resend delivery claim', () => {
  const notices: ActivationNotice[] = [];
  const app = createApp({ institutesRouter: createInstitutesRouter({
    auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false,
  }) });
  const createdInstitutes: string[] = [];
  let instituteId: string;
  let ownerMemberId: string;
  let platformAuthId: string;
  let providerConfigId: string;
  let senderIdentityId: string;
  let priceId: string;

  beforeAll(async () => {
    const email = `be43a-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'BE43A', last_name: 'Worker', email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: `BE43A ${randomUUID().slice(0, 8)}`, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    instituteId = refs.instituteId;
    ownerMemberId = refs.ownerMemberId;
    createdInstitutes.push(instituteId);
    const activation = await request(app).post('/v1/institutes/activate').send({
      token: notices.find((notice) => notice.authId === refs.authId)!.token,
      password: 'BE43aWorkerPassword123!',
    }).expect(200);
    await request(app).patch(`/v1/institutes/${instituteId}/communication/settings`)
      .set({ Authorization: `Bearer ${activation.body.data.access_token}` })
      .send({ expected_version: 0, quiet_hours: { enabled: false } }).expect(200);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = adminDb() as any;
    const { data: actor } = await db.from('platform_auth').insert({
      first_name: 'COM-BE-43A test', email: `be43a-platform-${randomUUID()}@example.test`,
      email_verified_at: new Date().toISOString(), mfa_secret_encrypted: 'synthetic-be43a-mfa-secret',
      mfa_enabled_at: new Date().toISOString(), password_hash: 'synthetic-be43a-password-hash', status: 'active',
    }).select('id').single().throwOnError();
    platformAuthId = actor.id;

    const keyRing = loadCredentialKeyRing({ activeVersion: 'be43a-test', activeKey: randomBytes(32).toString('hex') });
    providerConfigId = randomUUID();
    const encrypted = encryptCredentialEnvelope({
      configId: providerConfigId, ownershipModel: 'managed', instituteId: null, channel: 'email', provider: 'resend',
    }, { api_key: 're_be43a_synthetic_key_1234567890' }, keyRing);
    await db.from('communication_provider_configs').insert({
      id: providerConfigId, ownership_model: 'managed', institute_id: null, channel: 'email', provider: 'resend',
      account_label: 'COM-BE-43A local fixture', provider_account_id: `be43a-${randomUUID()}`,
      is_simulated: false, status: 'active', config: { sending_domain: 'example.test' },
      credentials_configured: true, credential_envelope: encrypted.envelope,
      encryption_key_version: encrypted.keyVersion, credentials_updated_at: new Date().toISOString(),
      version: 1, validated_at: new Date().toISOString(), verified_at: new Date().toISOString(),
      verification_mode: 'remote', created_by_platform_auth_id: platformAuthId,
      updated_by_platform_auth_id: platformAuthId,
    }).throwOnError();
    senderIdentityId = randomUUID();
    await db.from('communication_sender_identities').insert({
      id: senderIdentityId, ownership_model: 'managed', institute_id: null,
      provider_config_id: providerConfigId, channel: 'email', provider: 'resend', identity_type: 'email_address',
      display_name: 'BE43A Test Institute', sender_value: 'notices@example.test', reply_to_email: null,
      is_simulated: false, verification_status: 'verified', verification_mode: 'remote',
      verified_at: new Date().toISOString(), activation_status: 'active', version: 1,
      created_by_platform_auth_id: platformAuthId, updated_by_platform_auth_id: platformAuthId,
    }).throwOnError();
    await db.from('communication_sender_assignments').insert({
      institute_id: instituteId, sender_identity_id: senderIdentityId, assigned_by_platform_auth_id: platformAuthId,
    }).throwOnError();

    const { data: price, error: priceError } = await db.rpc('service_create_communication_price', {
      p_actor_platform_auth_id: platformAuthId, p_channel: 'email', p_provider: 'resend',
      p_provider_ownership_model: 'managed', p_destination_scope: 'GLOBAL',
      p_category: `be43a_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
      p_billable_unit: 'email_recipient', p_currency: 'INR', p_provider_cost_micro_units: null,
      p_provider_cost_currency: null, p_selling_price_micro_paise: '1000000',
      p_effective_from: new Date(Date.now() - 60_000).toISOString(), p_effective_to: null,
    });
    expect(priceError).toBeNull();
    priceId = price.id;
  }, 30_000);

  afterAll(async () => {
    const db = adminDb();
    if (instituteId && senderIdentityId) await db.from('communication_sender_assignments').delete()
      .eq('institute_id', instituteId).eq('sender_identity_id', senderIdentityId);
    if (senderIdentityId) await db.from('communication_sender_identities').update({ activation_status: 'disabled' }).eq('id', senderIdentityId);
    if (providerConfigId) await db.from('communication_provider_configs').update({ status: 'disabled' }).eq('id', providerConfigId);
    if (priceId && platformAuthId) await db.rpc('service_retire_communication_price', {
      p_actor_platform_auth_id: platformAuthId, p_price_id: priceId, p_reason: 'COM-BE-43A local integration cleanup',
    });
    if (createdInstitutes.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    if (platformAuthId) await db.from('platform_auth').update({ status: 'inactive' }).eq('id', platformAuthId);
  });

  async function createDelivery(label: string, reserve: boolean, requestType: 'individual' | 'automated' = 'individual') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = adminDb() as any;
    const { data: requestRow } = await db.from('communication_requests').insert({
      institute_id: instituteId, request_type: requestType, status: 'published', category: 'student',
      title: `COM-BE-43A ${label}`, content: 'Mocked provider test', channels: ['email'],
      idempotency_key: `be43a-request-${randomUUID()}`,
    }).select('id').single().throwOnError();
    const destination = `${label}@example.test`;
    const { data: recipientRow } = await db.from('communication_request_recipients').insert({
      institute_id: instituteId, request_id: requestRow.id, recipient_type: 'member', member_id: ownerMemberId,
      destination_hash: randomBytes(32).toString('hex'), destination_masked: `${label[0]}***@example.test`,
      eligibility_status: 'eligible', eligibility_reason: 'ELIGIBLE', channel_summary: { email: { status: 'eligible' } },
    }).select('id,destination_hash').single().throwOnError();
    const { data: delivery } = await db.from('institute_notification_deliveries').insert({
      institute_id: instituteId, request_id: requestRow.id, request_recipient_id: recipientRow.id,
      recipient_type: 'member', member_id: ownerMemberId, channel: 'email',
      destination_hash: recipientRow.destination_hash, destination_masked: `${label[0]}***@example.test`,
      destination_snapshot: destination, provider_config_id: providerConfigId, provider: 'resend',
      provider_ownership_model: 'managed', sender_identity_id: senderIdentityId,
      rendered_subject: `BE43A ${label}`, rendered_content: { text: `mock ${label}` }, is_simulated: false,
      idempotency_key: `be43a-delivery-${randomUUID()}`, status: 'queued',
      next_attempt_at: new Date(Date.now() - 60_000).toISOString(),
    }).select('id').single().throwOnError();
    if (reserve) {
      const { data: period } = await db.rpc('service_resolve_communication_usage_period', {
        p_institute_id: instituteId, p_channel: 'email', p_at: new Date().toISOString(),
        p_included_allowance_limit: 50, p_subscription_id: null, p_plan_version_id: null, p_is_test: false,
      });
      const { data: reserved, error } = await db.rpc('service_reserve_communication_usage_batch', {
        p_institute_id: instituteId, p_is_test: false, p_prepaid_credits_eligible: false,
        p_items: [{ delivery_id: delivery.id, usage_period_id: period.id, price_id: priceId,
          billable_unit: 'email_recipient', estimated_units: 1 }],
      });
      expect(error).toBeNull();
      expect(reserved).toHaveLength(1);
    }
    return delivery.id as string;
  }

  it('excludes blocked rows before applying the batch limit and executes only through mocked Resend', async () => {
    const blockedId = await createDelivery('blocked', false);
    const eligibleId = await createDelivery('eligible', true);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ id: 're_be43a_mock' }), { status: 200 }));
    const worker = new DeliveryWorker(parseDeliveryWorkerConfig({ realDispatchEnabled: true, batchSize: 1 }), undefined, () => new Date(), {
      claimInstituteId: instituteId,
      resolveManagedResend: async () => ({
        ok: true, credentials: { api_key: 're_be43a_test_secret_1234567890' },
        sender: { fromAddress: 'notices@example.test', fromName: 'BE43A Test Institute' },
        attachments: [],
      }),
      resendAdapter: new ResendEmailAdapter({ fetchImpl, endpoint: 'https://resend.invalid/emails' }),
    });
    await expect(worker.runOnce()).resolves.toMatchObject({ claimed: 1, accepted: 1 });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const { data: sent } = await adminDb().from('institute_notification_deliveries')
      .select('status,provider_message_id').eq('institute_id', instituteId).eq('id', eligibleId).single();
    expect(sent).toMatchObject({ status: 'provider_accepted', provider_message_id: 're_be43a_mock' });
    const { data: blocked } = await adminDb().from('institute_notification_deliveries')
      .select('status,attempt_count').eq('institute_id', instituteId).eq('id', blockedId).single();
    expect(blocked).toMatchObject({ status: 'queued', attempt_count: 0 });
  }, 30_000);

  it('uses SKIP LOCKED for concurrent managed claims and atomically starts only a valid reservation', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = adminDb() as any;
    const deliveryId = await createDelivery('parallel', true);
    const claim = (workerId: string) => db.rpc('service_claim_due_deliveries_scoped', {
      p_worker_id: workerId, p_batch_size: 1, p_lease_seconds: 60,
      p_claim_scope: 'managed_resend_email', p_institute_id: instituteId,
    });
    const [left, right] = await Promise.all([claim('be43a-left'), claim('be43a-right')]);
    expect(left.error).toBeNull();
    expect(right.error).toBeNull();
    const claimed = [...(left.data ?? []), ...(right.data ?? [])];
    expect(claimed).toHaveLength(1);
    expect(claimed[0].id).toBe(deliveryId);
    const winner = left.data?.[0] ? 'be43a-left' : 'be43a-right';
    const attempt = await db.rpc('service_start_managed_resend_delivery_attempt', {
      p_delivery_id: deliveryId, p_worker_id: winner,
      p_fencing_token: claimed[0].fencing_token, p_correlation_id: `be43a-${randomUUID()}`,
    });
    expect(attempt.error).toBeNull();
    expect(attempt.data.started).toBe(true);
    const legacyUnsafeClaim = await db.rpc('service_claim_due_deliveries', {
      p_worker_id: 'be43a-legacy', p_batch_size: 1, p_lease_seconds: 60, p_only_simulated: false,
    });
    expect(legacyUnsafeClaim.error?.message).toContain('UNRESTRICTED_REAL_DELIVERY_CLAIM_DISABLED');
  }, 30_000);

  it('does not claim an automated request without matching fee reminder source identity', async () => {
    // A valid managed provider, sender and reservation are insufficient for an
    // automated request: the SQL claim guard also requires the approved event source.
    const deliveryId = await createDelivery('automated-without-source', true, 'automated');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = adminDb() as any;
    const result = await db.rpc('service_claim_due_deliveries_scoped', {
      p_worker_id: 'be43a-source-guard', p_batch_size: 10, p_lease_seconds: 60,
      p_claim_scope: 'managed_resend_email', p_institute_id: instituteId,
    });
    expect(result.error).toBeNull();
    expect(result.data).toEqual([]);
    const { data } = await db.from('institute_notification_deliveries')
      .select('status,attempt_count').eq('id', deliveryId).single();
    expect(data).toMatchObject({ status: 'queued', attempt_count: 0 });
  }, 30_000);
});
