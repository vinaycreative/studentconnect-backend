import { z } from 'zod';

const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;

const optionalNullableText = (max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(max))
    .nullable()
    .optional();

const emailSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.email('Invalid email address').max(320));

const phoneSchema = z
  .string()
  .transform((v) => v.trim().replace(/[\s()-]+/g, ''))
  .pipe(z.string().regex(E164_PHONE_REGEX, 'Phone must be in E.164 format (e.g. +919876543210)'));

export const branchInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const branchParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  branchId: z.uuid('Invalid branch ID'),
});

export const listBranchesQuerySchema = z.object({
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  include_archived: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).default(false),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createBranchSchema = z
  .object({
    name: z.string().trim().min(1, 'Branch name is required').max(160),
    email: emailSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    address: optionalNullableText(500),
    city: optionalNullableText(120),
    state: optionalNullableText(120),
    postal_code: optionalNullableText(20),
  })
  .strict();

export const updateBranchSchema = z
  .object({
    name: z.string().trim().min(1, 'Branch name is required').max(160).optional(),
    email: emailSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    address: optionalNullableText(500),
    city: optionalNullableText(120),
    state: optionalNullableText(120),
    postal_code: optionalNullableText(20),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one branch field must be provided for update',
  });

export const branchDefaultReplacementSchema = z
  .object({
    replacement_branch_id: z.uuid('Invalid replacement branch ID').optional(),
  })
  .strict();

export type ListBranchesQuery = z.infer<typeof listBranchesQuerySchema>;
export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;
export type BranchDefaultReplacementInput = z.infer<typeof branchDefaultReplacementSchema>;
