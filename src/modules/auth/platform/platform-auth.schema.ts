import { z } from 'zod';
import { emailSchema, passwordSchema, phoneSchema } from '../../../utils/validation.js';

const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'MFA code must be a 6-digit code');

export const platformLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
});

export const platformMfaVerifySchema = z.object({
  mfa_token: z.string().trim().min(1, 'MFA token is required'),
  code: totpCodeSchema,
});

export const platformOnboardingCompleteSchema = z.object({
  token: z.string().trim().min(1, 'Onboarding token is required'),
  password: passwordSchema,
});

export const platformMfaEnrollConfirmSchema = z.object({
  mfa_enroll_token: z.string().trim().min(1, 'MFA enrollment token is required'),
  code: totpCodeSchema,
});

export const platformRefreshSchema = z.object({
  refresh_token: z.string().trim().min(1).optional(),
});

export const platformChangePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Current password is required').max(128),
    new_password: passwordSchema,
  })
  .refine((d) => d.current_password !== d.new_password, {
    message: 'New password must be different from current password',
  });

export const platformSessionParamsSchema = z.object({
  sessionId: z.uuid('Invalid session ID'),
});

export const platformRevokeSessionsQuerySchema = z.object({
  include_current: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const createPlatformAccountSchema = z.object({
  first_name: z.string().trim().min(1, 'First name is required').max(100),
  last_name: z.string().trim().max(100).nullable().optional(),
  email: emailSchema,
  phone: phoneSchema.nullable().optional(),
  role_ids: z.array(z.uuid('Invalid role ID')).min(1, 'At least one role is required'),
});

export const createPlatformRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(80),
  description: z.string().trim().max(500).nullable().optional(),
  permission_ids: z.array(z.uuid('Invalid permission ID')).default([]),
});

export const updatePlatformRoleSchema = z
  .object({
    name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(80).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
  })
  .refine((d) => d.name !== undefined || d.description !== undefined || d.status !== undefined, {
    message: 'At least one field must be provided',
  });

export const setRolePermissionsSchema = z.object({
  permission_ids: z.array(z.uuid('Invalid permission ID')),
});

export const setAuthRolesSchema = z.object({
  role_ids: z.array(z.uuid('Invalid role ID')).min(1, 'At least one active role is required'),
});

export const roleParamsSchema = z.object({
  roleId: z.uuid('Invalid role ID'),
});

export const authParamsSchema = z.object({
  authId: z.uuid('Invalid platform account ID'),
});

export type PlatformLoginInput = z.infer<typeof platformLoginSchema>;
export type PlatformMfaVerifyInput = z.infer<typeof platformMfaVerifySchema>;
export type PlatformOnboardingCompleteInput = z.infer<typeof platformOnboardingCompleteSchema>;
export type PlatformMfaEnrollConfirmInput = z.infer<typeof platformMfaEnrollConfirmSchema>;
export type PlatformChangePasswordInput = z.infer<typeof platformChangePasswordSchema>;
export type CreatePlatformAccountInput = z.infer<typeof createPlatformAccountSchema>;
export type CreatePlatformRoleInput = z.infer<typeof createPlatformRoleSchema>;
export type UpdatePlatformRoleInput = z.infer<typeof updatePlatformRoleSchema>;
