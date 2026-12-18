import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  attendanceInstituteParamsSchema,
  attendanceStudentParamsSchema,
  attendanceVisitParamsSchema,
  checkInSchema,
  checkOutSchema,
  correctVisitSchema,
  feeDecisionSchema,
  listOnPremisesSchema,
  listVisitsSchema,
  manualVisitSchema,
  studentVisitsQuerySchema,
} from './attendance.schema.js';
import { instituteAttendanceService, type InstituteAttendanceService } from './attendance.service.js';

const authAndContext = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createInstituteAttendanceController = (service: InstituteAttendanceService = instituteAttendanceService) => ({
  checkIn: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); attendanceInstituteParamsSchema.parse(req.params);
    const result = await service.checkIn(token, context, checkInSchema.parse(req.body ?? {}));
    res.status(result.reception?.visit_created || result.outcome === 'recorded' ? 201 : 200).json({ data: result });
  },
  checkOut: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); attendanceInstituteParamsSchema.parse(req.params);
    res.status(200).json({ data: { visit: await service.checkOut(token, context, checkOutSchema.parse(req.body ?? {})) } });
  },
  manual: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); attendanceInstituteParamsSchema.parse(req.params);
    const result = await service.manual(token, context, manualVisitSchema.parse(req.body ?? {}));
    res.status(result.reception?.visit_created || result.outcome === 'recorded' ? 201 : 200).json({ data: result });
  },
  feeDecision: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); attendanceInstituteParamsSchema.parse(req.params);
    const result = await service.feeDecision(token, context, feeDecisionSchema.parse(req.body ?? {}));
    res.status(result.attendance?.recorded ? 201 : 200).json({ data: result });
  },
  correct: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { visitId } = attendanceVisitParamsSchema.parse(req.params);
    res.status(200).json({ data: { visit: await service.correct(token, context, visitId, correctVisitSchema.parse(req.body ?? {})) } });
  },
  listDaily: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); attendanceInstituteParamsSchema.parse(req.params);
    const filters = listVisitsSchema.parse(req.query);
    const result = await service.listDaily(token, context, filters);
    res.status(200).json({ data: { visits: result.visits }, pagination: { total: result.total, limit: filters.limit, offset: filters.offset } });
  },
  listOnPremises: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); attendanceInstituteParamsSchema.parse(req.params);
    const filters = listOnPremisesSchema.parse(req.query);
    const result = await service.listOnPremises(token, context, filters);
    res.status(200).json({ data: { visits: result.visits }, pagination: { total: result.total, limit: filters.limit, offset: filters.offset } });
  },
  listStudent: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { studentId } = attendanceStudentParamsSchema.parse(req.params);
    const filters = studentVisitsQuerySchema.parse(req.query);
    const result = await service.listStudent(token, context, studentId, filters);
    res.status(200).json({ data: { visits: result.visits }, pagination: { total: result.total, limit: filters.limit, offset: filters.offset } });
  },
  listEvents: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { visitId } = attendanceVisitParamsSchema.parse(req.params);
    res.status(200).json({ data: { events: await service.listEvents(token, context, visitId) } });
  },
});
