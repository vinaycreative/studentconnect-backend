import { z } from 'zod';

export const onboardInstituteSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  slug: z
    .string()
    .trim()
    .min(2, 'Slug must be at least 2 characters')
    .max(50)
    .regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric and hyphens only'),
  phone: z.string().trim().min(7).max(20).optional(),
  email: z.string().trim().email('Invalid email address').optional(),
  address: z.record(z.string(), z.unknown()).optional(),
  mainBranchName: z.string().trim().min(2).max(100).optional(),
});

export const updateInstituteSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().min(7).max(20).optional(),
  email: z.string().trim().email().optional(),
  address: z.record(z.string(), z.unknown()).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

export const createBranchSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .regex(/^[A-Z0-9_-]+$/, 'Branch code must be uppercase alphanumeric'),
  address: z.record(z.string(), z.unknown()).optional(),
});

export type OnboardInstituteInput = z.infer<typeof onboardInstituteSchema>;
export type UpdateInstituteInput = z.infer<typeof updateInstituteSchema>;
export type CreateBranchInput = z.infer<typeof createBranchSchema>;
