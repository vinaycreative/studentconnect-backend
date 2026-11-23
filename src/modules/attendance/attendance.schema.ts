import { z } from 'zod';

export const createAttendanceSessionSchema = z.object({
  batchId: z.string().uuid('Invalid batch ID'),
  title: z.string().trim().min(2, 'Title must be at least 2 characters').max(100).default('Regular Session'),
  sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD').optional(),
  branchId: z.string().uuid().optional(),
  qrExpiryMinutes: z.coerce.number().int().min(1).max(1440).default(30),
});

export const rotateQrSchema = z.object({
  expiryMinutes: z.coerce.number().int().min(1).max(1440).default(15),
});

export const qrCheckInSchema = z.object({
  qrToken: z.string().trim().min(10, 'Invalid QR token').max(100),
  studentId: z.string().uuid().optional(),
});

export const markBatchRecordItemSchema = z.object({
  studentId: z.string().uuid('Invalid student ID'),
  status: z.enum(['present', 'absent', 'late', 'excused']),
  remarks: z.string().trim().max(200).optional(),
});

export const markBatchAttendanceSchema = z.object({
  records: z.array(markBatchRecordItemSchema).min(1, 'At least one record is required'),
});

export const listSessionsQuerySchema = z.object({
  batchId: z.string().uuid().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const studentAttendanceQuerySchema = z.object({
  batchId: z.string().uuid().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const batchReportQuerySchema = z.object({
  batchId: z.string().uuid('Batch ID is required'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export type CreateAttendanceSessionInput = z.infer<typeof createAttendanceSessionSchema>;
export type RotateQrInput = z.infer<typeof rotateQrSchema>;
export type QrCheckInInput = z.infer<typeof qrCheckInSchema>;
export type MarkBatchAttendanceInput = z.infer<typeof markBatchAttendanceSchema>;
export type ListSessionsQuery = z.infer<typeof listSessionsQuerySchema>;
export type StudentAttendanceQuery = z.infer<typeof studentAttendanceQuerySchema>;
export type BatchReportQuery = z.infer<typeof batchReportQuerySchema>;
