import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  activateSubscriptionSchema,
  cancelSubscriptionSchema,
  deleteOverrideSchema,
  listHistoryQuerySchema,
  listSubscriptionsQuerySchema,
  overrideParamsSchema,
  ownerParamsSchema,
  renewSubscriptionSchema,
  subscriptionParamsSchema,
  syncLifecycleSchema,
  upsertOverrideSchema,
} from './subscriptions.schema.js';
import {
  type SubscriptionsService,
  subscriptionsService,
} from './subscriptions.service.js';

const getInstituteAuth = (req: Request) => {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.instituteAuth;
};

const getPlatformToken = (req: Request): string => {
  if (!req.platformAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.platformAuth.accessToken;
};

export const createSubscriptionsController = (
  service: SubscriptionsService = subscriptionsService,
) => ({
  // Owner endpoints (/v1/subscriptions/*)
  getOwnerCurrent: async (req: Request, res: Response): Promise<void> => {
    const auth = getInstituteAuth(req);
    const data = await service.getOwnerCurrentSubscription(
      auth.accessToken,
      auth.authId,
      auth.instituteId,
    );
    res.status(200).json({ data });
  },

  getOwnerHistory: async (req: Request, res: Response): Promise<void> => {
    const auth = getInstituteAuth(req);
    const query = listHistoryQuerySchema.parse(req.query);
    const { subscriptions, pagination } = await service.getOwnerSubscriptionHistory(
      auth.accessToken,
      auth.authId,
      query,
      auth.instituteId,
    );
    res.status(200).json({ data: { subscriptions }, pagination });
  },

  getOwnerEntitlements: async (req: Request, res: Response): Promise<void> => {
    const auth = getInstituteAuth(req);
    const data = await service.getOwnerEntitlements(
      auth.accessToken,
      auth.authId,
      auth.instituteId,
    );
    res.status(200).json({ data });
  },

  getOwnerUsage: async (req: Request, res: Response): Promise<void> => {
    const auth = getInstituteAuth(req);
    const data = await service.getOwnerUsage(
      auth.accessToken,
      auth.authId,
      auth.instituteId,
    );
    res.status(200).json({ data });
  },

  // Platform admin endpoints (/v1/platform/subscriptions/* & /v1/platform/owners/*)
  listSubscriptions: async (req: Request, res: Response): Promise<void> => {
    const query = listSubscriptionsQuerySchema.parse(req.query);
    const { subscriptions, pagination } = await service.listSubscriptions(
      getPlatformToken(req),
      query,
    );
    res.status(200).json({ data: { subscriptions }, pagination });
  },

  getSubscription: async (req: Request, res: Response): Promise<void> => {
    const { subscriptionId } = subscriptionParamsSchema.parse(req.params);
    const data = await service.getSubscription(getPlatformToken(req), subscriptionId);
    res.status(200).json({ data });
  },

  getOwnerOverviewForAdmin: async (req: Request, res: Response): Promise<void> => {
    const { ownerAuthId } = ownerParamsSchema.parse(req.params);
    const data = await service.getOwnerOverviewForAdmin(getPlatformToken(req), ownerAuthId);
    res.status(200).json({ data });
  },

  getOwnerHistoryForAdmin: async (req: Request, res: Response): Promise<void> => {
    const { ownerAuthId } = ownerParamsSchema.parse(req.params);
    const query = listHistoryQuerySchema.parse(req.query);
    const { subscriptions, pagination } = await service.getOwnerHistoryForAdmin(
      getPlatformToken(req),
      ownerAuthId,
      query,
    );
    res.status(200).json({ data: { subscriptions }, pagination });
  },

  activateSubscription: async (req: Request, res: Response): Promise<void> => {
    const input = activateSubscriptionSchema.parse(req.body ?? {});
    const subscription = await service.activateSubscription(getPlatformToken(req), input);
    res.status(201).json({ data: { subscription } });
  },

  renewSubscription: async (req: Request, res: Response): Promise<void> => {
    const { subscriptionId } = subscriptionParamsSchema.parse(req.params);
    const input = renewSubscriptionSchema.parse(req.body ?? {});
    const subscription = await service.renewSubscription(
      getPlatformToken(req),
      subscriptionId,
      input,
    );
    res.status(201).json({ data: { subscription } });
  },

  cancelSubscription: async (req: Request, res: Response): Promise<void> => {
    const { subscriptionId } = subscriptionParamsSchema.parse(req.params);
    const input = cancelSubscriptionSchema.parse(req.body ?? {});
    const subscription = await service.cancelSubscription(
      getPlatformToken(req),
      subscriptionId,
      input,
    );
    res.status(200).json({ data: { subscription } });
  },

  syncLifecycles: async (req: Request, res: Response): Promise<void> => {
    const input = syncLifecycleSchema.parse(req.body ?? {});
    const result = await service.syncLifecycles(getPlatformToken(req), input);
    res.status(200).json({ data: result });
  },

  listOverrides: async (req: Request, res: Response): Promise<void> => {
    const { subscriptionId } = subscriptionParamsSchema.parse(req.params);
    const overrides = await service.listOverrides(getPlatformToken(req), subscriptionId);
    res.status(200).json({ data: { overrides } });
  },

  upsertOverride: async (req: Request, res: Response): Promise<void> => {
    const { subscriptionId, featureId } = overrideParamsSchema.parse(req.params);
    const input = upsertOverrideSchema.parse(req.body ?? {});
    const override = await service.upsertOverride(
      getPlatformToken(req),
      subscriptionId,
      featureId,
      input,
    );
    res.status(200).json({ data: { override } });
  },

  deleteOverride: async (req: Request, res: Response): Promise<void> => {
    const { subscriptionId, featureId } = overrideParamsSchema.parse(req.params);
    const input = deleteOverrideSchema.parse(req.body ?? {});
    await service.deleteOverride(getPlatformToken(req), subscriptionId, featureId, input);
    res.status(204).send();
  },
});
