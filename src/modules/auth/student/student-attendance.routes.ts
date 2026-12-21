import { Router } from 'express';
import { z } from 'zod';
import { studentAttendanceHistory, studentAttendanceSummary } from '../../academic/attendance/attendance.repository.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';

const dateSchema = z.iso.date();
const baseFilters = {
  from_date: dateSchema.optional(),
  to_date: dateSchema.optional(),
};
const dateRange = (value: { from_date?: string; to_date?: string }) => !value.from_date || !value.to_date || value.from_date <= value.to_date;
const rangeMessage = { message: 'from_date must be on or before to_date', path: ['to_date'] };
const summaryQuerySchema = z.object({ ...baseFilters, course_id: z.uuid().optional() }).strict().refine(dateRange, rangeMessage);
const dailyQuerySchema = z.object({
  ...baseFilters,
  course_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict().refine(dateRange, rangeMessage);
const lectureQuerySchema = z.object({
  ...baseFilters,
  course_id: z.uuid().optional(),
  batch_id: z.uuid().optional(),
  subject_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict().refine(dateRange, rangeMessage);

export const createStudentAttendanceRouter = (): Router => {
  const router = Router({ mergeParams: true });

  router.get('/institutes/:instituteId/attendance-summary', requireStudentAcademicContext, async (req, res) => {
    const query = summaryQuerySchema.parse(req.query);
    const result = await studentAttendanceSummary(String(req.params.instituteId), req.studentInstituteContext!.studentId, query);
    res.status(200).json({ data: result });
  });

  router.get('/institutes/:instituteId/daily-attendance', requireStudentAcademicContext, async (req, res) => {
    const query = dailyQuerySchema.parse(req.query);
    const result = await studentAttendanceHistory(String(req.params.instituteId), req.studentInstituteContext!.studentId, 'daily', query);
    res.status(200).json({ data: { attendance: result.records, timezone: result.timezone }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  });

  router.get('/institutes/:instituteId/lecture-attendance', requireStudentAcademicContext, async (req, res) => {
    const query = lectureQuerySchema.parse(req.query);
    const result = await studentAttendanceHistory(String(req.params.instituteId), req.studentInstituteContext!.studentId, 'lecture', query);
    res.status(200).json({ data: { attendance: result.records, timezone: result.timezone }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  });

  return router;
};

export const studentAttendanceRouter = createStudentAttendanceRouter();
