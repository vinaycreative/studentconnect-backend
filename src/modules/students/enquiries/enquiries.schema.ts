import { z } from 'zod';

const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const courseIds = z.array(z.uuid('Invalid course ID')).max(50).refine((ids) => new Set(ids).size === ids.length, 'Duplicate course IDs are not allowed').default([]);

export const enquiryInstituteParamsSchema = z.object({ instituteId: z.uuid('Invalid institute ID') });
export const enquiryParamsSchema = z.object({ instituteId: z.uuid('Invalid institute ID'), enquiryId: z.uuid('Invalid enquiry ID') });
export const followupParamsSchema = enquiryParamsSchema.extend({ followupId: z.uuid('Invalid follow-up ID') });

export const listEnquiriesQuerySchema = z.object({
  search: z.string().trim().max(120).optional().transform((v) => v || undefined),
  status: z.enum(['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost']).optional(),
  branch_id: z.uuid('Invalid branch ID').optional(),
  assigned_member_id: z.uuid('Invalid member ID').optional(),
  source: z.enum(['walk_in', 'website', 'phone', 'referral', 'social_media', 'other']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createEnquirySchema = z.object({
  student_name: z.string().trim().min(1).max(200),
  email: nullableText(320), phone: nullableText(40), guardian_name: nullableText(200), guardian_phone: nullableText(40),
  source: z.enum(['walk_in', 'website', 'phone', 'referral', 'social_media', 'other']).default('other'),
  source_details: z.record(z.string(), z.unknown()).default({}), branch_id: z.uuid('Invalid branch ID').nullable().optional(),
  assigned_member_id: z.uuid('Invalid member ID').nullable().optional(), message: nullableText(4000), course_ids: courseIds,
}).strict().superRefine((value, ctx) => {
  if (!value.email?.trim() && !value.phone?.trim() && !value.guardian_phone?.trim()) {
    ctx.addIssue({ code: 'custom', path: ['phone'], message: 'At least one contact method is required' });
  }
});

export const updateEnquirySchema = z.object({
  student_name: z.string().trim().min(1).max(200).optional(), email: nullableText(320), phone: nullableText(40), guardian_name: nullableText(200), guardian_phone: nullableText(40),
  source: z.enum(['walk_in', 'website', 'phone', 'referral', 'social_media', 'other']).optional(), source_details: z.record(z.string(), z.unknown()).optional(),
  branch_id: z.uuid('Invalid branch ID').optional(), assigned_member_id: z.uuid('Invalid member ID').optional(), message: nullableText(4000),
  status: z.enum(['new', 'contacted', 'interested', 'follow_up', 'converted', 'lost']).optional(), lost_reason: nullableText(2000), course_ids: courseIds.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one enquiry field is required');

const timestamp = z.string().datetime({ offset: true });
export const createFollowupSchema = z.object({
  member_id: z.uuid('Invalid member ID'), interaction_type: z.enum(['call', 'meeting', 'email', 'message', 'note', 'other']), notes: nullableText(4000), outcome: nullableText(2000),
  followup_at: timestamp.nullable().optional(), completed_at: timestamp.nullable().optional(), status: z.enum(['pending', 'completed', 'cancelled']).default('pending'),
}).strict();
export const updateFollowupSchema = createFollowupSchema.partial().strict().refine((value) => Object.keys(value).length > 0, 'At least one follow-up field is required');

export type ListEnquiriesQuery = z.infer<typeof listEnquiriesQuerySchema>;
export type CreateEnquiryInput = z.infer<typeof createEnquirySchema>;
export type UpdateEnquiryInput = z.infer<typeof updateEnquirySchema>;
export type CreateFollowupInput = z.infer<typeof createFollowupSchema>;
export type UpdateFollowupInput = z.infer<typeof updateFollowupSchema>;
