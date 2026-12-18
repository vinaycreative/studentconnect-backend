import { z } from 'zod';

const uuid = z.uuid();
const date = z.iso.date();

const dateRangeRefine = (v: { from_date?: string; to_date?: string }) =>
  !v.from_date || !v.to_date || v.to_date >= v.from_date;

export const studentReportParamsSchema = z.object({ instituteId: uuid, studentId: uuid });
export const batchReportParamsSchema = z.object({ instituteId: uuid, batchId: uuid });
export const courseReportParamsSchema = z.object({ instituteId: uuid, courseId: uuid });
export const subjectReportParamsSchema = z.object({ instituteId: uuid, subjectId: uuid });

export const overviewReportQuerySchema = z
  .object({
    branch_id: uuid.optional(),
    from_date: date.optional(),
    to_date: date.optional(),
  })
  .strict()
  .refine(dateRangeRefine, { path: ['to_date'], message: 'to_date must be on or after from_date' });

export const studentReportQuerySchema = z
  .object({
    course_id: uuid.optional(),
    batch_id: uuid.optional(),
    subject_id: uuid.optional(),
    from_date: date.optional(),
    to_date: date.optional(),
  })
  .strict()
  .refine(dateRangeRefine, { path: ['to_date'], message: 'to_date must be on or after from_date' });

export const batchReportQuerySchema = z
  .object({
    exam_id: uuid.optional(),
    subject_id: uuid.optional(),
    from_date: date.optional(),
    to_date: date.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()
  .refine(dateRangeRefine, { path: ['to_date'], message: 'to_date must be on or after from_date' });

export const courseReportQuerySchema = z
  .object({
    subject_id: uuid.optional(),
    from_date: date.optional(),
    to_date: date.optional(),
  })
  .strict()
  .refine(dateRangeRefine, { path: ['to_date'], message: 'to_date must be on or after from_date' });

export const subjectReportQuerySchema = z
  .object({
    course_id: uuid.optional(),
    batch_id: uuid.optional(),
    from_date: date.optional(),
    to_date: date.optional(),
  })
  .strict()
  .refine(dateRangeRefine, { path: ['to_date'], message: 'to_date must be on or after from_date' });

export type OverviewReportFilters = z.infer<typeof overviewReportQuerySchema>;
export type StudentReportFilters = z.infer<typeof studentReportQuerySchema>;
export type BatchReportFilters = z.infer<typeof batchReportQuerySchema>;
export type CourseReportFilters = z.infer<typeof courseReportQuerySchema>;
export type SubjectReportFilters = z.infer<typeof subjectReportQuerySchema>;
