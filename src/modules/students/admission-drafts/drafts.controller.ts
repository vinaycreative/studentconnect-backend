import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  completeDraftSchema,
  createDraftSchema,
  discardDraftSchema,
  draftInstituteParamsSchema,
  draftParamsSchema,
  listDraftsQuerySchema,
  updateDraftSchema,
} from './drafts.schema.js';
import type { AdmissionDraftsService } from './drafts.service.js';

const auth = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createAdmissionDraftsController = (service: AdmissionDraftsService) => ({
  create: async (req: Request, res: Response) => {
    const a = auth(req);
    draftInstituteParamsSchema.parse(req.params);
    const input = createDraftSchema.parse(req.body ?? {});
    const data = await service.create(a.token, a.context, input);
    res.status(201).json({ data });
  },

  list: async (req: Request, res: Response) => {
    const a = auth(req);
    draftInstituteParamsSchema.parse(req.params);
    const query = listDraftsQuerySchema.parse(req.query);
    const result = await service.list(a.token, a.context, query);
    res.json({
      data: { drafts: result.drafts },
      pagination: { total: result.total, limit: query.limit, offset: query.offset },
    });
  },

  get: async (req: Request, res: Response) => {
    const a = auth(req);
    const params = draftParamsSchema.parse(req.params);
    const draft = await service.get(a.token, a.context, params.draftId);
    res.json({ data: { draft } });
  },

  update: async (req: Request, res: Response) => {
    const a = auth(req);
    const params = draftParamsSchema.parse(req.params);
    const input = updateDraftSchema.parse(req.body ?? {});
    const draft = await service.update(a.token, a.context, params.draftId, input);
    res.json({ data: { draft } });
  },

  discard: async (req: Request, res: Response) => {
    const a = auth(req);
    const params = draftParamsSchema.parse(req.params);
    const input = discardDraftSchema.parse(req.body ?? {});
    const draft = await service.discard(a.token, a.context, params.draftId, input);
    res.json({ data: { draft } });
  },

  complete: async (req: Request, res: Response) => {
    const a = auth(req);
    const params = draftParamsSchema.parse(req.params);
    const input = completeDraftSchema.parse(req.body ?? {});
    const data = await service.complete(a.token, a.context, params.draftId, input);
    res.status(201).json({ data });
  },
});
