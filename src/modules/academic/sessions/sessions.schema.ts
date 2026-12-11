import { z } from 'zod';
import { isValidIsoCalendarDate } from '../academic.helper.js';

const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, 'Date must be a valid YYYY-MM-DD calendar date');

const queryBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

export const sessionInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const sessionParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  sessionId: z.uuid('Invalid session ID'),
});

export const listSessionsQuerySchema = z
  .object({
    search: z
      .string()
      .trim()
      .max(120)
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
    status: z.enum(['upcoming', 'active', 'completed', 'archived']).optional(),
    include_archived: queryBooleanSchema.transform((v) => v ?? false),
    start_date_from: isoDateSchema.optional(),
    start_date_to: isoDateSchema.optional(),
    end_date_from: isoDateSchema.optional(),
    end_date_to: isoDateSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .refine(
    (q) => !q.start_date_from || !q.start_date_to || q.start_date_to >= q.start_date_from,
    {
      message: 'start_date_to cannot precede start_date_from',
      path: ['start_date_to'],
    },
  )
  .refine(
    (q) => !q.end_date_from || !q.end_date_to || q.end_date_to >= q.end_date_from,
    {
      message: 'end_date_to cannot precede end_date_from',
      path: ['end_date_to'],
    },
  );

export const createSessionSchema = z
  .object({
    name: z.string().trim().min(1, 'Session name is required').max(160),
    start_date: isoDateSchema,
    end_date: isoDateSchema,
  })
  .strict()
  .refine((data) => data.end_date >= data.start_date, {
    message: 'end_date cannot precede start_date',
    path: ['end_date'],
  });

export const updateSessionSchema = z
  .object({
    name: z.string().trim().min(1, 'Session name cannot be empty').max(160).optional(),
    start_date: isoDateSchema.optional(),
    end_date: isoDateSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one session field must be provided for update',
  })
  .refine(
    (data) => !data.start_date || !data.end_date || data.end_date >= data.start_date,
    {
      message: 'end_date cannot precede start_date',
      path: ['end_date'],
    },
  );

export type ListSessionsQuery = z.infer<typeof listSessionsQuerySchema>;
export type CreateSessionInput = z.infer<typeof createSessionSchema>;
export type UpdateSessionInput = z.infer<typeof updateSessionSchema>;
