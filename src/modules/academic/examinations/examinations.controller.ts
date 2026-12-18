import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { cancelExamSchema, createExamSchema, eligibilityQuerySchema, examParamsSchema, examBatchesSchema, examPapersSchema, listExamsSchema, updateExamSchema } from './examinations.schema.js';
import { examinationsService, type ExaminationsService } from './examinations.service.js';

const auth = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createExaminationsController = (service: ExaminationsService = examinationsService) => ({
  list: async (req: Request, res: Response) => {
    const { token, context } = auth(req); const filters = listExamsSchema.parse(req.query);
    const result = await service.list(token, context, filters);
    res.status(200).json({ data: { exams: result.exams }, pagination: { total: result.total, limit: filters.limit, offset: filters.offset } });
  },
  get: async (req: Request, res: Response) => {
    const { token, context } = auth(req); const { examId } = examParamsSchema.parse(req.params);
    res.status(200).json({ data: { exam: await service.get(token, context, examId) } });
  },
  create: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    res.status(201).json({ data: await service.create(token, context, createExamSchema.parse(req.body ?? {})) });
  },
  update: async (req: Request, res: Response) => {
    const { token, context } = auth(req); const { examId } = examParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.update(token, context, examId, updateExamSchema.parse(req.body ?? {})) });
  },
  batches: async (req: Request, res: Response) => {
    const { token, context } = auth(req); const { examId } = examParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.batches(token, context, examId, examBatchesSchema.parse(req.body ?? {}).batches) });
  },
  papers: async (req: Request, res: Response) => {
    const { token, context } = auth(req); const { examId } = examParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.papers(token, context, examId, examPapersSchema.parse(req.body ?? {}).papers) });
  },
  schedule: (req: Request, res: Response) => lifecycle(req, res, service, 'schedule'),
  start: (req: Request, res: Response) => lifecycle(req, res, service, 'start'),
  complete: (req: Request, res: Response) => lifecycle(req, res, service, 'complete'),
  cancel: (req: Request, res: Response) => lifecycle(req, res, service, 'cancel'),
  eligibility: async (req: Request, res: Response) => {
    const { token, context } = auth(req); const { examId } = examParamsSchema.parse(req.params);
    const query = eligibilityQuerySchema.parse(req.query);
    const result = await service.eligibility(token, context, examId, query.limit, query.offset);
    res.status(200).json({ data: { students: result.students, snapshot: result.snapshot }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  },
});

async function lifecycle(req: Request, res: Response, service: ExaminationsService, action: 'schedule' | 'start' | 'complete' | 'cancel') {
  const { token, context } = auth(req); const { examId } = examParamsSchema.parse(req.params);
  const payload = action === 'cancel' ? cancelExamSchema.parse(req.body ?? {}) : {};
  res.status(200).json({ data: await service.transition(token, context, examId, action, payload) });
}
