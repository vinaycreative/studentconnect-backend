import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { batchStudentsParamsSchema, batchStudentsQuerySchema } from './batch-allocations.schema.js';
import type { batchAllocationsService } from './batch-allocations.service.js';
const auth = (req: Request) => { if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required'); return { token: req.instituteAuth.accessToken, context: req.instituteContext }; };
export const createBatchAllocationsController = (service: typeof batchAllocationsService) => ({ list: async (req: Request, res: Response) => { const a = auth(req); const p = batchStudentsParamsSchema.parse(req.params); const q = batchStudentsQuerySchema.parse(req.query); const r = await service.list(a.token, a.context, p.batchId, q); res.json({ data: { students: r.students }, pagination: { total: r.total, limit: q.limit, offset: q.offset } }); } });
