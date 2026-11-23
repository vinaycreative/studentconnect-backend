import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors.js';
import { createInstitutesRepository } from './institutes.repository.js';
import { createInstitutesService, type InstitutesService } from './institutes.service.js';
import {
  createBranchSchema,
  onboardInstituteSchema,
  updateInstituteSchema,
} from './institutes.schema.js';

export function createInstitutesController(serviceFactory?: (req: Request) => InstitutesService) {
  const getService = (req: Request): InstitutesService => {
    if (serviceFactory) return serviceFactory(req);
    if (!req.auth?.db) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Database client unavailable');
    }
    const repo = createInstitutesRepository(req.auth.db);
    return createInstitutesService(repo);
  };

  return {
    async onboard(req: Request, res: Response) {
      const parsed = onboardInstituteSchema.parse(req.body);
      const service = getService(req);
      const result = await service.onboard(parsed);
      res.status(201).json({ data: result });
    },

    async getCurrent(req: Request, res: Response) {
      const instituteId = req.auth?.instituteId;
      if (!instituteId) {
        throw new AppError(400, 'TENANT_REQUIRED', 'Institute ID required');
      }
      const service = getService(req);
      const result = await service.getCurrent(instituteId);
      res.status(200).json({ data: result });
    },

    async updateCurrent(req: Request, res: Response) {
      const instituteId = req.auth?.instituteId;
      if (!instituteId) {
        throw new AppError(400, 'TENANT_REQUIRED', 'Institute ID required');
      }
      const parsed = updateInstituteSchema.parse(req.body);
      const service = getService(req);
      const result = await service.updateCurrent(instituteId, parsed);
      res.status(200).json({ data: result });
    },

    async listBranches(req: Request, res: Response) {
      const instituteId = req.auth?.instituteId;
      if (!instituteId) {
        throw new AppError(400, 'TENANT_REQUIRED', 'Institute ID required');
      }
      const service = getService(req);
      const result = await service.listBranches(instituteId);
      res.status(200).json({ data: result });
    },

    async createBranch(req: Request, res: Response) {
      const instituteId = req.auth?.instituteId;
      if (!instituteId) {
        throw new AppError(400, 'TENANT_REQUIRED', 'Institute ID required');
      }
      const parsed = createBranchSchema.parse(req.body);
      const service = getService(req);
      const result = await service.createBranch(instituteId, parsed);
      res.status(201).json({ data: result });
    },
  };
}
