import { z } from 'zod';
import { createMemberSchema } from '../members/members.schema.js';
import { isValidIsoCalendarDate } from '../staff-member.helper.js';

const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, 'Date must be a valid YYYY-MM-DD calendar date');

const queryBooleanSchema = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')])
  .optional();

export const employeeInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const employeeParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  employeeId: z.uuid('Invalid employee ID'),
});

export const listEmployeesQuerySchema = z
  .object({
    search: z
      .string()
      .trim()
      .max(120)
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
    status: z.enum(['active', 'inactive', 'terminated', 'archived']).optional(),
    include_archived: queryBooleanSchema.transform((v) => v ?? false),
    employment_type: z.enum(['full_time', 'part_time', 'contract', 'temporary']).optional(),
    member_id: z.uuid('Invalid member ID').optional(),
    branch_id: z.uuid('Invalid branch ID').optional(),
    is_professor: queryBooleanSchema,
    joining_date_from: isoDateSchema.optional(),
    joining_date_to: isoDateSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .refine(
    (q) =>
      !q.joining_date_from || !q.joining_date_to || q.joining_date_to >= q.joining_date_from,
    {
      message: 'joining_date_to cannot precede joining_date_from',
      path: ['joining_date_to'],
    },
  );

export const createEmployeeSchema = z
  .object({
    member_id: z.uuid('Invalid member ID').optional(),
    member: createMemberSchema.optional(),
    designation: z.string().trim().min(1, 'designation is required').max(120),
    employment_type: z.enum(['full_time', 'part_time', 'contract', 'temporary']),
    joining_date: isoDateSchema.nullable().optional(),
    leaving_date: isoDateSchema.nullable().optional(),
  })
  .strict()
  .refine((data) => Boolean(data.member_id) !== Boolean(data.member), {
    message: 'Provide either member_id or member, not both',
    path: ['member_id'],
  })
  .refine(
    (data) => !data.joining_date || !data.leaving_date || data.leaving_date >= data.joining_date,
    {
      message: 'leaving_date cannot precede joining_date',
      path: ['leaving_date'],
    },
  );

export const updateEmployeeSchema = z
  .object({
    designation: z.string().trim().min(1, 'designation cannot be empty').max(120).optional(),
    employment_type: z.enum(['full_time', 'part_time', 'contract', 'temporary']).optional(),
    joining_date: isoDateSchema.nullable().optional(),
    leaving_date: isoDateSchema.nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one employee field must be provided for update',
  })
  .refine(
    (data) => !data.joining_date || !data.leaving_date || data.leaving_date >= data.joining_date,
    {
      message: 'leaving_date cannot precede joining_date',
      path: ['leaving_date'],
    },
  );

export const terminateEmployeeSchema = z
  .object({
    leaving_date: isoDateSchema.optional(),
  })
  .strict();

export type ListEmployeesQuery = z.infer<typeof listEmployeesQuerySchema>;
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;
export type TerminateEmployeeInput = z.infer<typeof terminateEmployeeSchema>;

