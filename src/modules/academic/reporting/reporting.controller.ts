import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  batchReportParamsSchema,
  batchReportQuerySchema,
  courseReportParamsSchema,
  courseReportQuerySchema,
  overviewReportQuerySchema,
  studentReportParamsSchema,
  studentReportQuerySchema,
  subjectReportParamsSchema,
  subjectReportQuerySchema,
} from './reporting.schema.js';
import { academicReportingService, type AcademicReportingService } from './reporting.service.js';

const auth = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createAcademicReportingController = (
  service: AcademicReportingService = academicReportingService,
) => ({
  overview: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const filters = overviewReportQuerySchema.parse(req.query);
    res.status(200).json({ data: await service.overview(token, context, filters) });
  },
  student: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { studentId } = studentReportParamsSchema.parse(req.params);
    const filters = studentReportQuerySchema.parse(req.query);
    res.status(200).json({ data: await service.student(token, context, studentId, filters) });
  },
  batch: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { batchId } = batchReportParamsSchema.parse(req.params);
    const filters = batchReportQuerySchema.parse(req.query);
    const result = await service.batch(token, context, batchId, filters);
    const pagination = result.pagination as { total: number; limit: number; offset: number } | undefined;
    const { pagination: _omit, ...rest } = result;
    void _omit;
    res.status(200).json({
      data: rest,
      pagination: pagination ?? { total: 0, limit: filters.limit, offset: filters.offset },
    });
  },
  course: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { courseId } = courseReportParamsSchema.parse(req.params);
    const filters = courseReportQuerySchema.parse(req.query);
    res.status(200).json({ data: await service.course(token, context, courseId, filters) });
  },
  subject: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { subjectId } = subjectReportParamsSchema.parse(req.params);
    const filters = subjectReportQuerySchema.parse(req.query);
    res.status(200).json({ data: await service.subject(token, context, subjectId, filters) });
  },
});
