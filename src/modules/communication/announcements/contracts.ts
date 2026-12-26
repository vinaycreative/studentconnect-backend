import { z } from 'zod';
import { channel, recipient } from '../settings/policy.js';

export const AUDIENCE_TYPES = [
  'all_students',
  'all_staff',
  'all_members',
  'branch_students',
  'branch_staff',
  'course',
  'batch',
  'student',
  'member',
] as const;

export const ANNOUNCEMENT_PRIORITIES = ['normal', 'important'] as const;
export const ANNOUNCEMENT_STATUSES = ['draft', 'scheduled', 'published', 'withdrawn', 'archived'] as const;
export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;
export const MAX_ATTACHMENTS_PER_ANNOUNCEMENT = 10;
export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024;

export type AudienceType = (typeof AUDIENCE_TYPES)[number];
export type AnnouncementPriority = (typeof ANNOUNCEMENT_PRIORITIES)[number];
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

const unique = <T>(values: T[]) => values.length === new Set(values).size;

export const announcementTargetSchema = z.strictObject({
  audience_type: z.enum(AUDIENCE_TYPES),
  branch_id: z.uuid().nullable().optional(),
  course_id: z.uuid().nullable().optional(),
  batch_id: z.uuid().nullable().optional(),
  student_id: z.uuid().nullable().optional(),
  member_id: z.uuid().nullable().optional(),
}).superRefine((target, ctx) => {
  const populated = (['branch_id', 'course_id', 'batch_id', 'student_id', 'member_id'] as const)
    .filter((key) => target[key] !== null && target[key] !== undefined);
  const expected: Record<AudienceType, string | null> = {
    all_students: null,
    all_staff: null,
    all_members: null,
    branch_students: 'branch_id',
    branch_staff: 'branch_id',
    course: 'course_id',
    batch: 'batch_id',
    student: 'student_id',
    member: 'member_id',
  };
  const needed = expected[target.audience_type];
  if (needed === null && populated.length > 0) {
    ctx.addIssue({ code: 'custom', message: `${target.audience_type} must not include target reference IDs` });
  } else if (needed !== null && (populated.length !== 1 || populated[0] !== needed)) {
    ctx.addIssue({ code: 'custom', message: `${target.audience_type} requires only ${needed}` });
  }
});

export type AnnouncementTargetInput = z.infer<typeof announcementTargetSchema>;

export const attachmentRefSchema = z.strictObject({
  file_id: z.uuid(),
});

export type AnnouncementAttachment = {
  file_id: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
};

const channelsSchema = z.array(channel).min(1).max(4).refine(unique, 'Duplicate channels are not allowed');
const categoriesSchema = z.array(recipient).min(1).max(3).refine(unique, 'Duplicate recipient categories are not allowed');
const attachmentsInputSchema = z.array(attachmentRefSchema).max(MAX_ATTACHMENTS_PER_ANNOUNCEMENT)
  .refine((items) => unique(items.map((item) => item.file_id)), 'Duplicate attachment file IDs are not allowed');
const targetsInputSchema = z.array(announcementTargetSchema).max(100);

export const createAnnouncementSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(10_000),
  priority: z.enum(ANNOUNCEMENT_PRIORITIES).default('normal'),
  channels: channelsSchema.default(['in_app']),
  recipient_categories: categoriesSchema.default(['student', 'member']),
  attachments: attachmentsInputSchema.default([]),
  targets: targetsInputSchema.default([]),
  expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
});

export const updateAnnouncementSchema = z.strictObject({
  expected_revision: z.number().int().positive(),
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().trim().min(1).max(10_000).optional(),
  priority: z.enum(ANNOUNCEMENT_PRIORITIES).optional(),
  channels: channelsSchema.optional(),
  recipient_categories: categoriesSchema.optional(),
  attachments: attachmentsInputSchema.optional(),
  targets: targetsInputSchema.optional(),
  expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
}).refine((value) => Object.keys(value).some((key) => key !== 'expected_revision'), {
  message: 'At least one updatable field must be provided',
});

export const listAnnouncementsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  status: z.enum(ANNOUNCEMENT_STATUSES).optional(),
  include_archived: z.enum(['true', 'false']).optional(),
  priority: z.enum(ANNOUNCEMENT_PRIORITIES).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export const scheduleAnnouncementSchema = z.strictObject({
  expected_revision: z.number().int().positive().optional(),
  scheduled_at: z.iso.datetime({ offset: true }),
});

export const cancelScheduleSchema = z.strictObject({
  expected_revision: z.number().int().positive().optional(),
});

export const withdrawAnnouncementSchema = z.strictObject({
  reason: z.string().trim().min(1).max(500).optional(),
});

export const correctAnnouncementSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().trim().min(1).max(10_000).optional(),
  priority: z.enum(ANNOUNCEMENT_PRIORITIES).optional(),
  channels: channelsSchema.optional(),
  recipient_categories: categoriesSchema.optional(),
  attachments: attachmentsInputSchema.optional(),
  targets: targetsInputSchema.optional(),
  expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
});

export const publishAnnouncementSchema = z.strictObject({
  idempotency_key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/).optional(),
});

export const audiencePreviewSchema = z.strictObject({
  targets: targetsInputSchema.min(1),
  recipient_categories: categoriesSchema.default(['student', 'member']),
  channels: channelsSchema.default(['in_app']),
});

export function canonicalTargetKey(target: AnnouncementTargetInput): string {
  return [
    target.audience_type,
    target.branch_id ?? '',
    target.course_id ?? '',
    target.batch_id ?? '',
    target.student_id ?? '',
    target.member_id ?? '',
  ].join(':');
}

export function deduplicateTargets(targets: AnnouncementTargetInput[]): AnnouncementTargetInput[] {
  const seen = new Set<string>();
  const result: AnnouncementTargetInput[] = [];
  for (const target of targets) {
    const key = canonicalTargetKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      audience_type: target.audience_type,
      branch_id: target.branch_id ?? null,
      course_id: target.course_id ?? null,
      batch_id: target.batch_id ?? null,
      student_id: target.student_id ?? null,
      member_id: target.member_id ?? null,
    });
  }
  return result;
}
