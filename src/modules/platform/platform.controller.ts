import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors.js';
import {
  createCitySchema,
  provisionInstituteSchema,
  updateInstituteSchema,
} from './platform.schema.js';
import type { PlatformService } from './platform.service.js';

export function createPlatformController(getService: () => PlatformService) {
  return {
    async listCities(_req: Request, res: Response) {
      const service = getService();
      const cities = await service.listCities();
      res.status(200).json({ data: cities });
    },

    async createCity(req: Request, res: Response) {
      const parsed = createCitySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }
      const service = getService();
      const city = await service.createCity(parsed.data);
      res.status(201).json({ data: city });
    },

    async provisionInstitute(req: Request, res: Response) {
      const parsed = provisionInstituteSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }
      const service = getService();
      const result = await service.provisionInstitute(parsed.data, req.auth?.userId);
      res.status(201).json({ data: result });
    },

    async listInstitutes(req: Request, res: Response) {
      const service = getService();
      const status = req.query.status as string | undefined;
      const cityId = req.query.cityId as string | undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const offset = req.query.offset ? Number(req.query.offset) : undefined;

      const institutes = await service.listInstitutes({ status, cityId, limit, offset });
      res.status(200).json({ data: institutes });
    },

    async getInstitute(req: Request, res: Response) {
      const id = String(req.params.id);
      const service = getService();
      const institute = await service.getInstitute(id);
      res.status(200).json({ data: institute });
    },

    async updateInstitute(req: Request, res: Response) {
      const id = String(req.params.id);
      const parsed = updateInstituteSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }
      const service = getService();
      const updated = await service.updateInstitute(id, parsed.data);
      res.status(200).json({ data: updated });
    },

    async suspendInstitute(req: Request, res: Response) {
      const id = String(req.params.id);
      const service = getService();
      const result = await service.suspendInstitute(id, req.auth?.userId);
      res.status(200).json({ data: result });
    },

    async reactivateInstitute(req: Request, res: Response) {
      const id = String(req.params.id);
      const service = getService();
      const result = await service.reactivateInstitute(id, req.auth?.userId);
      res.status(200).json({ data: result });
    },

    async resendAdminInvitation(req: Request, res: Response) {
      const id = String(req.params.id);
      const service = getService();
      const result = await service.resendAdminInvitation(id, req.auth?.userId);
      res.status(200).json({ data: result });
    },
  };
}

export type PlatformController = ReturnType<typeof createPlatformController>;
