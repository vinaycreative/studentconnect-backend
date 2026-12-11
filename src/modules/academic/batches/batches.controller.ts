import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  batchInstituteParamsSchema,
  batchParamsSchema,
  createBatchSchema,
  listBatchesQuerySchema,
  updateBatchSchema,
} from './batches.schema.js';
import { type BatchesService, batchesService } from './batches.service.js';

const requireAuthAndContext = (req: Request) => {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  if (!req.instituteContext) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }
  return {
    auth: req.instituteAuth,
    context: req.instituteContext,
  };
};

export const createBatchesController = (service: BatchesService = batchesService) => ({
  list: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    batchInstituteParamsSchema.parse(req.params);
    const query = listBatchesQuerySchema.parse(req.query);
    const { batches, pagination } = await service.listBatches(auth.accessToken, context, query);
    res.status(200).json({ data: { batches }, pagination });
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { batchId } = batchParamsSchema.parse(req.params);
    const batch = await service.getBatch(auth.accessToken, context, batchId);
    res.status(200).json({ data: { batch } });
  },

  create: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    batchInstituteParamsSchema.parse(req.params);
    const input = createBatchSchema.parse(req.body ?? {});
    const batch = await service.createBatch(auth.accessToken, context, input);
    res.status(201).json({ data: { batch } });
  },

  update: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { batchId } = batchParamsSchema.parse(req.params);
    const input = updateBatchSchema.parse(req.body ?? {});
    const batch = await service.updateBatch(auth.accessToken, context, batchId, input);
    res.status(200).json({ data: { batch } });
  },

  activate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { batchId } = batchParamsSchema.parse(req.params);
    const batch = await service.activateBatch(auth.accessToken, context, batchId);
    res.status(200).json({ data: { batch } });
  },

  complete: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { batchId } = batchParamsSchema.parse(req.params);
    const batch = await service.completeBatch(auth.accessToken, context, batchId);
    res.status(200).json({ data: { batch } });
  },

  cancel: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { batchId } = batchParamsSchema.parse(req.params);
    const batch = await service.cancelBatch(auth.accessToken, context, batchId);
    res.status(200).json({ data: { batch } });
  },

  archive: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { batchId } = batchParamsSchema.parse(req.params);
    const batch = await service.archiveBatch(auth.accessToken, context, batchId);
    res.status(200).json({ data: { batch } });
  },
});
