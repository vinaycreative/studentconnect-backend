import { z } from 'zod';
import type { InstituteIdentifierType } from './institute-auth.types.js';

const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizePhone(value: string): string {
  return value.trim().replace(/[\s()-]+/g, '');
}

const emailFieldSchema = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email('Invalid email address').max(320));

const phoneFieldSchema = z
  .string()
  .transform(normalizePhone)
  .pipe(
    z
      .string()
      .regex(E164_PHONE_REGEX, 'Phone number must be in E.164 format (e.g. +919876543210)'),
  );

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .max(128, 'Password must be at most 128 characters long')
  .refine((val) => !val.includes('\u0000'), 'Password contains invalid characters')
  .refine(
    (val) => /[A-Za-z]/.test(val) && /\d/.test(val),
    'Password must contain at least one letter and one number',
  );

export const registerSchema = z
  .object({
    email: emailFieldSchema.optional(),
    phone: phoneFieldSchema.optional(),
    password: passwordSchema,
  })
  .refine((data) => data.email !== undefined || data.phone !== undefined, {
    message: 'At least one of email or phone is required',
  });

export const verifyIdentifierSchema = z.object({
  token: z.string().trim().min(1, 'Verification token is required'),
});

export const resendVerificationSchema = z
  .object({
    email: emailFieldSchema.optional(),
    phone: phoneFieldSchema.optional(),
  })
  .refine((data) => (data.email !== undefined) !== (data.phone !== undefined), {
    message: 'Provide exactly one of email or phone',
  });

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or phone is required').max(320),
  password: z.string().min(1, 'Password is required').max(128),
});

export const refreshSchema = z.object({
  refresh_token: z.string().trim().min(1).optional(),
});

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Current password is required').max(128),
    new_password: passwordSchema,
  })
  .refine((data) => data.current_password !== data.new_password, {
    message: 'New password must differ from current password',
  });

export const sessionIdParamsSchema = z.object({
  sessionId: z.uuid('Invalid session ID'),
});

export const revokeSessionsQuerySchema = z.object({
  include_current: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export function parseLoginIdentifier(raw: string): {
  type: InstituteIdentifierType;
  value: string;
} {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) {
    return {
      type: 'email',
      value: emailFieldSchema.parse(trimmed),
    };
  }
  return {
    type: 'phone',
    value: phoneFieldSchema.parse(trimmed),
  };
}

export type RegisterInput = z.infer<typeof registerSchema>;
export type VerifyIdentifierInput = z.infer<typeof verifyIdentifierSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
