import { z } from 'zod';
import { emailSchema, passwordSchema, phoneSchema } from '../../../utils/validation.js';

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const isValidPastOrTodayDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return false;
  }
  const todayUtc = new Date().toISOString().slice(0, 10);
  return value <= todayUtc;
};

const optionalNullableText = (max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(max))
    .nullable()
    .optional();

const avatarUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(isValidHttpUrl, 'Avatar URL must use http or https');

const dateOfBirthSchema = z
  .string()
  .trim()
  .refine(isValidPastOrTodayDate, 'date_of_birth must be a valid YYYY-MM-DD date not in the future');

const time24hSchema = z
  .string()
  .trim()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Time must be in HH:MM 24-hour format');

export const memberNotificationPreferencesSchema = z
  .object({
    email_enabled: z.boolean().optional(),
    sms_enabled: z.boolean().optional(),
    whatsapp_enabled: z.boolean().optional(),
    in_app_enabled: z.boolean().optional(),
    marketing_enabled: z.boolean().optional(),
    quiet_hours_start: time24hSchema.nullable().optional(),
    quiet_hours_end: time24hSchema.nullable().optional(),
  })
  .strict();

export const memberInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const memberParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  memberId: z.uuid('Invalid member ID'),
});

export const invitationParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  invitationId: z.uuid('Invalid invitation ID'),
});

export const listMembersQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  include_archived: z.coerce.boolean().default(false),
  branch_access_type: z.enum(['all', 'selected']).optional(),
  branch_id: z.uuid('Invalid branch ID').optional(),
  role_id: z.uuid('Invalid role ID').optional(),
  has_auth: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  invitation_status: z.enum(['pending', 'accepted', 'revoked', 'expired', 'none']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listInvitationsQuerySchema = z.object({
  member_id: z.uuid('Invalid member ID').optional(),
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']).optional(),
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createMemberSchema = z
  .object({
    first_name: z.string().trim().min(1, 'first_name is required').max(100),
    last_name: optionalNullableText(100),
    email: emailSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    avatar_url: avatarUrlSchema.nullable().optional(),
    date_of_birth: dateOfBirthSchema.nullable().optional(),
    gender: optionalNullableText(40),
    address: optionalNullableText(500),
    notification_preferences: memberNotificationPreferencesSchema.optional(),
    branch_access_type: z.enum(['all', 'selected']).optional(),
    branch_ids: z.array(z.uuid('Invalid branch ID')).max(200).optional(),
    role_ids: z.array(z.uuid('Invalid role ID')).max(50).optional(),
  })
  .strict();

export const updateMemberSchema = z
  .object({
    first_name: z.string().trim().min(1, 'first_name cannot be empty').max(100).optional(),
    last_name: optionalNullableText(100),
    email: emailSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    avatar_url: avatarUrlSchema.nullable().optional(),
    date_of_birth: dateOfBirthSchema.nullable().optional(),
    gender: optionalNullableText(40),
    address: optionalNullableText(500),
    notification_preferences: memberNotificationPreferencesSchema.optional(),
    branch_access_type: z.enum(['all', 'selected']).optional(),
    branch_ids: z.array(z.uuid('Invalid branch ID')).max(200).optional(),
    role_ids: z.array(z.uuid('Invalid role ID')).max(50).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one member field must be provided for update',
  });

export const inviteMemberSchema = z
  .object({
    email: emailSchema.optional(),
  })
  .strict();

export const inspectInvitationSchema = z
  .object({
    token: z.string().trim().min(1, 'Invitation token is required'),
  })
  .strict();

export const acceptInvitationSchema = z
  .object({
    token: z.string().trim().min(1, 'Invitation token is required'),
    password: passwordSchema.optional(),
  })
  .strict();

export type ListMembersQuery = z.infer<typeof listMembersQuerySchema>;
export type ListInvitationsQuery = z.infer<typeof listInvitationsQuerySchema>;
export type CreateMemberInput = z.infer<typeof createMemberSchema>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;
export type InspectInvitationInput = z.infer<typeof inspectInvitationSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
