import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  normalizeMetaWebhook,
  normalizeMsg91SmsWebhook,
  normalizeMsg91WhatsAppWebhook,
  normalizeResendEvent,
  verifyMetaChallenge,
  verifyMetaSignature,
  verifyResendSignature,
} from '../src/modules/communication/webhooks/provider-webhooks.service.js';

describe('COM-BE-15 provider webhook contracts', () => {
  it('verifies Resend Svix signatures against exact bytes and rejects stale or modified bodies', () => {
    const rawBody = Buffer.from('{"type":"email.delivered"}');
    const secretBytes = Buffer.from('0123456789abcdef0123456789abcdef');
    const secret = `whsec_${secretBytes.toString('base64')}`;
    const timestamp = '1798266400';
    const id = 'msg_12345678';
    const signature = createHmac('sha256', secretBytes).update(`${id}.${timestamp}.`).update(rawBody).digest('base64');
    const headers = { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` };
    expect(verifyResendSignature({ rawBody, headers, secret, nowSeconds: Number(timestamp) })).toBe(true);
    expect(verifyResendSignature({ rawBody: Buffer.from('{}'), headers, secret, nowSeconds: Number(timestamp) })).toBe(false);
    expect(verifyResendSignature({ rawBody, headers, secret, nowSeconds: Number(timestamp) + 600 })).toBe(false);
  });

  it('validates Meta challenge and app-secret HMAC independently', () => {
    const body = Buffer.from('{"entry":[]}');
    const signature = `sha256=${createHmac('sha256', 'local-app-secret').update(body).digest('hex')}`;
    expect(verifyMetaChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'local-verify-token-long-enough', 'hub.challenge': '123456' }, 'local-verify-token-long-enough')).toBe('123456');
    expect(verifyMetaChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '123456' }, 'local-verify-token-long-enough')).toBeNull();
    expect(verifyMetaSignature(body, signature, 'local-app-secret')).toBe(true);
    expect(verifyMetaSignature(Buffer.from('{}'), signature, 'local-app-secret')).toBe(false);
  });

  it('normalizes Resend delivery events with provider message and exact recipient correlation', () => {
    expect(normalizeResendEvent({
      type: 'email.delivered', created_at: '2026-12-25T10:00:00Z',
      data: { email_id: 'email_123', to: ['Student@Example.com'], tags: { studentconnect_delivery_id: '11111111-1111-4111-8111-111111111111' } },
    }, 'msg_12345678')).toEqual([expect.objectContaining({
      eventKey: 'msg_12345678', providerMessageId: 'email_123', normalizedStatus: 'delivered', recipient: 'student@example.com',
      safePayload: { studentconnect_delivery_id: '11111111-1111-4111-8111-111111111111' },
    })]);
  });

  it('normalizes each MSG91 SMS recipient report and records billing evidence without settlement', () => {
    const events = normalizeMsg91SmsWebhook([{ requestId: 'req-1', userId: 'account-1', report: [
      { number: '919876543210', status: '1', desc: 'DELIVERED', date: '2026-12-25T10:00:00Z', credit: '0.20' },
      { number: '919111122222', status: '2', desc: 'FAILED', date: '2026-12-25T10:01:00Z' },
    ] }]);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ providerRequestId: 'req-1', recipient: '919876543210', normalizedStatus: 'delivered', billingEvidence: { reported_credit: '0.20' } });
    expect(events[1]).toMatchObject({ recipient: '919111122222', normalizedStatus: 'failed' });
  });

  it('normalizes Meta status batches and preserves only safe provider error and billing fields', () => {
    const events = normalizeMetaWebhook({ entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: 'phone-1' }, statuses: [
        { id: 'wamid-1', status: 'delivered', timestamp: '1798266400', recipient_id: '919876543210', pricing: { billable: true, category: 'utility', pricing_model: 'PMP' } },
        { id: 'wamid-2', status: 'failed', timestamp: '1798266401', errors: [{ code: 131049, title: 'Not delivered' }] },
      ],
    } }] }] });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ providerMessageId: 'wamid-1', providerAccountRef: 'waba-1', providerSenderRef: 'phone-1', normalizedStatus: 'delivered', billingEvidence: { billable: true, category: 'utility' } });
    expect(events[1]?.safePayload).toEqual({ error_codes: [131049] });
  });

  it('accepts only outbound MSG91 WhatsApp delivery reports and keeps WAMID/request IDs distinct', () => {
    const event = normalizeMsg91WhatsAppWebhook({
      direction: '1', eventName: 'read', requestId: 'req-1', uuid: 'wamid-1', customerNumber: '919876543210', integratedNumber: '919111122222', ts: '2026-12-25T10:00:00Z',
    })[0];
    expect(event).toMatchObject({ providerMessageId: 'wamid-1', providerRequestId: 'req-1', normalizedStatus: 'read', recipient: '919876543210' });
    expect(normalizeMsg91WhatsAppWebhook({ direction: '0', eventName: 'delivered', requestId: 'reply' })).toEqual([]);
  });
});
