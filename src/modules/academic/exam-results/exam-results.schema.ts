import { z } from 'zod';
import { examTypes } from '../examinations/examinations.schema.js';

const uuid = z.uuid();

export const resultAttendanceStatuses = ['pending', 'present', 'absent', 'excused'] as const;
export const correctionAttendanceStatuses = ['present', 'absent', 'excused'] as const;
export const overallResultStatuses = ['incomplete', 'passed', 'failed', 'excused'] as const;
export const resultEventTypes = ['marks_entered', 'reviewed', 'corrected', 'published'] as const;

const marksValue = z
  .number()
  .finite()
  .min(0)
  .max(999999.99)
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), {
    message: 'marks_obtained must have at most 2 decimal places',
  });

export const examResultExamParamsSchema = z.object({ instituteId: uuid, examId: uuid });
export const examResultPaperParamsSchema = z.object({ instituteId: uuid, examId: uuid, paperId: uuid });
export const examResultIndividualParamsSchema = z.object({
  instituteId: uuid,
  examId: uuid,
  paperId: uuid,
  enrollmentId: uuid,
});
export const examResultIdParamsSchema = z.object({ instituteId: uuid, examId: uuid, resultId: uuid });
export const studentExamResultsParamsSchema = z.object({ instituteId: uuid, studentId: uuid });
export const studentExamResultDetailParamsSchema = z.object({
  instituteId: uuid,
  studentId: uuid,
  examId: uuid,
});

export const listExamResultsQuerySchema = z.object({
  branch_id: uuid.optional(),
  course_id: uuid.optional(),
  batch_id: uuid.optional(),
  subject_id: uuid.optional(),
  exam_subject_id: uuid.optional(),
  enrollment_id: uuid.optional(),
  student_id: uuid.optional(),
  attendance_status: z.enum(resultAttendanceStatuses).optional(),
  result_status: z.enum(overallResultStatuses).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export const listResultEventsQuerySchema = z.object({
  result_id: uuid.optional(),
  event_type: z.enum(resultEventTypes).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export const listStudentPublishedResultsQuerySchema = z.object({
  course_id: uuid.optional(),
  enrollment_id: uuid.optional(),
  exam_type: z.enum(examTypes).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

const baseMarkFields = {
  attendance_status: z.enum(resultAttendanceStatuses),
  marks_obtained: marksValue.nullable().optional(),
  remarks: z.string().trim().max(1000).nullable().optional(),
};

const validateMarkStatusPairing = (
  value: { attendance_status: string; marks_obtained?: number | null },
  ctx: z.RefinementCtx,
) => {
  if (value.attendance_status !== 'present' && value.marks_obtained !== undefined && value.marks_obtained !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['marks_obtained'],
      message: 'marks_obtained must be null unless attendance_status is present',
    });
  }
};

export const markEntrySchema = z
  .object({
    exam_subject_id: uuid,
    enrollment_id: uuid,
    ...baseMarkFields,
  })
  .strict()
  .superRefine(validateMarkStatusPairing);

export const bulkMarksEntrySchema = z
  .object({
    entries: z.array(markEntrySchema).min(1).max(200),
  })
  .strict()
  .refine(
    (v) => new Set(v.entries.map((e) => `${e.exam_subject_id}:${e.enrollment_id}`)).size === v.entries.length,
    { path: ['entries'], message: 'Duplicate (exam_subject_id, enrollment_id) entries are not allowed' },
  );

export const paperMarkEntrySchema = z
  .object({
    enrollment_id: uuid,
    ...baseMarkFields,
  })
  .strict()
  .superRefine(validateMarkStatusPairing);

export const paperBulkMarksSchema = z
  .object({
    entries: z.array(paperMarkEntrySchema).min(1).max(200),
  })
  .strict()
  .refine(
    (v) => new Set(v.entries.map((e) => e.enrollment_id)).size === v.entries.length,
    { path: ['entries'], message: 'Duplicate enrollment_id entries are not allowed' },
  );

export const individualMarkEntrySchema = z
  .object(baseMarkFields)
  .strict()
  .superRefine(validateMarkStatusPairing);

export const reviewResultsSchema = z
  .object({
    result_ids: z.array(uuid).min(1).max(200).optional(),
  })
  .strict()
  .refine((v) => !v.result_ids || new Set(v.result_ids).size === v.result_ids.length, {
    path: ['result_ids'],
    message: 'Duplicate result_ids are not allowed',
  });

export const publishResultsSchema = z
  .object({
    reason: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

export const correctResultSchema = z
  .object({
    attendance_status: z.enum(correctionAttendanceStatuses),
    marks_obtained: marksValue.nullable().optional(),
    remarks: z.string().trim().max(1000).nullable().optional(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.attendance_status === 'present' && (value.marks_obtained === undefined || value.marks_obtained === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['marks_obtained'],
        message: 'marks_obtained is required when attendance_status is present for a correction',
      });
    }
    if (value.attendance_status !== 'present' && value.marks_obtained !== undefined && value.marks_obtained !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['marks_obtained'],
        message: 'marks_obtained must be null unless attendance_status is present',
      });
    }
  });

export type ListExamResultsFilters = z.infer<typeof listExamResultsQuerySchema>;
export type ListResultEventsFilters = z.infer<typeof listResultEventsQuerySchema>;
export type ListStudentPublishedResultsFilters = z.infer<typeof listStudentPublishedResultsQuerySchema>;
export type MarkEntryInput = z.infer<typeof markEntrySchema>;
export type CorrectResultInput = z.infer<typeof correctResultSchema>;
