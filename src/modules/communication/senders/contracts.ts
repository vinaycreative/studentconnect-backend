import { z } from 'zod';
import { emailSchema, phoneSchema } from '../../../utils/validation.js';
import { externalChannelSchema, type ExternalChannel, type ProviderId } from '../providers/registry.js';

export const SENDER_IDENTITY_TYPES = ['email_address', 'email_domain', 'sms_sender_id', 'whatsapp_phone'] as const;
export const SENDER_VERIFICATION_STATUSES = ['unverified', 'pending_verification', 'verified', 'rejected', 'revoked'] as const;
export const SENDER_ACTIVATION_STATUSES = ['inactive', 'active', 'disabled'] as const;

export const senderIdentityTypeSchema = z.enum(SENDER_IDENTITY_TYPES);
export const senderVerificationStatusSchema = z.enum(SENDER_VERIFICATION_STATUSES);
export const senderActivationStatusSchema = z.enum(SENDER_ACTIVATION_STATUSES);

export type SenderIdentityType = z.infer<typeof senderIdentityTypeSchema>;
export type SenderVerificationStatus = z.infer<typeof senderVerificationStatusSchema>;
export type SenderActivationStatus = z.infer<typeof senderActivationStatusSchema>;

const NO_HEADER_INJECTION = /^[^\r\n\0]+$/;
const SENSITIVE_KEY_PATTERN = /(pass(word)?|secret|token|api[-_]?key|auth[-_]?key|private[-_]?key|credential|bearer|signature)/i;
const DOMAIN_REGEX = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const SMS_HEADER_REGEX = /^[A-Za-z0-9_-]{3,20}$/;

const safeMetadataSchema = z.record(z.string(), z.union([z.string().max(255), z.number(), z.boolean(), z.null()]))
  .superRefine((obj, ctx) => {
    for (const key of Object.keys(obj)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'Sensitive credential fields are not allowed in sender metadata' });
      }
    }
  });

export const displayNameSchema = z.string().trim().min(1).max(120)
  .regex(NO_HEADER_INJECTION, 'Control characters are not allowed in display name');

export const createSenderIdentitySchema = z.strictObject({
  provider_config_id: z.uuid(),
  identity_type: senderIdentityTypeSchema,
  display_name: displayNameSchema,
  sender_value: z.string().trim().min(1).max(320).regex(NO_HEADER_INJECTION, 'Control characters are not allowed in sender value'),
  reply_to_email: emailSchema.nullable().optional(),
  provider_identity_ref: z.string().trim().min(1).max(255).regex(NO_HEADER_INJECTION).nullable().optional(),
  metadata: safeMetadataSchema.default({}),
  is_simulated: z.boolean().default(false),
});

export const updateSenderIdentitySchema = z.strictObject({
  expected_version: z.number().int().positive(),
  display_name: displayNameSchema.optional(),
  sender_value: z.string().trim().min(1).max(320).regex(NO_HEADER_INJECTION, 'Control characters are not allowed in sender value').optional(),
  provider_config_id: z.uuid().optional(),
  reply_to_email: emailSchema.nullable().optional(),
  provider_identity_ref: z.string().trim().min(1).max(255).regex(NO_HEADER_INJECTION).nullable().optional(),
  metadata: safeMetadataSchema.optional(),
}).refine((value) => Object.keys(value).some((key) => key !== 'expected_version'), {
  message: 'At least one updatable field is required',
});

export const listSendersQuerySchema = z.strictObject({
  channel: externalChannelSchema.optional(),
  provider_config_id: z.uuid().optional(),
  verification_status: senderVerificationStatusSchema.optional(),
  activation_status: senderActivationStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const assignManagedSenderSchema = z.strictObject({
  institute_id: z.uuid(),
});

export const senderActionSchema = z.strictObject({
  expected_version: z.number().int().positive().optional(),
});

export const selectDefaultSenderSchema = z.strictObject({
  channel: externalChannelSchema,
  provider_config_id: z.uuid(),
  sender_identity_id: z.uuid(),
});

export const simulatedVerificationSchema = z.strictObject({
  expected_version: z.number().int().positive(),
  outcome: z.enum(['verified', 'rejected', 'revoked', 'pending_verification']),
  failure_reason: z.string().trim().min(1).max(500).optional(),
});

/** Validates and normalizes channel/provider/identity_type compatibility without asserting remote approval. */
export function normalizeAndValidateSenderValue(input: {
  channel: ExternalChannel;
  provider: ProviderId;
  identityType: SenderIdentityType;
  senderValue: string;
  replyToEmail?: string | null;
}): { ok: true; senderValue: string; replyToEmail: string | null } | { ok: false; code: string; message: string } {
  if (input.channel === 'email') {
    if (!['smtp', 'resend', 'ses'].includes(input.provider) || !['email_address', 'email_domain'].includes(input.identityType)) {
      return { ok: false, code: 'UNSUPPORTED_SENDER_TYPE', message: 'Incompatible email provider or sender identity type' };
    }
    if (input.identityType === 'email_address') {
      const parsed = emailSchema.safeParse(input.senderValue);
      if (!parsed.success) return { ok: false, code: 'INVALID_SENDER_EMAIL', message: 'Invalid sender email address' };
      return { ok: true, senderValue: parsed.data, replyToEmail: input.replyToEmail ?? null };
    }
    const domain = input.senderValue.trim().toLowerCase().replace(/\.$/, '');
    if (!DOMAIN_REGEX.test(domain)) {
      return { ok: false, code: 'INVALID_SENDER_DOMAIN', message: 'Invalid sender domain name' };
    }
    return { ok: true, senderValue: domain, replyToEmail: input.replyToEmail ?? null };
  }

  if (input.replyToEmail) {
    return { ok: false, code: 'UNSUPPORTED_REPLY_TO', message: 'reply_to_email is supported for email senders only' };
  }

  if (input.channel === 'sms') {
    if (input.provider !== 'msg91' || input.identityType !== 'sms_sender_id') {
      return { ok: false, code: 'UNSUPPORTED_SENDER_TYPE', message: 'SMS senders require MSG91 and sms_sender_id' };
    }
    const header = input.senderValue.trim().toUpperCase();
    if (!SMS_HEADER_REGEX.test(header)) {
      return { ok: false, code: 'INVALID_SMS_SENDER_ID', message: 'Invalid SMS sender header format' };
    }
    return { ok: true, senderValue: header, replyToEmail: null };
  }

  if (input.channel === 'whatsapp') {
    if (!['meta_cloud', 'msg91'].includes(input.provider) || input.identityType !== 'whatsapp_phone') {
      return { ok: false, code: 'UNSUPPORTED_SENDER_TYPE', message: 'WhatsApp senders require meta_cloud/msg91 and whatsapp_phone' };
    }
    const parsed = phoneSchema.safeParse(input.senderValue);
    if (!parsed.success) {
      return { ok: false, code: 'INVALID_WHATSAPP_PHONE', message: 'WhatsApp sender phone must be in E.164 format' };
    }
    return { ok: true, senderValue: parsed.data, replyToEmail: null };
  }

  return { ok: false, code: 'UNSUPPORTED_SENDER_TYPE', message: 'Unsupported sender identity combination' };
}
