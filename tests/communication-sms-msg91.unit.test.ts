import { describe, expect, it, vi } from 'vitest';
import {
  MSG91_DLR_STATUS_MAP,
  Msg91SmsAdapter,
  parseMsg91AccountBalance,
  validateMsg91DltMetadata,
} from '../src/modules/communication/deliveries/sms/msg91-adapter.js';
import { normalizeSmsPhone } from '../src/modules/communication/deliveries/sms/phone.js';
import { estimateSmsSegments } from '../src/modules/communication/deliveries/sms/segments.js';
import { resolveSmsAdapter } from '../src/modules/communication/deliveries/sms/sms-adapter-registry.js';
import { describeSupportedProviders, lookupProvider, validateProviderConfig } from '../src/modules/communication/providers/registry.js';

const baseReq = (body = 'Welcome to Apex Academy') => ({
  deliveryId: '11111111-1111-4111-8111-111111111111',
  instituteId: '22222222-2222-4222-8222-222222222222',
  channel: 'sms' as const,
  provider: 'msg91' as const,
  providerConfigId: '33333333-3333-4333-8333-333333333333',
  ownershipModel: 'managed' as const,
  isSimulated: false,
  destination: '+919876543210',
  subject: null,
  content: { body },
  senderIdentityId: '44444444-4444-4444-8444-444444444444',
  templateId: '55555555-5555-4555-8555-555555555555',
  templateApprovalId: '66666666-6666-4666-8666-666666666666',
  correlationId: 'corr-sms-123',
  idempotencyKey: 'delivery:1:2:sms',
  timeoutMs: 5000,
  credentials: { auth_key: 'msg91_secret_authkey_987654' },
});

