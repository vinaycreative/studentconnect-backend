import { type RequestHandler, Router } from 'express';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import { requirePlatformPermission } from '../../../middleware/platform-rbac.middleware.js';
import { rateLimit } from '../../../middleware/rate-limit.middleware.js';
import { createPlansController } from './plans.controller.js';
import { type PlansService, plansService } from './plans.service.js';

export interface PlatformPlansRouterOptions {
  service?: PlansService;
  authMiddleware?: RequestHandler;
  permissionMiddleware?: RequestHandler;
}

export interface PublicPlansRouterOptions {
  service?: PlansService;
  rateLimitEnabled?: boolean;
}

export const createPlatformPlansRouter = (options: PlatformPlansRouterOptions = {}): Router => {
  const router = Router();
  const controller = createPlansController(options.service ?? plansService);
  const auth = options.authMiddleware ?? requirePlatformAuth;
  const permit = options.permissionMiddleware ?? requirePlatformPermission('plans.manage');

  router.use(auth, permit);

  router.get('/', controller.listPlans);
  router.post('/', controller.createPlan);
  router.get('/:planId', controller.getPlan);
  router.patch('/:planId', controller.updatePlan);

  router.post('/:planId/versions', controller.createVersion);
  router.patch('/:planId/versions/:versionId', controller.updateDraftVersion);
  router.put('/:planId/versions/:versionId/entitlements', controller.setVersionEntitlements);
  router.post('/:planId/versions/:versionId/publish', controller.publishVersion);
  router.post('/:planId/versions/:versionId/retire', controller.retireVersion);
  router.post('/:planId/versions/:versionId/archive', controller.retireVersion);

  return router;
};

export const createPlatformFeaturesRouter = (options: PlatformPlansRouterOptions = {}): Router => {
  const router = Router();
  const controller = createPlansController(options.service ?? plansService);
  const auth = options.authMiddleware ?? requirePlatformAuth;
  const permit = options.permissionMiddleware ?? requirePlatformPermission('plans.manage');

  router.use(auth, permit);

  router.get('/', controller.listFeatures);
  router.post('/', controller.createFeature);
  router.patch('/:featureId', controller.updateFeature);

  return router;
};

export const createPublicPlansRouter = (options: PublicPlansRouterOptions = {}): Router => {
  const router = Router();
  const controller = createPlansController(options.service ?? plansService);
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    enabled: options.rateLimitEnabled,
  });

  router.get('/', limit, controller.listPublicPlans);
  router.get('/:planCode', limit, controller.getPublicPlan);

  return router;
};

export const platformPlansRouter = createPlatformPlansRouter();
export const platformFeaturesRouter = createPlatformFeaturesRouter();
export const publicPlansRouter = createPublicPlansRouter();
