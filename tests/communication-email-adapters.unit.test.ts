import { describe, expect, it, vi } from 'vitest';
import { resolveEmailAdapter } from '../src/modules/communication/deliveries/email/email-adapter-registry.js';
import {
  buildResendIdempotencyKey,
  RESEND_IDEMPOTENCY_WINDOW_MS,
  RESEND_WEBHOOK_EVENT_MAP,
  ResendEmailAdapter,
} from '../src/modules/communication/deliveries/email/resend-adapter.js';
import { SmtpEmailAdapter } from '../src/modules/communication/deliveries/email/smtp-adapter.js';
import { assertSafeSmtpTarget, isBlockedIpAddress } from '../src/modules/communication/deliveries/email/smtp-security.js';
import { describeSupportedProviders } from '../src/modules/communication/providers/registry.js';
import { resolveSmtpConfig } from '../src/shared/email.service.js';

const baseReq = (provider: 'resend' | 'smtp') => ({
  deliveryId: '11111111-1111-4111-8111-111111111111',
  instituteId: '22222222-2222-4222-8222-222222222222',
  channel: 'email' as const,
  provider,
  providerConfigId: '33333333-3333-4333-8333-333333333333',
  ownershipModel: provider === 'resend' ? 'managed' as const : 'institute' as const,
  isSimulated: false,
  destination: 'student@example.com',
  subject: 'Welcome',
  content: { text: 'Hello student', html: '<p>Hello student</p>' },
  senderIdentityId: '44444444-4444-4444-8444-444444444444',
  templateId: null,
  templateApprovalId: null,
  correlationId: 'corr-123',
  idempotencyKey: 'delivery:1:2:email',
  timeoutMs: 5000,
  credentials: provider === 'resend'
    ? { api_key: 're_test_secret_key_123456' }
    : { username: 'smtp-user', password: 'smtp-secret-password' },
});

