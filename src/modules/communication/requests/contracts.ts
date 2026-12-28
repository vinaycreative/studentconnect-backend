import { createHash } from 'node:crypto';
import { z } from 'zod';
import { category, channel } from '../settings/policy.js';
import { languageSchema, templateKeySchema } from '../templates/contracts.js';

export const MAX_BULK_RECIPIENTS = 500;
export const MAX_TARGETS_PER_REQUEST = 100;

export const MANUAL_RECIPIENT_TYPES = ['student', 'member', 'guardian', 'enquiry'] as const;
export type ManualRecipientType = (typeof MANUAL_RECIPIENT_TYPES)[number];

export const MANUAL_AUDIENCE_TYPES = [
  'all_students',
  'all_staff',
  'all_members',
  'all_enquiries',
  'branch_students',
  'branch_staff',
  'branch_enquiries',
  'course',
  'batch',
  'student',
  'member',
  'enquiry',
] as const;
export type ManualAudienceType = (typeof MANUAL_AUDIENCE_TYPES)[number];

export const REQUEST_STATUSES = [
  'draft', 'submitted', 'queued', 'scheduled', 'published',
  'processing', 'completed', 'partially_completed', 'failed', 'cancelled',
] as const;

export const RECIPIENT_PROCESSING_STATUSES = [
  'pending', 'processed', 'deferred', 'suppressed', 'invalid', 'skipped', 'failed', 'cancelled', 'simulated',
] as const;

const NO_HEADER_INJECTION = /^[^\r\n\0]+$/;
const UNSAFE_HTML_PATTERN = /<\s*(script|iframe|object|embed|style|form|input|button|link|meta)\b|\bon[a-z]+\s*=|javascript\s*:|data\s*:\s*text\/html/i;
const unique = <T>(values: T[]) => values.length === new Set(values).size;

export const manualTargetSchema = z.strictObject({
  audience_type: z.enum(MANUAL_AUDIENCE_TYPES),
  branch_id: z.uuid().nullable().optional(),
  course_id: z.uuid().nullable().optional(),
  batch_id: z.uuid().nullable().optional(),
  student_id: z.uuid().nullable().optional(),
  member_id: z.uuid().nullable().optional(),
  enquiry_id: z.uuid().nullable().optional(),
}).superRefine((t, ctx) => {
  const populated = (['branch_id', 'course_id', 'batch_id', 'student_id', 'member_id', 'enquiry_id'] as const)
    .filter((k) => t[k] !== null && t[k] !== undefined);
  const expected: Record<ManualAudienceType, string | null> = {
    all_students: null,
    all_staff: null,
    all_members: null,
    all_enquiries: null,
    branch_students: 'branch_id',
    branch_staff: 'branch_id',
    branch_enquiries: 'branch_id',
    course: 'course_id',
    batch: 'batch_id',
    student: 'student_id',
    member: 'member_id',
    enquiry: 'enquiry_id',
  };
  const needed = expected[t.audience_type];
  if (needed === null && populated.length > 0) {
    ctx.addIssue({ code: 'custom', message: `${t.audience_type} must not include target reference IDs` });
  } else if (needed !== null && (populated.length !== 1 || populated[0] !== needed)) {
    ctx.addIssue({ code: 'custom', message: `${t.audience_type} requires only ${needed}` });
  }
});

export type ManualTargetInput = z.infer<typeof manualTargetSchema>;

export const attachmentRefSchema = z.strictObject({ file_id: z.uuid() });

/** A tenant-local business resource used to resolve authoritative context. */
export const sourceReferenceSchema = z.strictObject({
  resource_type: z.enum(['enquiry', 'student', 'fee_installment', 'batch', 'attendance_absence', 'lecture', 'holiday', 'assignment', 'examination', 'published_result']),
  resource_id: z.uuid(),
});
export type ContextualReference = z.infer<typeof sourceReferenceSchema>;

const compositionSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('custom'),
    title: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION),
    subject: z.string().trim().min(1).max(200).regex(NO_HEADER_INJECTION).optional(),
    content: z.string().trim().min(1).max(10_000).refine((v) => !UNSAFE_HTML_PATTERN.test(v), 'Unsafe markup is not permitted'),
  }),
  z.strictObject({
    mode: z.literal('template'),
    template_id: z.uuid().optional(),
    template_key: templateKeySchema.optional(),
    language: languageSchema.default('en'),
    variables: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  }),
]);

const communicationPreviewBaseSchema = z.strictObject({
  request_type: z.enum(['individual', 'bulk']),
  category,
  channels: z.array(channel).min(1).max(4).refine(unique, 'Duplicate channels are not allowed'),
  recipient_categories: z.array(z.enum(MANUAL_RECIPIENT_TYPES)).max(4).default([])
    .refine(unique, 'Duplicate recipient categories are not allowed'),
  targets: z.array(manualTargetSchema).max(MAX_TARGETS_PER_REQUEST).default([]),
  source_reference: sourceReferenceSchema.optional(),
  composition: compositionSchema,
  attachments: z.array(attachmentRefSchema).max(10)
    .refine((items) => unique(items.map((i) => i.file_id)), 'Duplicate attachment file IDs are not allowed')
    .default([]),
});

const validatePreviewContract = (value: z.infer<typeof communicationPreviewBaseSchema>, ctx: z.RefinementCtx) => {
  if (!value.source_reference && value.targets.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['targets'], message: 'targets or source_reference is required' });
  }
  if (!value.source_reference && value.recipient_categories.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['recipient_categories'], message: 'recipient_categories is required without contextual communication' });
  }
  if (value.composition.mode === 'template' && !value.composition.template_id && !value.composition.template_key && !value.source_reference) {
    ctx.addIssue({ code: 'custom', path: ['composition'], message: 'template_id or template_key is required without contextual communication' });
  }
};

export const communicationPreviewSchema = communicationPreviewBaseSchema.superRefine(validatePreviewContract);

export const submitCommunicationRequestSchema = communicationPreviewBaseSchema.extend({
  idempotency_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/),
  scheduled_at: z.iso.datetime({ offset: true }).optional(),
  simulate_external: z.boolean().default(false),
  allow_partial_channels: z.boolean().default(false),
}).superRefine(validatePreviewContract);

export const rescheduleRequestSchema = z.strictObject({
  scheduled_at: z.iso.datetime({ offset: true }),
  expected_schedule_revision: z.number().int().positive().optional(),
});

export const listRequestsQuerySchema = z.strictObject({
  request_type: z.enum(['announcement', 'individual', 'bulk', 'automated', 'reminder']).optional(),
  category: category.optional(),
  channel: channel.optional(),
  status: z.enum(REQUEST_STATUSES).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const listRecipientsQuerySchema = z.strictObject({
  recipient_type: z.enum(MANUAL_RECIPIENT_TYPES).optional(),
  processing_status: z.enum(RECIPIENT_PROCESSING_STATUSES).optional(),
  eligibility_status: z.enum(['eligible', 'deferred', 'suppressed', 'invalid']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const cancelRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(500).optional(),
});

export function deduplicateManualTargets(targets: ManualTargetInput[]): ManualTargetInput[] {
  const seen = new Set<string>();
  const out: ManualTargetInput[] = [];
  for (const t of targets) {
    const key = [
      t.audience_type, t.branch_id ?? '', t.course_id ?? '', t.batch_id ?? '',
      t.student_id ?? '', t.member_id ?? '', t.enquiry_id ?? '',
    ].join('|');
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

export function maskEmail(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const at = trimmed.indexOf('@');
  if (at <= 0) return '***';
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

export function maskPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function computeRequestHash(payload: unknown): string {
  const canonical = JSON.stringify(payload, (_key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = (value as Record<string, unknown>)[k];
      }
      return sorted;
    }
    return value;
  });
  return createHash('sha256').update(canonical).digest('hex');
}
