import { describe, expect, it, vi } from 'vitest';
import { MetaCloudWhatsAppAdapter } from '../src/modules/communication/deliveries/whatsapp/meta-cloud-adapter.js';
import { Msg91WhatsAppAdapter } from '../src/modules/communication/deliveries/whatsapp/msg91-adapter.js';
import { resolveWhatsAppAdapter } from '../src/modules/communication/deliveries/whatsapp/whatsapp-adapter-registry.js';
import { SimulatedProviderAdapter } from '../src/modules/communication/deliveries/simulated-adapter.js';
import { describeSupportedProviders, lookupProvider, validateProviderConfig, validateProviderCredentials } from '../src/modules/communication/providers/registry.js';

const baseReq = (provider: 'meta_cloud' | 'msg91' = 'meta_cloud') => ({
  deliveryId: '11111111-1111-4111-8111-111111111111',
  instituteId: '22222222-2222-4222-8222-222222222222',
  channel: 'whatsapp' as const,
  provider,
  providerConfigId: '33333333-3333-4333-8333-333333333333',
  ownershipModel: 'managed' as const,
  isSimulated: false,
  destination: '+919876543210',
  subject: null,
  content: { category: 'utility', body: 'Hi Riya, your fee is due.' },
  senderIdentityId: '44444444-4444-4444-8444-444444444444',
  templateId: '55555555-5555-4555-8555-555555555555',
  templateApprovalId: '66666666-6666-4666-8666-666666666666',
  correlationId: 'corr-wa-123',
  idempotencyKey: 'delivery:1:2:whatsapp',
  timeoutMs: 5000,
  credentials: provider === 'meta_cloud'
    ? { access_token: 'meta_private_access_token_987654321' }
    : { auth_key: 'msg91_private_authkey_987654' },
});

