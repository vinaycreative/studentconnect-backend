import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors.js';
import { createAttendanceRepository } from './attendance.repository.js';
import { createAttendanceService, type AttendanceService } from './attendance.service.js';
import {
  batchReportQuerySchema,
  createAttendanceSessionSchema,
  listSessionsQuerySchema,
  markBatchAttendanceSchema,
  qrCheckInSchema,
  rotateQrSchema,
  studentAttendanceQuerySchema,
} from './attendance.schema.js';

export function createAttendanceController(serviceFactory?: (req: Request) => AttendanceService) {
  const getService = (req: Request): AttendanceService => {
    if (serviceFactory) return serviceFactory(req);
    if (!req.auth?.db) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Database client unavailable');
    }
    const repo = createAttendanceRepository(req.auth.db);
    return createAttendanceService(repo);
  };

  const getInstituteId = (req: Request): string => {
    const id = req.auth?.instituteId;
    if (!id) throw new AppError(400, 'TENANT_REQUIRED', 'Institute ID required');
    return id;
  };

  const getParam = (req: Request, paramName: string): string => {
    const val = req.params[paramName];
    const str = Array.isArray(val) ? val[0] : val;
    if (!str) throw new AppError(400, 'PARAM_REQUIRED', `Parameter '${paramName}' is required`);
    return str;
  };

  return {
    async createSession(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = createAttendanceSessionSchema.parse(req.body);
      const service = getService(req);
      const data = await service.createSession(instituteId, parsed, req.auth?.userId);
      res.status(201).json({ data });
    },

    async listSessions(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = listSessionsQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.listSessions(instituteId, parsed);
      res.status(200).json({ data: data.sessions, pagination: data.pagination });
    },

    async getSession(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getSession(instituteId, id);
      res.status(200).json({ data });
    },

    async rotateQr(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const parsed = rotateQrSchema.parse(req.body ?? {});
      const service = getService(req);
      const data = await service.rotateQr(instituteId, id, parsed.expiryMinutes);
      res.status(200).json({ data });
    },

    async closeSession(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.closeSession(instituteId, id);
      res.status(200).json({ data });
    },

    async checkIn(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = qrCheckInSchema.parse(req.body);
      const service = getService(req);
      const data = await service.checkIn(instituteId, parsed, {
        userId: req.auth?.userId,
        role: req.auth?.role,
      });
      res.status(201).json({ data });
    },

    async markBatch(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const parsed = markBatchAttendanceSchema.parse(req.body);
      const service = getService(req);
      const data = await service.markBatch(instituteId, id, parsed, req.auth?.userId);
      res.status(200).json({ data });
    },

    async getStudentAttendance(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const studentId = getParam(req, 'studentId');
      const parsed = studentAttendanceQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.getStudentAttendance(instituteId, studentId, parsed);
      res.status(200).json({ data });
    },

    async getBatchReport(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = batchReportQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.getBatchReport(
        instituteId,
        parsed.batchId,
        parsed.startDate,
        parsed.endDate,
      );
      res.status(200).json({ data });
    },
  };
}
