import { z } from 'zod';

export const inviteStaffSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(255, 'Full name cannot exceed 255 characters'),
  email: z
    .string()
    .trim()
    .email('Invalid email address')
    .max(255, 'Email cannot exceed 255 characters'),
  role: z
    .string()
    .trim()
    .min(2, 'Role must be at least 2 characters')
    .max(50, 'Role cannot exceed 50 characters'),
  branchId: z.string().uuid('Invalid branch ID').optional().nullable(),
});

export type InviteStaffInput = z.infer<typeof inviteStaffSchema>;

export const updateStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(255).optional(),
  role: z.string().trim().min(2).max(50).optional(),
  branchId: z.string().uuid().optional().nullable(),
});

export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
