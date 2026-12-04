import { z } from 'zod';
import { isValidIsoCalendarDate } from '../academic.helper.js';

const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, 'Date must be a valid YYYY-MM-DD calendar date');

const queryBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

const optionalNullableDescriptionSchema = z
  .string()
  .transform((v) => v.trim())
  .pipe(z.string().min(1, 'Description cannot be empty').max(4000))
  .nullable()
  .optional();

const positiveCapacitySchema = z
  .number()
  .int('Capacity must be an integer')
  .min(1, 'Capacity must be positive')
  .max(100000, 'Capacity cannot exceed 100000');

export const batchInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const batchParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  batchId: z.uuid('Invalid batch ID'),
});

export const listBatchesQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  branch_id: z.uuid('Invalid branch ID').optional(),
  course_id: z.uuid('Invalid course ID').optional(),
  session_id: z.uuid('Invalid session ID').optional(),
  status: z.enum(['upcoming', 'active', 'completed', 'cancelled', 'archived']).optional(),
  include_archived: queryBooleanSchema.transform((v) => v ?? false),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createBatchSchema = z
  .object({
    branch_id: z.uuid('Invalid branch ID'),
    course_id: z.uuid('Invalid course ID'),
    name: z.string().trim().min(1, 'Batch name is required').max(160),
    session_id: z.uuid('Invalid session ID').nullable().optional(),
    description: optionalNullableDescriptionSchema,
    capacity: positiveCapacitySchema.nullable().optional(),
    start_date: isoDateSchema.nullable().optional(),
    end_date: isoDateSchema.nullable().optional(),
    status: z.enum(['upcoming', 'active']).default('active'),
  })
  .strict()
  .refine((data) => !data.start_date || !data.end_date || data.end_date >= data.start_date, {
    message: 'end_date cannot precede start_date',
    path: ['end_date'],
  });

export const updateBatchSchema = z
  .object({
    name: z.string().trim().min(1, 'Batch name cannot be empty').max(160).optional(),
    session_id: z.uuid('Invalid session ID').nullable().optional(),
    description: optionalNullableDescriptionSchema,
    capacity: positiveCapacitySchema.nullable().optional(),
    start_date: isoDateSchema.nullable().optional(),
    end_date: isoDateSchema.nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one batch field must be provided for update',
  })
  .refine((data) => !data.start_date || !data.end_date || data.end_date >= data.start_date, {
    message: 'end_date cannot precede start_date',
    path: ['end_date'],
  });

export type ListBatchesQuery = z.infer<typeof listBatchesQuerySchema>;
export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export type UpdateBatchInput = z.infer<typeof updateBatchSchema>;
