import { z } from 'zod';

const queryBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

const optionalNullableDescriptionSchema = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.string().min(1).max(2000))
  .nullable()
  .optional();

export const subjectInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const subjectParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  subjectId: z.uuid('Invalid subject ID'),
});

export const listSubjectsQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  include_archived: queryBooleanSchema.transform((v) => v ?? false),
  course_id: z.uuid('Invalid course ID').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createSubjectSchema = z
  .object({
    name: z.string().trim().min(1, 'Subject name is required').max(160),
    description: optionalNullableDescriptionSchema,
  })
  .strict();

export const updateSubjectSchema = z
  .object({
    name: z.string().trim().min(1, 'Subject name cannot be empty').max(160).optional(),
    description: optionalNullableDescriptionSchema,
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one subject field must be provided for update',
  });

export type ListSubjectsQuery = z.infer<typeof listSubjectsQuerySchema>;
export type CreateSubjectInput = z.infer<typeof createSubjectSchema>;
export type UpdateSubjectInput = z.infer<typeof updateSubjectSchema>;
