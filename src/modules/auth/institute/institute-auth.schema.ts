import { z } from 'zod';
import type { IdentifierType } from './institute-auth.types.js';

const E164_PHONE = /^\+[1-9]\d{6,14}$/;

export const normalizeEmail = (value: string): string => value.trim().toLowerCase();

export const normalizePhone = (value: string): string => value.trim().replace(/[\s()-]+/g, '');

const emailSchema = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email('Invalid email address').max(320));

const phoneSchema = z
  .string()
  .transform(normalizePhone)
  .pipe(z.string().regex(E164_PHONE, 'Phone must be in E.164 format (e.g. +919876543210)'));

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((v) => !v.includes('\u0000'), 'Invalid password characters')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Password must include a letter and a number');

export const registerSchema = z
  .object({
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    password: passwordSchema,
  })
  .refine((d) => d.email !== undefined || d.phone !== undefined, {
    message: 'Email or phone is required',
  });

export const verifySchema = z.object({
  token: z.string().trim().min(1, 'Verification token is required'),
});

export const activateSchema = z.object({
  token: z.string().trim().min(1, 'Activation token is required'),
  password: passwordSchema,
});

export const resendActivationSchema = z.object({
  email: emailSchema,
});

export const resendSchema = z
  .object({
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
  })
  .refine((d) => (d.email !== undefined) !== (d.phone !== undefined), {
    message: 'Provide either email or phone',
  });

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or phone is required').max(320),
  password: z.string().min(1, 'Password is required').max(128),
});

export const refreshSchema = z.object({
  refresh_token: z.string().trim().min(1).optional(),
  institute_id: z.uuid('Invalid institute ID').optional(),
});

export const switchWorkspaceSchema = z.object({
  institute_id: z.uuid('Invalid institute ID'),
});

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Current password is required').max(128),
    new_password: passwordSchema,
  })
  .refine((d) => d.current_password !== d.new_password, {
    message: 'New password must be different from current password',
  });

export const sessionParamsSchema = z.object({
  sessionId: z.uuid('Invalid session ID'),
});

export const revokeSessionsQuerySchema = z.object({
  include_current: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const parseIdentifier = (raw: string): { type: IdentifierType; value: string } => {
  const trimmed = raw.trim();
  return trimmed.includes('@')
    ? { type: 'email', value: emailSchema.parse(trimmed) }
    : { type: 'phone', value: phoneSchema.parse(trimmed) };
};

export type RegisterInput = z.infer<typeof registerSchema>;
export type ActivateInput = z.infer<typeof activateSchema>;
export type ResendActivationInput = z.infer<typeof resendActivationSchema>;
export type ResendInput = z.infer<typeof resendSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
