import { z } from 'zod';
import { validatePasswordPolicy } from './password-policy.js';

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(3, 'Identifier must be at least 3 characters')
    .max(255, 'Identifier cannot exceed 255 characters'),
  password: z
    .string()
    .min(1, 'Password is required')
    .max(128, 'Password cannot exceed 128 characters'),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const invitationAcceptSchema = z.object({
  token: z
    .string()
    .trim()
    .min(16, 'Invalid token length'),
  password: z
    .string()
    .min(15, 'Password must be at least 15 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .refine((pwd) => validatePasswordPolicy(pwd).valid, {
      message: 'Password does not meet security requirements or is too common',
    })
    .optional(),
});

export type InvitationAcceptInput = z.infer<typeof invitationAcceptSchema>;

export const forgotPasswordSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(3, 'Identifier must be at least 3 characters')
    .max(255, 'Identifier cannot exceed 255 characters'),
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z
    .string()
    .trim()
    .min(16, 'Invalid token length'),
  newPassword: z
    .string()
    .min(15, 'Password must be at least 15 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .refine((pwd) => validatePasswordPolicy(pwd).valid, {
      message: 'Password does not meet security requirements or is too common',
    }),
});

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(1, 'Current password is required'),
  newPassword: z
    .string()
    .min(15, 'Password must be at least 15 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .refine((pwd) => validatePasswordPolicy(pwd).valid, {
      message: 'Password does not meet security requirements or is too common',
    }),
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const switchInstituteSchema = z.object({
  instituteId: z.string().uuid('Invalid institute ID format'),
});

export type SwitchInstituteInput = z.infer<typeof switchInstituteSchema>;
