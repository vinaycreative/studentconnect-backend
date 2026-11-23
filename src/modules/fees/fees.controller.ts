import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors.js';
import { createFeesRepository } from './fees.repository.js';
import { createFeesService, type FeesService } from './fees.service.js';
import {
  allocateFeeSchema,
  createFeeStructureSchema,
  listPaymentsQuerySchema,
  listPendingFeesQuerySchema,
  recordPaymentSchema,
  summaryReportQuerySchema,
} from './fees.schema.js';

export function createFeesController(serviceFactory?: (req: Request) => FeesService) {
  const getService = (req: Request): FeesService => {
    if (serviceFactory) return serviceFactory(req);
    if (!req.auth?.db) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Database client unavailable');
    }
    const repo = createFeesRepository(req.auth.db);
    return createFeesService(repo);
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
    async listFeeStructures(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : undefined;
      const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;
      const service = getService(req);
      const data = await service.listFeeStructures(instituteId, { courseId, academicYearId });
      res.status(200).json({ data });
    },

    async createFeeStructure(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = createFeeStructureSchema.parse(req.body);
      const service = getService(req);
      const data = await service.createFeeStructure(instituteId, parsed);
      res.status(201).json({ data });
    },

    async getFeeStructure(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getFeeStructure(instituteId, id);
      res.status(200).json({ data });
    },

    async allocateFee(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = allocateFeeSchema.parse(req.body);
      const service = getService(req);
      const data = await service.allocateFee(instituteId, parsed);
      res.status(201).json({ data });
    },

    async getStudentFees(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const studentId = getParam(req, 'studentId');
      const service = getService(req);
      const data = await service.getStudentFees(instituteId, studentId);
      res.status(200).json({ data });
    },

    async recordPayment(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = recordPaymentSchema.parse(req.body);
      const service = getService(req);
      const data = await service.recordPayment(instituteId, parsed, req.auth?.userId);
      res.status(201).json({ data });
    },

    async listPayments(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = listPaymentsQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.listPayments(instituteId, parsed);
      res.status(200).json({ data: data.payments, pagination: data.pagination });
    },

    async getPaymentReceipt(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getPaymentReceipt(instituteId, id);
      res.status(200).json({ data });
    },

    async listPendingFees(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = listPendingFeesQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.listPendingFees(instituteId, parsed);
      res.status(200).json({ data: data.allocations, pagination: data.pagination });
    },

    async getSummaryReport(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = summaryReportQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.getSummaryReport(instituteId, parsed.academicYearId);
      res.status(200).json({ data });
    },
  };
}
