import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  branchDefaultReplacementSchema,
  branchInstituteParamsSchema,
  branchParamsSchema,
  createBranchSchema,
  listBranchesQuerySchema,
  updateBranchSchema,
} from './branches.schema.js';
import { type BranchesService, branchesService } from './branches.service.js';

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

export const createBranchesController = (service: BranchesService = branchesService) => ({
  list: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    branchInstituteParamsSchema.parse(req.params);
    const query = listBranchesQuerySchema.parse(req.query);
    const { branches, pagination } = await service.listBranches(auth.accessToken, context, query);
    res.status(200).json({ data: { branches }, pagination });
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { branchId } = branchParamsSchema.parse(req.params);
    const branch = await service.getBranch(auth.accessToken, context, branchId);
    res.status(200).json({ data: { branch } });
  },

  create: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    branchInstituteParamsSchema.parse(req.params);
    const input = createBranchSchema.parse(req.body ?? {});
    const branch = await service.createBranch(auth.accessToken, context, input);
    res.status(201).json({ data: { branch } });
  },

  update: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { branchId } = branchParamsSchema.parse(req.params);
    const input = updateBranchSchema.parse(req.body ?? {});
    const branch = await service.updateBranch(auth.accessToken, context, branchId, input);
    res.status(200).json({ data: { branch } });
  },

  deactivate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { branchId } = branchParamsSchema.parse(req.params);
    const input = branchDefaultReplacementSchema.parse(req.body ?? {});
    const branch = await service.deactivateBranch(auth.accessToken, context, branchId, input);
    res.status(200).json({ data: { branch } });
  },

  activate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { branchId } = branchParamsSchema.parse(req.params);
    const branch = await service.activateBranch(auth.accessToken, context, branchId);
    res.status(200).json({ data: { branch } });
  },

  archive: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { branchId } = branchParamsSchema.parse(req.params);
    const input = branchDefaultReplacementSchema.parse(req.body ?? {});
    const branch = await service.archiveBranch(auth.accessToken, context, branchId, input);
    res.status(200).json({ data: { branch } });
  },

  setDefault: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { branchId } = branchParamsSchema.parse(req.params);
    const branch = await service.setDefaultBranch(auth.accessToken, context, branchId);
    res.status(200).json({ data: { branch } });
  },
});
