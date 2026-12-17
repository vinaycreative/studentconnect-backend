import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  attendanceHistoryQuerySchema, attendanceSummaryQuerySchema, bulkMarkAttendanceSchema,
  correctAttendanceSchema, createDailyAttendanceSessionSchema, dailyBatchAttendanceParamsSchema, instituteAttendanceParamsSchema, lectureAttendanceParamsSchema,
  listAttendanceSessionsSchema, markAttendanceStatusSchema, recordAttendanceParamsSchema,
  reopenAttendanceSchema, sessionAttendanceParamsSchema, studentAttendanceParamsSchema,
  batchAttendanceParamsSchema, subjectAttendanceParamsSchema,
} from './attendance.schema.js';
import { academicAttendanceService, type AcademicAttendanceService } from './attendance.service.js';

const authAndContext = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createAcademicAttendanceController = (service: AcademicAttendanceService = academicAttendanceService) => ({
  createSession: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { lectureId } = lectureAttendanceParamsSchema.parse(req.params);
    const result = await service.createSession(token, context, lectureId);
    res.status(201).json({ data: result });
  },
  createDailySession: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req);
    const { batchId } = dailyBatchAttendanceParamsSchema.parse(req.params);
    const result = await service.createDailySession(token, context, batchId, createDailyAttendanceSessionSchema.parse(req.body ?? {}));
    res.status(result.created ? 201 : 200).json({ data: { session: result.session } });
  },
  listSessions: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); instituteAttendanceParamsSchema.parse(req.params);
    const query = listAttendanceSessionsSchema.parse(req.query);
    const result = await service.listSessions(token, context, query);
    res.status(200).json({ data: { sessions: result.sessions }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  },
  getSession: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { sessionId } = sessionAttendanceParamsSchema.parse(req.params);
    res.status(200).json({ data: { session: await service.getSession(token, context, sessionId) } });
  },
  getRoster: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { sessionId } = sessionAttendanceParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.getRoster(token, context, sessionId) });
  },
  markOne: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req);
    const { sessionId, batchAssignmentId } = recordAttendanceParamsSchema.parse(req.params);
    const body = markAttendanceStatusSchema.parse(req.body ?? {});
    const result = await service.markOne(token, context, sessionId, { ...body, batch_assignment_id: batchAssignmentId });
    res.status(200).json({ data: result });
  },
  markBulk: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { sessionId } = sessionAttendanceParamsSchema.parse(req.params);
    const result = await service.markBulk(token, context, sessionId, bulkMarkAttendanceSchema.parse(req.body ?? {}));
    res.status(200).json({ data: result });
  },
  finalize: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { sessionId } = sessionAttendanceParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.finalize(token, context, sessionId) });
  },
  reopen: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { sessionId } = sessionAttendanceParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.reopen(token, context, sessionId, reopenAttendanceSchema.parse(req.body ?? {})) });
  },
  correct: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { sessionId } = sessionAttendanceParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.correct(token, context, sessionId, correctAttendanceSchema.parse(req.body ?? {})) });
  },
  listEvents: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { sessionId } = sessionAttendanceParamsSchema.parse(req.params);
    const result = await service.listEvents(token, context, sessionId);
    res.status(200).json({ data: { events: result.events }, pagination: { total: result.total } });
  },
  studentHistory: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { studentId } = studentAttendanceParamsSchema.parse(req.params);
    const query = attendanceHistoryQuerySchema.parse(req.query);
    const result = await service.studentHistory(token, context, studentId, query);
    res.status(200).json({ data: result, pagination: { limit: query.limit, offset: query.offset } });
  },
  batchSummary: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { batchId } = batchAttendanceParamsSchema.parse(req.params);
    const query = attendanceSummaryQuerySchema.parse(req.query);
    res.status(200).json({ data: await service.summary(token, context, { ...query, batch_id: batchId }) });
  },
  subjectSummary: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { subjectId } = subjectAttendanceParamsSchema.parse(req.params);
    const query = attendanceSummaryQuerySchema.parse(req.query);
    if (query.attendance_type === 'daily') throw new AppError(400, 'INVALID_ATTENDANCE_TYPE', 'Daily attendance summaries are batch-scoped');
    res.status(200).json({ data: await service.summary(token, context, { ...query, subject_id: subjectId }) });
  },
});
