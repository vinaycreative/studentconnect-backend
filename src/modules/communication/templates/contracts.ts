import { z } from 'zod';
import { channel, type Channel } from '../settings/policy.js';
import { externalChannelSchema, providerIdSchema } from '../providers/registry.js';

export const TEMPLATE_CATEGORIES = [
  'announcement', 'enquiry', 'student', 'fees', 'attendance',
  'academic', 'exam', 'website', 'communication', 'platform',
] as const;
export const TEMPLATE_STATUSES = ['draft', 'active', 'disabled', 'archived'] as const;
export const APPROVAL_STATUSES = ['not_submitted', 'pending_approval', 'approved', 'rejected', 'paused', 'revoked'] as const;

export const templateKeySchema = z.string().regex(/^[a-z][a-z0-9._-]{1,99}$/);
export const languageSchema = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);
export const categorySchema = z.enum(TEMPLATE_CATEGORIES);

const NO_HEADER_INJECTION = /^[^\r\n\0]+$/;
const UNSAFE_HTML_PATTERN = /<\s*(script|iframe|object|embed|style|form|input|button|link|meta)\b|\bon[a-z]+\s*=|javascript\s*:|data\s*:\s*text\/html/i;

export const inAppContentSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION),
  message: z.string().trim().min(1).max(2000),
  action_data: z.strictObject({
    resource_type: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
    action: z.enum(['view']),
  }).optional(),
});

export const emailContentSchema = z.strictObject({
  subject: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION),
  text: z.string().trim().min(1).max(10_000),
  html: z.string().max(25_000).refine((v) => !UNSAFE_HTML_PATTERN.test(v), 'Unsafe HTML markup is not allowed').optional(),
  preheader: z.string().trim().max(180).regex(NO_HEADER_INJECTION).optional(),
  heading: z.string().trim().max(160).regex(NO_HEADER_INJECTION).optional(),
  use_layout: z.boolean().default(true),
});

export const smsContentSchema = z.strictObject({
  body: z.string().trim().min(1).max(1000),
  variable_mapping: z.record(z.string(), z.string().regex(/^[A-Za-z0-9_]{1,40}$/)).optional(),
});

export const whatsappContentSchema = z.strictObject({
  category: z.enum(['utility', 'authentication', 'marketing', 'service']).default('utility'),
  header: z.string().trim().min(1).max(60).regex(NO_HEADER_INJECTION).optional(),
  body: z.string().trim().min(1).max(1024),
  footer: z.string().trim().min(1).max(60).regex(NO_HEADER_INJECTION).optional(),
  buttons: z.array(z.strictObject({
    type: z.enum(['quick_reply', 'url']),
    text: z.string().trim().min(1).max(25),
    url: z.url().optional(),
  })).max(3).optional(),
  variable_mapping: z.record(z.string(), z.string().regex(/^[0-9]{1,2}$/)).optional(),
});

export function validateChannelContent(via: Channel, content: unknown) {
  if (via === 'in_app') return inAppContentSchema.safeParse(content);
  if (via === 'email') return emailContentSchema.safeParse(content);
  if (via === 'sms') return smsContentSchema.safeParse(content);
  return whatsappContentSchema.safeParse(content);
}

export const createSystemTemplateSchema = z.strictObject({
  template_key: templateKeySchema,
  event_type: z.string().min(1).max(100).nullable().optional(),
  category: categorySchema,
  channel,
  language: languageSchema.default('en'),
  name: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION).nullable().optional(),
  content: z.record(z.string(), z.unknown()),
  variable_schema: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,63}$/)).max(30).default([]),
  mandatory_variables: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,63}$/)).max(30).default([]),
  allow_customization: z.boolean().default(true),
});

export const customizeTemplateSchema = z.strictObject({
  system_template_id: z.uuid(),
  language: languageSchema.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  subject: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION).nullable().optional(),
  content: z.record(z.string(), z.unknown()),
});

export const createTemplateVersionSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  subject: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION).nullable().optional(),
  content: z.record(z.string(), z.unknown()),
});

export const updateDraftTemplateSchema = z.strictObject({
  expected_revision: z.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(),
  subject: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION).nullable().optional(),
  content: z.record(z.string(), z.unknown()).optional(),
  allow_customization: z.boolean().optional(),
}).refine((v) => Object.keys(v).some((k) => k !== 'expected_revision'), {
  message: 'At least one updatable field is required',
});

export const listTemplatesQuerySchema = z.strictObject({
  template_key: templateKeySchema.optional(),
  category: categorySchema.optional(),
  channel: channel.optional(),
  language: languageSchema.optional(),
  status: z.enum(TEMPLATE_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const previewTemplateSchema = z.strictObject({
  variables: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  timezone: z.string().min(1).max(64).default('Asia/Kolkata'),
});

export const activateTemplateSchema = z.strictObject({
  expected_revision: z.number().int().positive(),
});

export const createApprovalSchema = z.strictObject({
  template_id: z.uuid(),
  provider_config_id: z.uuid(),
  sender_identity_id: z.uuid().nullable().optional(),
  provider_template_ref: z.string().trim().min(1).max(160).nullable().optional(),
  provider_template_category: z.enum(['utility', 'authentication', 'marketing', 'transactional', 'service']).nullable().optional(),
  is_simulated: z.boolean().default(false),
});

export const simulatedApprovalOutcomeSchema = z.strictObject({
  expected_version: z.number().int().positive(),
  outcome: z.enum(['pending_approval', 'approved', 'rejected', 'paused', 'revoked']),
  provider_template_ref: z.string().trim().min(1).max(160).optional(),
  rejection_reason: z.string().trim().min(1).max(500).optional(),
});

export const restoreDefaultSchema = z.strictObject({
  template_key: templateKeySchema,
  channel,
  language: languageSchema.default('en'),
});

export const externalProviderQuerySchema = z.strictObject({
  channel: externalChannelSchema.optional(),
  provider: providerIdSchema.optional(),
});
