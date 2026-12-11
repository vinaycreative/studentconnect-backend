import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { enrollmentFeeParamsSchema, feeAgreementParamsSchema, feeAgreementQuerySchema } from './fees.schema.js';
import type { FeesService } from './fees.service.js';

const auth = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createFeesController = (service: FeesService) => ({
  list: async (req: Request, res: Response) => {
    const a = auth(req); feeAgreementQuerySchema.parse(req.query);
    const query = feeAgreementQuerySchema.parse(req.query);
    const result = await service.list(a.token, a.context, query);
    res.json({ data: { agreements: result.agreements }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  },
  get: async (req: Request, res: Response) => {
    const a = auth(req); const p = feeAgreementParamsSchema.parse(req.params);
    res.json({ data: { agreement: await service.get(a.token, a.context, p.agreementId) } });
  },
  getByEnrollment: async (req: Request, res: Response) => {
    const a = auth(req); const p = enrollmentFeeParamsSchema.parse(req.params);
    res.json({ data: { agreement: await service.getByEnrollment(a.token, a.context, p.enrollmentId) } });
  },
});