describe('COM-BE-14 WhatsApp providers', () => {
  it('registers Meta and MSG91 WhatsApp independently from MSG91 SMS', () => {
    expect(resolveWhatsAppAdapter('meta_cloud').ok).toBe(true);
    expect(resolveWhatsAppAdapter('msg91').ok).toBe(true);
    expect(resolveWhatsAppAdapter('resend')).toMatchObject({ ok: false, code: 'UNSUPPORTED_WHATSAPP_PROVIDER' });
    const list = describeSupportedProviders();
    expect(list.find((p) => p.provider === 'meta_cloud' && p.channel === 'whatsapp')?.integration_status).toBe('adapter_ready_dispatch_disabled');
    expect(list.find((p) => p.provider === 'msg91' && p.channel === 'sms')?.integration_status).toBe('adapter_ready_dispatch_disabled');
    expect(list.find((p) => p.provider === 'msg91' && p.channel === 'whatsapp')?.integration_status).toBe('adapter_ready_dispatch_disabled');
  });

  it('validates provider-specific non-secret configuration and encrypted credential shapes', () => {
    const meta = lookupProvider('whatsapp', 'meta_cloud')!;
    expect(validateProviderConfig(meta, { waba_id: '123456789', api_version: 'v27.0', rate_limit_per_second: 3 }).ok).toBe(true);
    expect(validateProviderConfig(meta, { waba_id: '123', access_token: 'secret' }).ok).toBe(false);
    expect(validateProviderCredentials(meta, { access_token: 'x'.repeat(32) }).ok).toBe(true);
    const msg91 = lookupProvider('whatsapp', 'msg91')!;
    expect(validateProviderConfig(msg91, { integrated_number: '+919876543210' }).ok).toBe(true);
    expect(validateProviderConfig(msg91, { auth_key: 'secret' }).ok).toBe(false);
    expect(validateProviderCredentials(msg91, { auth_key: 'x'.repeat(20) }).ok).toBe(true);
  });

  it('sends Meta template requests with versioned phone-number endpoint and persists only accepted ID', async () => {
    let observedUrl = '';
    let observedHeaders = new Headers();
    let observedPayload: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      observedUrl = String(url);
      observedHeaders = new Headers(init?.headers);
      observedPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.HBgL123', message_status: 'accepted' }] }), { status: 200 });
    });
    const adapter = new MetaCloudWhatsAppAdapter({ fetchImpl: fetchImpl as typeof fetch });
    expect(adapter.capabilities.supportsIdempotencyKey).toBe(false);
    const outcome = await adapter.send(baseReq(), {
      apiVersion: 'v27.0', phoneNumberId: '987654321', templateName: 'fee_reminder_v1', languageCode: 'en',
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'Riya' }] }],
    });
    expect(outcome).toMatchObject({ kind: 'accepted', providerMessageId: 'wamid.HBgL123', safeMeta: { id_scope: 'recipient_message' } });
    expect(observedUrl).toBe('https://graph.facebook.com/v27.0/987654321/messages');
    expect(observedHeaders.get('authorization')).toBe('Bearer meta_private_access_token_987654321');
    expect(observedPayload).toMatchObject({ messaging_product: 'whatsapp', to: '919876543210', type: 'template', template: { name: 'fee_reminder_v1', language: { code: 'en', policy: 'deterministic' } } });
    expect(JSON.stringify(outcome)).not.toContain('meta_private_access_token_987654321');
  });

  it('maps Meta auth, throttling, server uncertainty, missing acceptance IDs, and invalid destinations safely', async () => {
    const responseAdapter = (status: number, json: unknown, headers?: Record<string, string>) => new MetaCloudWhatsAppAdapter({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(json), { status, headers })) as typeof fetch,
    });
    const context = { phoneNumberId: '987654321', templateName: 'fee_reminder', languageCode: 'en' };
    expect(await responseAdapter(401, { error: { code: 190 } }).send(baseReq(), context)).toMatchObject({ kind: 'config_failed' });
    expect(await responseAdapter(400, { error: { code: 190 } }).send(baseReq(), context)).toMatchObject({ kind: 'config_failed', errorCode: 'META_ACCESS_TOKEN_INVALID' });
    expect(await responseAdapter(400, { error: { code: 200 } }).send(baseReq(), context)).toMatchObject({ kind: 'config_failed', errorCode: 'META_PERMISSION_DENIED' });
    expect(await responseAdapter(429, { error: { code: 80007 } }, { 'retry-after': '6' }).send(baseReq(), context)).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 6 });
    expect(await responseAdapter(503, {}).send(baseReq(), context)).toMatchObject({ kind: 'uncertain' });
    expect(await responseAdapter(200, { messages: [] }).send(baseReq(), context)).toMatchObject({ kind: 'uncertain', errorCode: 'META_ACCEPTANCE_UNCONFIRMED' });
    expect(await responseAdapter(200, { messages: [{ id: 'id' }] }).send({ ...baseReq(), destination: '555' }, context)).toMatchObject({ kind: 'permanent_failed', errorCode: 'INVALID_DESTINATION' });
    expect(await responseAdapter(200, { messages: [{ id: 'id' }] }).send({ ...baseReq(), content: { body: 'untemplated', free_form: true } }, context)).toMatchObject({ kind: 'permanent_failed', errorCode: 'WHATSAPP_TEMPLATE_REQUIRED' });
  });

  it('sends MSG91 documented template shape and retains request-scoped correlation', async () => {
    let observedHeaders = new Headers();
    let observedPayload: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      observedHeaders = new Headers(init?.headers);
      observedPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ status: 'success', hasError: false, request_id: 'msg91_req_abc' }), { status: 200 });
    });
    const adapter = new Msg91WhatsAppAdapter({ fetchImpl: fetchImpl as typeof fetch });
    expect(adapter.capabilities.supportsIdempotencyKey).toBe(false);
    const outcome = await adapter.send(baseReq('msg91'), {
      integratedNumber: '+919111122222', templateName: 'fee_reminder', languageCode: 'en',
      components: { body_1: { type: 'text', value: 'Riya' } },
    });
    expect(outcome).toMatchObject({ kind: 'accepted', providerMessageId: 'msg91_req_abc', safeMeta: { id_scope: 'request', provider_request_id: 'msg91_req_abc' } });
    expect(observedHeaders.get('authkey')).toBe('msg91_private_authkey_987654');
    expect(observedPayload).toMatchObject({ integrated_number: '919111122222', content_type: 'template', payload: { type: 'template', template: { name: 'fee_reminder', language: { code: 'en', policy: 'deterministic' }, to_and_components: [{ to: ['919876543210'], components: { body_1: { type: 'text', value: 'Riya' } } }] } } });
    expect(JSON.stringify(outcome)).not.toContain('msg91_private_authkey_987654');
  });

  it('maps MSG91 errors and ambiguous outcomes without a blind retry', async () => {
    const responseAdapter = (status: number, json: unknown, headers?: Record<string, string>) => new Msg91WhatsAppAdapter({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(json), { status, headers })) as typeof fetch,
    });
    const context = { integratedNumber: '919111122222', templateName: 'fee_reminder', languageCode: 'en' };
    expect(await responseAdapter(401, {}).send(baseReq('msg91'), context)).toMatchObject({ kind: 'config_failed' });
    expect(await responseAdapter(429, {}, { 'retry-after': '4' }).send(baseReq('msg91'), context)).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 4 });
    expect(await responseAdapter(503, {}).send(baseReq('msg91'), context)).toMatchObject({ kind: 'uncertain' });
    expect(await responseAdapter(200, { status: 'error', hasError: true }).send(baseReq('msg91'), context)).toMatchObject({ kind: 'permanent_failed' });
    expect(await responseAdapter(200, { status: 'success', hasError: false }).send(baseReq('msg91'), context)).toMatchObject({ kind: 'uncertain', errorCode: 'MSG91_REQUEST_ID_MISSING' });
  });

  it('keeps simulated WhatsApp outcomes on the zero-network adapter', async () => {
    const simulation = new SimulatedProviderAdapter();
    const simulated = { ...baseReq(), isSimulated: true };
    const accepted = await simulation.send(simulated);
    expect(accepted).toMatchObject({ kind: 'accepted', safeMeta: { simulated: true } });
    simulation.setScenarios(simulated.deliveryId, ['timeout_uncertain']);
    expect(await simulation.send(simulated)).toMatchObject({ kind: 'uncertain', errorCode: 'PROVIDER_TIMEOUT_UNKNOWN' });
  });
});
