import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import {
  requireAnyPlatformPermission,
  requirePlatformPermission,
} from '../../../middleware/platform-rbac.middleware.js';
import { createSubscriptionsController } from './subscriptions.controller.js';
import {
  type SubscriptionsService,
  subscriptionsService,
} from './subscriptions.service.js';

export interface OwnerSubscriptionsRouterOptions {
  service?: SubscriptionsService;
  authMiddleware?: RequestHandler;
}

export interface PlatformSubscriptionsRouterOptions {
  service?: SubscriptionsService;
  authMiddleware?: RequestHandler;
  readPermissionMiddleware?: RequestHandler;
  managePermissionMiddleware?: RequestHandler;
}

export const createOwnerSubscriptionsRouter = (
  options: OwnerSubscriptionsRouterOptions = {},
): Router => {
  const router = Router();
  const controller = createSubscriptionsController(options.service ?? subscriptionsService);
  const auth = options.authMiddleware ?? requireInstituteAuth;

  router.use(auth);

  // Read-only owner subscription, entitlement, and usage endpoints (never client-activated).
  router.get('/current', controller.getOwnerCurrent);
  router.get('/history', controller.getOwnerHistory);
  router.get('/entitlements', controller.getOwnerEntitlements);
  router.get('/usage', controller.getOwnerUsage);

  return router;
};

export const createPlatformSubscriptionsRouter = (
  options: PlatformSubscriptionsRouterOptions = {},
): Router => {
  const router = Router();
  const controller = createSubscriptionsController(options.service ?? subscriptionsService);
  const auth = options.authMiddleware ?? requirePlatformAuth;
  const permitRead =
    options.readPermissionMiddleware ??
    requireAnyPlatformPermission('subscriptions.read', 'subscriptions.manage');
  const permitManage =
    options.managePermissionMiddleware ?? requirePlatformPermission('subscriptions.manage');

  router.use(auth);

  router.get('/', permitRead, controller.listSubscriptions);
  router.post('/', permitManage, controller.activateSubscription);
  router.post('/lifecycle/sync', permitManage, controller.syncLifecycles);

  router.get('/:subscriptionId', permitRead, controller.getSubscription);
  router.post('/:subscriptionId/renew', permitManage, controller.renewSubscription);
  router.post('/:subscriptionId/cancel', permitManage, controller.cancelSubscription);

  router.get('/:subscriptionId/overrides', permitRead, controller.listOverrides);
  router.put('/:subscriptionId/overrides/:featureId', permitManage, controller.upsertOverride);
  router.delete('/:subscriptionId/overrides/:featureId', permitManage, controller.deleteOverride);

  return router;
};

export const createPlatformOwnersRouter = (
  options: PlatformSubscriptionsRouterOptions = {},
): Router => {
  const router = Router();
  const controller = createSubscriptionsController(options.service ?? subscriptionsService);
  const auth = options.authMiddleware ?? requirePlatformAuth;
  const permitRead =
    options.readPermissionMiddleware ??
    requireAnyPlatformPermission('subscriptions.read', 'subscriptions.manage');

  router.use(auth, permitRead);

  router.get('/:ownerAuthId/subscription', controller.getOwnerOverviewForAdmin);
  router.get('/:ownerAuthId/subscriptions', controller.getOwnerHistoryForAdmin);

  return router;
};

export const ownerSubscriptionsRouter = createOwnerSubscriptionsRouter();
export const platformSubscriptionsRouter = createPlatformSubscriptionsRouter();
export const platformOwnersRouter = createPlatformOwnersRouter();
