import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createSenderIdentitySchema,
  normalizeAndValidateSenderValue,
  updateSenderIdentitySchema,
} from '../src/modules/communication/senders/contracts.js';

describe('COM-BE-07 sender identity contracts', () => {
  it('validates email, SMS and WhatsApp sender identity formats', () => {
    expect(normalizeAndValidateSenderValue({
      channel: 'email', provider: 'ses', identityType: 'email_address', senderValue: '  Alerts@School.edu ', replyToEmail: 'reply@school.edu',
    })).toEqual({ ok: true, senderValue: 'alerts@school.edu', replyToEmail: 'reply@school.edu' });

    expect(normalizeAndValidateSenderValue({
      channel: 'email', provider: 'smtp', identityType: 'email_domain', senderValue: 'Notice.School.EDU.',
    })).toEqual({ ok: true, senderValue: 'notice.school.edu', replyToEmail: null });

    expect(normalizeAndValidateSenderValue({
      channel: 'sms', provider: 'msg91', identityType: 'sms_sender_id', senderValue: 'stdcnt',
    })).toEqual({ ok: true, senderValue: 'STDCNT', replyToEmail: null });

    expect(normalizeAndValidateSenderValue({
      channel: 'whatsapp', provider: 'meta_cloud', identityType: 'whatsapp_phone', senderValue: '+91 (987) 654-3210',
    })).toEqual({ ok: true, senderValue: '+919876543210', replyToEmail: null });
  });

  it('rejects incompatible combinations, header injection, and sensitive metadata keys', () => {
    // Incompatible provider/channel/type
    expect(normalizeAndValidateSenderValue({
      channel: 'sms', provider: 'smtp', identityType: 'sms_sender_id', senderValue: 'STDCNT',
    }).ok).toBe(false);
    expect(normalizeAndValidateSenderValue({
      channel: 'whatsapp', provider: 'msg91', identityType: 'sms_sender_id', senderValue: 'STDCNT',
    }).ok).toBe(false);
    expect(normalizeAndValidateSenderValue({
      channel: 'sms', provider: 'msg91', identityType: 'sms_sender_id', senderValue: 'STDCNT', replyToEmail: 'x@y.com',
    }).ok).toBe(false);

    // Header injection rejected
    expect(createSenderIdentitySchema.safeParse({
      provider_config_id: randomUUID(),
      identity_type: 'email_address',
      display_name: 'School\r\nBcc: evil@attacker.test',
      sender_value: 'alerts@school.edu',
    }).success).toBe(false);
    expect(createSenderIdentitySchema.safeParse({
      provider_config_id: randomUUID(),
      identity_type: 'email_address',
      display_name: 'School',
      sender_value: 'alerts@school.edu\nInjected: header',
    }).success).toBe(false);

    // Sensitive metadata rejected & direct verification_status edits rejected
    expect(createSenderIdentitySchema.safeParse({
      provider_config_id: randomUUID(),
      identity_type: 'email_address',
      display_name: 'School',
      sender_value: 'alerts@school.edu',
      metadata: { api_key: 'secret' },
    }).success).toBe(false);
    expect(updateSenderIdentitySchema.safeParse({
      expected_version: 1,
      verification_status: 'verified',
    }).success).toBe(false);
  });
});
