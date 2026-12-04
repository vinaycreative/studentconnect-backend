import { z } from 'zod';
import { isValidIsoCalendarDate } from '../academic.helper.js';

const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, 'Date must be a valid YYYY-MM-DD calendar date');

export const professorAssignmentsInstituteParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const professorExpertiseParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  professorId: z.uuid('Invalid professor ID'),
});

export const professorExpertiseSubjectParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  professorId: z.uuid('Invalid professor ID'),
  subjectId: z.uuid('Invalid subject ID'),
});

export const professorAssignmentParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  assignmentId: z.uuid('Invalid assignment ID'),
});

export const batchProfessorsParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
  batchId: z.uuid('Invalid batch ID'),
});

export const listProfessorSubjectsQuerySchema = z.object({
  professor_id: z.uuid('Invalid professor ID').optional(),
  subject_id: z.uuid('Invalid subject ID').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const assignProfessorSubjectSchema = z
  .object({
    subject_id: z.uuid('Invalid subject ID'),
  })
  .strict();

export const listProfessorAssignmentsQuerySchema = z.object({
  professor_id: z.uuid('Invalid professor ID').optional(),
  batch_id: z.uuid('Invalid batch ID').optional(),
  branch_id: z.uuid('Invalid branch ID').optional(),
  course_id: z.uuid('Invalid course ID').optional(),
  subject_id: z.uuid('Invalid subject ID').optional(),
  status: z.enum(['active', 'inactive', 'completed', 'cancelled']).optional(),
  effective_on: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createProfessorBatchAssignmentSchema = z
  .object({
    professor_id: z.uuid('Invalid professor ID'),
    batch_id: z.uuid('Invalid batch ID'),
    subject_id: z.uuid('Invalid subject ID').nullable().optional(),
    start_date: isoDateSchema,
    end_date: isoDateSchema.nullable().optional(),
    status: z.enum(['active', 'inactive']).default('active'),
  })
  .strict()
  .refine((data) => !data.end_date || data.end_date >= data.start_date, {
    message: 'end_date cannot precede start_date',
    path: ['end_date'],
  });

export const updateProfessorBatchAssignmentSchema = z
  .object({
    subject_id: z.uuid('Invalid subject ID').nullable().optional(),
    start_date: isoDateSchema.optional(),
    end_date: isoDateSchema.nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one assignment field must be provided for update',
  })
  .refine((data) => !data.start_date || !data.end_date || data.end_date >= data.start_date, {
    message: 'end_date cannot precede start_date',
    path: ['end_date'],
  });

export const completeProfessorBatchAssignmentSchema = z
  .object({
    end_date: isoDateSchema.nullable().optional(),
  })
  .strict();

export type ListProfessorSubjectsQuery = z.infer<typeof listProfessorSubjectsQuerySchema>;
export type AssignProfessorSubjectInput = z.infer<typeof assignProfessorSubjectSchema>;
export type ListProfessorAssignmentsQuery = z.infer<typeof listProfessorAssignmentsQuerySchema>;
export type CreateProfessorBatchAssignmentInput = z.infer<typeof createProfessorBatchAssignmentSchema>;
export type UpdateProfessorBatchAssignmentInput = z.infer<typeof updateProfessorBatchAssignmentSchema>;
export type CompleteProfessorBatchAssignmentInput = z.infer<
  typeof completeProfessorBatchAssignmentSchema
>;
