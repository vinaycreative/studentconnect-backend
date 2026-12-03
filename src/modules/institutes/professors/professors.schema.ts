import { z } from 'zod';
import { createMemberSchema } from '../members/members.schema.js';

const optionalNullableText = (max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(max))
    .nullable()
    .optional();

const queryBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

export const professorInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const professorParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  professorId: z.uuid('Invalid professor ID'),
});

export const listProfessorsQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  include_archived: queryBooleanSchema.transform((v) => v ?? false),
  member_id: z.uuid('Invalid member ID').optional(),
  branch_id: z.uuid('Invalid branch ID').optional(),
  is_employee: queryBooleanSchema,
  min_experience_months: z.coerce.number().int().min(0).max(1200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createProfessorSchema = z
  .object({
    member_id: z.uuid('Invalid member ID').optional(),
    member: createMemberSchema.optional(),
    qualifications: optionalNullableText(500),
    teaching_experience_months: z.number().int().min(0).max(1200).nullable().optional(),
    bio: optionalNullableText(2000),
  })
  .strict()
  .refine((data) => Boolean(data.member_id) !== Boolean(data.member), {
    message: 'Provide either member_id or member, not both',
    path: ['member_id'],
  });

export const updateProfessorSchema = z
  .object({
    qualifications: optionalNullableText(500),
    teaching_experience_months: z.number().int().min(0).max(1200).nullable().optional(),
    bio: optionalNullableText(2000),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one professor field must be provided for update',
  });

export type ListProfessorsQuery = z.infer<typeof listProfessorsQuerySchema>;
export type CreateProfessorInput = z.infer<typeof createProfessorSchema>;
export type UpdateProfessorInput = z.infer<typeof updateProfessorSchema>;

