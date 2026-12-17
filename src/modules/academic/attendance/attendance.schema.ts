import { z } from 'zod';
import { isValidIsoCalendarDate } from '../academic.helper.js';

const isoDate = z.string().trim().refine(isValidIsoCalendarDate, 'Expected YYYY-MM-DD');
const reason = z.string().trim().min(1).max(1000);

export const instituteAttendanceParamsSchema = z.object({ instituteId: z.uuid() });
export const lectureAttendanceParamsSchema = instituteAttendanceParamsSchema.extend({ lectureId: z.uuid() });
export const dailyBatchAttendanceParamsSchema = instituteAttendanceParamsSchema.extend({ batchId: z.uuid() });
export const sessionAttendanceParamsSchema = instituteAttendanceParamsSchema.extend({ sessionId: z.uuid() });
export const recordAttendanceParamsSchema = sessionAttendanceParamsSchema.extend({ batchAssignmentId: z.uuid() });
export const studentAttendanceParamsSchema = instituteAttendanceParamsSchema.extend({ studentId: z.uuid() });
export const batchAttendanceParamsSchema = instituteAttendanceParamsSchema.extend({ batchId: z.uuid() });
export const subjectAttendanceParamsSchema = instituteAttendanceParamsSchema.extend({ subjectId: z.uuid() });
export const createDailyAttendanceSessionSchema = z.object({ attendance_date: isoDate }).strict();

const markFields = {
  batch_assignment_id: z.uuid(),
  status: z.enum(['present', 'absent', 'late', 'excused']),
  remarks: z.string().trim().max(1000).nullable().optional(),
};
export const markAttendanceSchema = z.object(markFields).strict();
export const markAttendanceStatusSchema = z.object({
  status: markFields.status,
  remarks: markFields.remarks,
}).strict();
export const bulkMarkAttendanceSchema = z.object({
  records: z.array(z.object(markFields).strict()).min(1).max(500),
}).strict().refine((value) => new Set(value.records.map((row) => row.batch_assignment_id)).size === value.records.length, {
  message: 'A student can appear only once in a bulk attendance request',
  path: ['records'],
});
export const correctAttendanceSchema = z.object({
  record_id: z.uuid(),
  status: z.enum(['present', 'absent', 'late', 'excused']),
  remarks: z.string().trim().max(1000).nullable().optional(),
  reason,
}).strict();
export const reopenAttendanceSchema = z.object({ reason }).strict();

export const listAttendanceSessionsSchema = z.object({
  attendance_type: z.enum(['daily', 'lecture']).default('lecture'),
  batch_id: z.uuid().optional(),
  subject_id: z.uuid().optional(),
  from_date: isoDate.optional(),
  to_date: isoDate.optional(),
  status: z.enum(['draft', 'finalized', 'cancelled']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict().refine((value) => !value.from_date || !value.to_date || value.from_date <= value.to_date, {
  message: 'from_date must not follow to_date', path: ['to_date'],
}).refine((value) => value.attendance_type !== 'daily' || !value.subject_id, {
  message: 'subject_id applies only to lecture attendance', path: ['subject_id'],
});
export const attendanceHistoryQuerySchema = z.object({
  attendance_type: z.enum(['daily', 'lecture']).default('lecture'),
  from_date: isoDate.optional(),
  to_date: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict().refine((value) => !value.from_date || !value.to_date || value.from_date <= value.to_date, {
  message: 'from_date must not follow to_date', path: ['to_date'],
});
export const attendanceSummaryQuerySchema = z.object({
  attendance_type: z.enum(['daily', 'lecture']).default('lecture'),
  from_date: isoDate.optional(),
  to_date: isoDate.optional(),
}).strict().refine((value) => !value.from_date || !value.to_date || value.from_date <= value.to_date, {
  message: 'from_date must not follow to_date', path: ['to_date'],
});

export type MarkAttendanceInput = z.infer<typeof markAttendanceSchema>;
export type BulkMarkAttendanceInput = z.infer<typeof bulkMarkAttendanceSchema>;
export type CorrectAttendanceInput = z.infer<typeof correctAttendanceSchema>;
export type ReopenAttendanceInput = z.infer<typeof reopenAttendanceSchema>;
export type ListAttendanceSessionsQuery = z.infer<typeof listAttendanceSessionsSchema>;
export type CreateDailyAttendanceSessionInput = z.infer<typeof createDailyAttendanceSessionSchema>;
export type AttendanceHistoryQuery = z.infer<typeof attendanceHistoryQuerySchema>;
export type AttendanceSummaryQuery = z.infer<typeof attendanceSummaryQuerySchema>;
