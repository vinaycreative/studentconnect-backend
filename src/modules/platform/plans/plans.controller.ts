import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  createFeatureSchema,
  createPlanSchema,
  createPlanVersionSchema,
  featureParamsSchema,
  listFeaturesQuerySchema,
  listPlansQuerySchema,
  listPublicPlansQuerySchema,
  planParamsSchema,
  planVersionParamsSchema,
  publicPlanParamsSchema,
  publishPlanVersionSchema,
  setVersionEntitlementsSchema,
  updateDraftPlanVersionSchema,
  updateFeatureSchema,
  updatePlanSchema,
} from './plans.schema.js';
import { type PlansService, plansService } from './plans.service.js';

const getToken = (req: Request): string => {
  if (!req.platformAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.platformAuth.accessToken;
};

export const createPlansController = (service: PlansService = plansService) => ({
  listPlans: async (req: Request, res: Response): Promise<void> => {
    const query = listPlansQuerySchema.parse(req.query);
    const { plans, pagination } = await service.listPlans(getToken(req), query);
    res.status(200).json({ data: { plans }, pagination });
  },

  createPlan: async (req: Request, res: Response): Promise<void> => {
    const input = createPlanSchema.parse(req.body ?? {});
    const plan = await service.createPlan(getToken(req), input);
    res.status(201).json({ data: { plan } });
  },

  getPlan: async (req: Request, res: Response): Promise<void> => {
    const { planId } = planParamsSchema.parse(req.params);
    const plan = await service.getPlan(getToken(req), planId);
    res.status(200).json({ data: { plan } });
  },

  updatePlan: async (req: Request, res: Response): Promise<void> => {
    const { planId } = planParamsSchema.parse(req.params);
    const input = updatePlanSchema.parse(req.body ?? {});
    const plan = await service.updatePlan(getToken(req), planId, input);
    res.status(200).json({ data: { plan } });
  },

  createVersion: async (req: Request, res: Response): Promise<void> => {
    const { planId } = planParamsSchema.parse(req.params);
    const input = createPlanVersionSchema.parse(req.body ?? {});
    const version = await service.createPlanVersion(getToken(req), planId, input);
    res.status(201).json({ data: { version } });
  },

  updateDraftVersion: async (req: Request, res: Response): Promise<void> => {
    const { planId, versionId } = planVersionParamsSchema.parse(req.params);
    const input = updateDraftPlanVersionSchema.parse(req.body ?? {});
    const version = await service.updateDraftVersion(getToken(req), planId, versionId, input);
    res.status(200).json({ data: { version } });
  },

  setVersionEntitlements: async (req: Request, res: Response): Promise<void> => {
    const { planId, versionId } = planVersionParamsSchema.parse(req.params);
    const input = setVersionEntitlementsSchema.parse(req.body ?? {});
    const version = await service.setVersionEntitlements(getToken(req), planId, versionId, input);
    res.status(200).json({ data: { version } });
  },

  publishVersion: async (req: Request, res: Response): Promise<void> => {
    const { planId, versionId } = planVersionParamsSchema.parse(req.params);
    const input = publishPlanVersionSchema.parse(req.body ?? {});
    const version = await service.publishVersion(getToken(req), planId, versionId, input);
    res.status(200).json({ data: { version } });
  },

  retireVersion: async (req: Request, res: Response): Promise<void> => {
    const { planId, versionId } = planVersionParamsSchema.parse(req.params);
    const version = await service.retireVersion(getToken(req), planId, versionId);
    res.status(200).json({ data: { version } });
  },

  listFeatures: async (req: Request, res: Response): Promise<void> => {
    const query = listFeaturesQuerySchema.parse(req.query);
    const { features, pagination } = await service.listFeatures(getToken(req), query);
    res.status(200).json({ data: { features }, pagination });
  },

  createFeature: async (req: Request, res: Response): Promise<void> => {
    const input = createFeatureSchema.parse(req.body ?? {});
    const feature = await service.createFeature(getToken(req), input);
    res.status(201).json({ data: { feature } });
  },

  updateFeature: async (req: Request, res: Response): Promise<void> => {
    const { featureId } = featureParamsSchema.parse(req.params);
    const input = updateFeatureSchema.parse(req.body ?? {});
    const feature = await service.updateFeature(getToken(req), featureId, input);
    res.status(200).json({ data: { feature } });
  },

  listPublicPlans: async (req: Request, res: Response): Promise<void> => {
    const query = listPublicPlansQuerySchema.parse(req.query);
    const plans = await service.listPublicPlans(query);
    res.status(200).json({ data: { plans } });
  },

  getPublicPlan: async (req: Request, res: Response): Promise<void> => {
    const { planCode } = publicPlanParamsSchema.parse(req.params);
    const query = listPublicPlansQuerySchema.parse(req.query);
    const plan = await service.getPublicPlanByCode(planCode, query);
    res.status(200).json({ data: { plan } });
  },
});
