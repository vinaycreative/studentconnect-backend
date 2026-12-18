import { z } from 'zod';

const uuid = z.uuid();
const date = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });

export const examTypes = ['unit_test', 'monthly_test', 'mock_test', 'midterm', 'final', 'other'] as const;
export const examStatuses = ['draft', 'scheduled', 'in_progress', 'completed', 'cancelled'] as const;

export const examParamsSchema = z.object({ instituteId: uuid, examId: uuid });
export const listExamsSchema = z.object({
  status: z.enum(examStatuses).optional(),
  exam_type: z.enum(examTypes).optional(),
  batch_id: uuid.optional(),
  course_id: uuid.optional(),
  start_from: date.optional(),
  start_through: date.optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict().refine((v) => !v.start_from || !v.start_through || v.start_through >= v.start_from, {
  path: ['start_through'], message: 'start_through must be on or after start_from',
});
export const createExamSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  exam_type: z.enum(examTypes),
  start_date: date,
  end_date: date,
}).strict().refine((v) => v.end_date >= v.start_date, { path: ['end_date'], message: 'end_date must be on or after start_date' });
export const updateExamSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(4000).nullable().optional(),
  exam_type: z.enum(examTypes).optional(),
  start_date: date.optional(),
  end_date: date.optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'At least one field is required');
export const examBatchesSchema = z.object({ batches: z.array(uuid).max(100).refine((v) => new Set(v).size === v.length, 'Duplicate batch IDs are not allowed') }).strict();
export const examPaperSchema = z.object({
  subject_id: uuid.nullable().optional(),
  title: z.string().trim().min(1).max(200),
  max_marks: z.number().positive().max(999999.99),
  passing_marks: z.number().min(0).max(999999.99).nullable().optional(),
  starts_at: timestamp.nullable().optional(),
  ends_at: timestamp.nullable().optional(),
  instructions: z.string().trim().max(4000).nullable().optional(),
  sort_order: z.number().int().min(0).default(0),
}).strict().refine((v) => v.passing_marks == null || v.passing_marks <= v.max_marks, {
  path: ['passing_marks'], message: 'passing_marks cannot exceed max_marks',
}).refine((v) => (v.starts_at == null) === (v.ends_at == null), {
  path: ['ends_at'], message: 'starts_at and ends_at must be provided together',
}).refine((v) => !v.starts_at || !v.ends_at || new Date(v.ends_at) > new Date(v.starts_at), {
  path: ['ends_at'], message: 'ends_at must be after starts_at',
});
export const examPapersSchema = z.object({ papers: z.array(examPaperSchema).max(100) }).strict();
export const cancelExamSchema = z.object({ reason: z.string().trim().max(1000).nullable().optional() }).strict();
export const eligibilityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export type ExamType = typeof examTypes[number];
export type ExamStatus = typeof examStatuses[number];
export type ExamFilters = z.infer<typeof listExamsSchema>;
export type CreateExamInput = z.infer<typeof createExamSchema>;
export type UpdateExamInput = z.infer<typeof updateExamSchema>;
export type ExamPaperInput = z.infer<typeof examPaperSchema>;