describe('COM-BE-12 email adapters (Resend & SMTP)', () => {
  it('uses the existing Nodemailer email service only inside the exact local SMTP test scope', async () => {
    const instituteId = '22222222-2222-4222-8222-222222222222';
    const from = resolveSmtpConfig({ host: '127.0.0.1', port: 2525, from: 'StudentConnect <no-reply@studentconnect.test>' }).from;
    const fromAddress = from.match(/<([^<>]+)>/)?.[1] ?? from;
    const sendMail = vi.fn().mockResolvedValue({
      messageId: '<smtp-test-acceptance@example.test>', accepted: ['herossix@gmail.com'], rejected: [],
    });
    const adapter = new SmtpEmailAdapter({ localTest: {
      instituteId, recipient: 'herossix@gmail.com', emailService: { sendMail },
    } });
    const req = { ...baseReq('smtp'), instituteId, destination: 'herossix@gmail.com',
      attachments: [{ filename: 'sample.txt', content: 'aGVsbG8=', content_type: 'text/plain' }],
    };
    const accepted = await adapter.send(req, { host: 'smtp.gmail.com', port: 465, secure: true, fromAddress });
    expect(accepted).toMatchObject({ kind: 'accepted', providerMessageId: '<smtp-test-acceptance@example.test>', safeMeta: { provider: 'smtp', local_test: true } });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'herossix@gmail.com', attachments: req.attachments,
    }));
    await expect(adapter.send({ ...req, destination: 'other@example.test' }, {
      host: 'smtp.gmail.com', port: 465, secure: true, fromAddress,
    })).resolves.toMatchObject({ kind: 'config_failed', errorCode: 'LOCAL_SMTP_TEST_SCOPE_REJECTED' });
    expect(sendMail).toHaveBeenCalledOnce();
  });

  it('marks resend and smtp ready (dispatch disabled) and ses deferred in registry', () => {
    const list = describeSupportedProviders();
    expect(list.find((p) => p.provider === 'resend')?.integration_status).toBe('adapter_ready_dispatch_disabled');
    expect(list.find((p) => p.provider === 'smtp')?.integration_status).toBe('adapter_ready_dispatch_disabled');
    expect(list.find((p) => p.provider === 'ses')?.integration_status).toBe('deferred');
    expect(resolveEmailAdapter('ses')).toMatchObject({ ok: false, code: 'PROVIDER_DEFERRED' });
    expect(resolveEmailAdapter('resend').ok).toBe(true);
    expect(resolveEmailAdapter('smtp').ok).toBe(true);
  });

  it('sends valid Resend payload with Idempotency-Key and maps acceptance/errors/quotas safely', async () => {
    const seenHeaders: Array<Headers> = [];
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seenHeaders.push(new Headers(init?.headers));
      return new Response(JSON.stringify({ id: 're_msg_abc123' }), { status: 200 });
    });
    const adapter = new ResendEmailAdapter({ fetchImpl: mockFetch as typeof fetch });
    const req = { ...baseReq('resend'),
      attachments: [{ filename: 'notice.pdf', content: 'cGRm', content_type: 'application/pdf' }],
    };

    const ok = await adapter.send(req, { fromAddress: 'no-reply@studentconnect.in', fromName: 'Apex Academy', replyTo: 'help@apex.in' });
    expect(ok).toMatchObject({ kind: 'accepted', providerMessageId: 're_msg_abc123' });
    const payload = JSON.parse(String((mockFetch.mock.calls[0]?.[1] as RequestInit).body)) as {
      tags: Array<{ name: string; value: string }>;
      attachments: Array<{ filename: string; content: string; content_type: string }>;
    };
    expect(payload.tags).toEqual([{ name: 'studentconnect_delivery_id', value: req.deliveryId }]);
    expect(payload.attachments).toEqual([{ filename: 'notice.pdf', content: 'cGRm', content_type: 'application/pdf' }]);
    expect(seenHeaders[0]!.get('idempotency-key')).toBe(buildResendIdempotencyKey(req.providerConfigId, req.deliveryId, req.idempotencyKey));
    expect(seenHeaders[0]!.get('authorization')).toBe('Bearer re_test_secret_key_123456');

    // Expired 24h idempotency window with prior uncertain outcome must NOT resend!
    const expired = await adapter.send(req, {
      fromAddress: 'no-reply@studentconnect.in',
      priorUncertain: true,
      createdAt: new Date(Date.now() - RESEND_IDEMPOTENCY_WINDOW_MS - 1000),
    });
    expect(expired).toMatchObject({ kind: 'uncertain', errorCode: 'IDEMPOTENCY_WINDOW_EXPIRED' });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Rate limit vs daily quota vs monthly quota
    const rateAdapter = new ResendEmailAdapter({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ name: 'rate_limit_exceeded' }), {
        status: 429, headers: { 'retry-after': '4' },
      })) as typeof fetch,
    });
    expect(await rateAdapter.send(req, { fromAddress: 'no-reply@studentconnect.in' }))
      .toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 4 });

    const dailyAdapter = new ResendEmailAdapter({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ name: 'daily_quota_exceeded' }), { status: 429 })) as typeof fetch,
    });
    expect(await dailyAdapter.send(req, { fromAddress: 'no-reply@studentconnect.in' }))
      .toMatchObject({ kind: 'config_failed', errorCode: 'DAILY_QUOTA_EXCEEDED' });

    const monthlyAdapter = new ResendEmailAdapter({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ name: 'monthly_quota_exceeded' }), { status: 429 })) as typeof fetch,
    });
    expect(await monthlyAdapter.send(req, { fromAddress: 'no-reply@studentconnect.in' }))
      .toMatchObject({ kind: 'config_failed', errorCode: 'MONTHLY_QUOTA_EXCEEDED' });

    // Network abort -> uncertain; auth 401 -> config_failed; 403 -> sender forbidden; secret never echoed
    const timeoutAdapter = new ResendEmailAdapter({
      fetchImpl: vi.fn(async () => { throw new Error('AbortError'); }) as typeof fetch,
    });
    expect(await timeoutAdapter.send(req, { fromAddress: 'no-reply@studentconnect.in' }))
      .toMatchObject({ kind: 'uncertain', errorCode: 'RESEND_TIMEOUT_UNKNOWN' });

    const authAdapter = new ResendEmailAdapter({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ message: 'bad key re_test_secret_key_123456' }), { status: 401 })) as typeof fetch,
    });
    const authRes = await authAdapter.send(req, { fromAddress: 'no-reply@studentconnect.in' });
    expect(authRes).toMatchObject({ kind: 'config_failed', errorCode: 'RESEND_AUTH_FAILED' });
    expect(JSON.stringify(authRes)).not.toContain('re_test_secret_key_123456');

    // Webhook map excludes opened/clicked from delivery confirmation
    expect(RESEND_WEBHOOK_EVENT_MAP['email.sent']).toBe('provider_accepted');
    expect(RESEND_WEBHOOK_EVENT_MAP['email.delivered']).toBe('delivered');
    expect(RESEND_WEBHOOK_EVENT_MAP['email.opened']).toBe('ignored');
    expect(RESEND_WEBHOOK_EVENT_MAP['email.clicked']).toBe('ignored');
  });

  it('enforces SMTP SSRF/DNS-rebinding/TLS security and classifies SMTP outcomes safely', async () => {
    expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('10.0.0.5')).toBe(true);
    expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('192.168.1.10')).toBe(true);
    expect(isBlockedIpAddress('::1')).toBe(true);
    expect(isBlockedIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);

    // DNS rebinding onto internal address blocked!
    await expect(assertSafeSmtpTarget('evil.example.com', 587, {
      resolver: async () => [{ address: '127.0.0.1', family: 4 }],
    })).rejects.toThrow();

    await expect(assertSafeSmtpTarget('localhost', 587)).rejects.toThrow();

    const req = baseReq('smtp');
    // Plaintext auth rejected
    const plaintextAdapter = new SmtpEmailAdapter({ allowLocalTestHost: true });
    expect(await plaintextAdapter.send(req, {
      host: 'smtp.example.com', port: 25, secure: false, requireTls: false, fromAddress: 'a@example.com',
    })).toMatchObject({ kind: 'config_failed', errorCode: 'SMTP_TLS_REQUIRED' });

    // Accepted via injected test transport (never marked delivered!)
    const okAdapter = new SmtpEmailAdapter({
      dnsResolver: async () => [{ address: '93.184.216.34', family: 4 }],
      transportFactory: () => ({
        sendMail: async () => ({ messageId: '<msg-1@example.com>', accepted: ['student@example.com'], rejected: [] }),
        close: () => undefined,
      }),
    });
    expect(await okAdapter.send(req, {
      host: 'smtp.example.com', port: 587, secure: false, fromAddress: 'a@example.com',
    })).toMatchObject({ kind: 'accepted', providerMessageId: '<msg-1@example.com>' });

    // EAUTH -> config_failed; ETIMEDOUT -> uncertain; 550 -> permanent_failed
    const authFail = new SmtpEmailAdapter({
      dnsResolver: async () => [{ address: '93.184.216.34', family: 4 }],
      transportFactory: () => ({
        sendMail: async () => { throw Object.assign(new Error('auth'), { code: 'EAUTH', responseCode: 535 }); },
      }),
    });
    expect(await authFail.send(req, { host: 'smtp.example.com', port: 587, secure: false, fromAddress: 'a@example.com' }))
      .toMatchObject({ kind: 'config_failed', errorCode: 'SMTP_AUTH_FAILED' });

    const timeout = new SmtpEmailAdapter({
      dnsResolver: async () => [{ address: '93.184.216.34', family: 4 }],
      transportFactory: () => ({
        sendMail: async () => { throw Object.assign(new Error('drop'), { code: 'ETIMEDOUT' }); },
      }),
    });
    expect(await timeout.send(req, { host: 'smtp.example.com', port: 587, secure: false, fromAddress: 'a@example.com' }))
      .toMatchObject({ kind: 'uncertain', errorCode: 'SMTP_TIMEOUT_UNKNOWN' });
  });
});