describe('COM-BE-13 SMS integration (MSG91)', () => {
  it('separates MSG91 SMS and WhatsApp capabilities in provider registry', () => {
    const list = describeSupportedProviders();
    expect(list.find((p) => p.provider === 'msg91' && p.channel === 'sms')?.integration_status).toBe('adapter_ready_dispatch_disabled');
    expect(list.find((p) => p.provider === 'msg91' && p.channel === 'whatsapp')?.integration_status).toBe('adapter_ready_dispatch_disabled');
    expect(resolveSmsAdapter('msg91').ok).toBe(true);
    expect(resolveSmsAdapter('resend')).toMatchObject({ ok: false, code: 'UNSUPPORTED_SMS_PROVIDER' });

    const smsEntry = lookupProvider('sms', 'msg91')!;
    expect(validateProviderConfig(smsEntry, { route: 'transactional', country_code: '91', region: 'IN', dlt_entity_id: '1201159999999999999' }).ok).toBe(true);
    expect(validateProviderConfig(smsEntry, { route: 'transactional', dlt_entity_id: 'bad-id' }).ok).toBe(false);
    expect(validateProviderConfig(smsEntry, { auth_key: 'leak' }).ok).toBe(false);
  });

  it('normalizes India-first SMS phone numbers without silently prefixing ambiguous numbers', () => {
    expect(normalizeSmsPhone('9876543210')).toMatchObject({ ok: true, e164: '+919876543210', providerNumber: '919876543210', isIndian: true });
    expect(normalizeSmsPhone('+91 98765-43210')).toMatchObject({ ok: true, e164: '+919876543210', providerNumber: '919876543210' });
    expect(normalizeSmsPhone('919876543210')).toMatchObject({ ok: true, e164: '+919876543210', providerNumber: '919876543210' });
    expect(normalizeSmsPhone('447700900123')).toMatchObject({ ok: false, code: 'AMBIGUOUS_COUNTRY_CODE' });
    expect(normalizeSmsPhone('+14155550199')).toMatchObject({ ok: false, code: 'INTERNATIONAL_ROUTE_NOT_APPROVED' });
    expect(normalizeSmsPhone('+14155550199', { allowInternational: true })).toMatchObject({ ok: true, e164: '+14155550199', providerNumber: '14155550199', isIndian: false });
    expect(normalizeSmsPhone('12345')).toMatchObject({ ok: false, code: 'INVALID_PHONE_NUMBER' });
    expect(normalizeSmsPhone('')).toMatchObject({ ok: false, code: 'PHONE_MISSING' });
    expect(normalizeSmsPhone(null)).toMatchObject({ ok: false, code: 'PHONE_MISSING' });
  });

  it('estimates GSM-7 and Unicode SMS segments accurately including Hindi, Marathi, extensions, and emoji', () => {
    expect(estimateSmsSegments('')).toMatchObject({ encoding: 'GSM-7', units: 0, segments: 0 });
    expect(estimateSmsSegments('A'.repeat(160))).toMatchObject({ encoding: 'GSM-7', units: 160, segments: 1 });
    expect(estimateSmsSegments('A'.repeat(161))).toMatchObject({ encoding: 'GSM-7', units: 161, segments: 2 });
    // GSM-7 extension char '€' counts as 2 septets -> 159 + 2 = 161 septets => 2 segments
    expect(estimateSmsSegments('A'.repeat(159) + '€')).toMatchObject({ encoding: 'GSM-7', units: 161, segments: 2, hasExtendedGsmChars: true });
    // Hindi / Marathi Devanagari uses Unicode (70 single / 67 concatenated)
    const hindi = 'आपका प्रवेश सफलतापूर्वक पूर्ण हो गया है।';
    expect(estimateSmsSegments(hindi)).toMatchObject({ encoding: 'UNICODE', segments: 1, singleSegmentLimit: 70, concatSegmentLimit: 67 });
    const marathiLong = 'आपल्या संस्थेमध्ये तुमचे स्वागत आहे. कृपया उद्या वेळेवर वर्गात उपस्थित राहावे आणि आवश्यक कागदपत्रे सोबत आणावीत.';
    expect(estimateSmsSegments(marathiLong).encoding).toBe('UNICODE');
    expect(estimateSmsSegments(marathiLong).segments).toBe(2);
    // Boundary 70 vs 71 UTF-16 code units + astral emoji (2 code units)
    expect(estimateSmsSegments('अ'.repeat(70))).toMatchObject({ encoding: 'UNICODE', units: 70, segments: 1 });
    expect(estimateSmsSegments('अ'.repeat(71))).toMatchObject({ encoding: 'UNICODE', units: 71, segments: 2 });
    expect(estimateSmsSegments('A'.repeat(69) + '😀')).toMatchObject({ encoding: 'UNICODE', units: 71, segments: 2 });
  });

  it('validates DLT metadata structure and parses provider balance safely', () => {
    expect(validateMsg91DltMetadata({ principalEntityId: '1201159999999999999', dltTemplateId: '1207169999999999999', senderId: 'APEXAC' })).toEqual({ ok: true });
    expect(validateMsg91DltMetadata({ principalEntityId: 'bad', dltTemplateId: '1207169999999999999', senderId: 'APEXAC' })).toMatchObject({ ok: false, code: 'INVALID_DLT_ENTITY_ID' });
    expect(validateMsg91DltMetadata({ principalEntityId: '1201159999999999999', dltTemplateId: '', senderId: 'APEXAC' })).toMatchObject({ ok: false, code: 'INVALID_DLT_TEMPLATE_ID' });
    expect(parseMsg91AccountBalance({ cash_credits: '450.5', name: 'StudentConnect' })).toEqual({ ok: true, cashCredits: '450.5', accountName: 'StudentConnect' });
    expect(parseMsg91AccountBalance(null)).toEqual({ ok: false });
  });

  it('executes MSG91 Flow v5 requests, distinguishes request-level ID, redacts secrets, and classifies errors safely', async () => {
    const seen: Array<{ headers: Headers; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push({ headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return new Response(JSON.stringify({ type: 'success', message: 'req_msg91_abc123' }), { status: 200 });
    });
    const adapter = new Msg91SmsAdapter({ fetchImpl: mockFetch as typeof fetch });
    expect(adapter.capabilities.supportsIdempotencyKey).toBe(false);

    const ok = await adapter.send(baseReq('नमस्ते छात्र'), {
      templateId: 'flow_tmpl_001',
      senderId: 'APEXAC',
      principalEntityId: '1201159999999999999',
      dltTemplateId: '1207169999999999999',
      variables: { VAR1: 'Riya' },
    });
    expect(ok).toMatchObject({
      kind: 'accepted',
      providerMessageId: 'req_msg91_abc123',
      safeMeta: { id_scope: 'request', provider_request_id: 'req_msg91_abc123', encoding: 'UNICODE' },
    });
    expect(seen[0]!.headers.get('authkey')).toBe('msg91_secret_authkey_987654');
    expect(seen[0]!.body).toMatchObject({
      template_id: 'flow_tmpl_001',
      short_url: '0',
      unicode: '1',
      recipients: [{ mobiles: '919876543210', VAR1: 'Riya' }],
    });

    // Unresolved placeholders blocked before network call
    const unresolved = await adapter.send(baseReq('Hello {{student_name}}'), { templateId: 'flow_tmpl_001' });
    expect(unresolved).toMatchObject({ kind: 'permanent_failed', errorCode: 'TEMPLATE_VARIABLE_UNRESOLVED' });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Provider-level error inside HTTP 200 (balance exhaustion, auth failure with secret redaction, DLT/template)
    const mk = (status: number, json: Record<string, unknown>, headers?: Record<string, string>) =>
      new Msg91SmsAdapter({
        fetchImpl: vi.fn(async () => new Response(JSON.stringify(json), { status, headers })) as typeof fetch,
      });

    expect(await mk(200, { type: 'error', code: '301', message: 'Insufficient balance' }).send(baseReq(), { templateId: 'f1' }))
      .toMatchObject({ kind: 'config_failed', errorCode: 'PROVIDER_BALANCE_EXHAUSTED' });

    const authErr = await mk(200, { type: 'error', code: '207', message: 'bad auth msg91_secret_authkey_987654' }).send(baseReq(), { templateId: 'f1' });
    expect(authErr).toMatchObject({ kind: 'config_failed', errorCode: 'MSG91_AUTH_FAILED' });
    expect(JSON.stringify(authErr)).not.toContain('msg91_secret_authkey_987654');

    expect(await mk(200, { type: 'error', code: '211', message: 'DLT Template ID missing' }).send(baseReq(), { templateId: 'f1' }))
      .toMatchObject({ kind: 'config_failed', errorCode: 'MSG91_DLT_OR_SENDER_INVALID' });
    expect(await mk(200, { type: 'error', code: '401', message: 'Flow not approved' }).send(baseReq(), { templateId: 'f1' }))
      .toMatchObject({ kind: 'config_failed', errorCode: 'MSG91_TEMPLATE_INVALID_OR_UNAPPROVED' });
    expect(await mk(200, { type: 'error', code: '311', message: 'Duplicate within 10s' }).send(baseReq(), { templateId: 'f1' }))
      .toMatchObject({ kind: 'retryable_failed', errorCode: 'MSG91_DUPLICATE_WINDOW' });
    expect(await mk(429, { type: 'error', message: 'Too many requests' }, { 'retry-after': '5' }).send(baseReq(), { templateId: 'f1' }))
      .toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 5 });
    expect(await mk(503, { message: 'Gateway down' }).send(baseReq(), { templateId: 'f1' }))
      .toMatchObject({ kind: 'uncertain', errorCode: 'MSG91_SERVER_OUTCOME_UNKNOWN' });

    // Network timeout -> uncertain (no blind duplicate SMS!)
    const timeoutAdapter = new Msg91SmsAdapter({
      fetchImpl: vi.fn(async () => { throw new Error('AbortError'); }) as typeof fetch,
    });
    expect(await timeoutAdapter.send(baseReq(), { templateId: 'f1' }))
      .toMatchObject({ kind: 'uncertain', errorCode: 'MSG91_TIMEOUT_UNKNOWN' });

    // DLR webhook contract mapping
    expect(MSG91_DLR_STATUS_MAP['under process']).toBe('provider_accepted');
    expect(MSG91_DLR_STATUS_MAP.delivered).toBe('delivered');
    expect(MSG91_DLR_STATUS_MAP['absent subscriber']).toBe('deferred');
    expect(MSG91_DLR_STATUS_MAP['ndnc error']).toBe('suppressed');
    expect(MSG91_DLR_STATUS_MAP.expired).toBe('failed');
  });
});
