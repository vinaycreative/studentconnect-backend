import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription } from '../../../middleware/subscription.middleware.js';
import { createBranchesController } from './branches.controller.js';
import { type BranchesService, branchesService } from './branches.service.js';

export interface BranchesRouterOptions {
  service?: BranchesService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
}

export const createBranchesRouter = (options: BranchesRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createBranchesController(options.service ?? branchesService);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;

  // Read operations (dashboard-accessible, filtered by member permissions + branch scope)
  router.get(
    '/',
    auth,
    instituteContext,
    requireAnyInstitutePermission('branches.read', 'branches.manage'),
    controller.list,
  );
  router.get(
    '/:branchId',
    auth,
    instituteContext,
    requireAnyInstitutePermission('branches.read', 'branches.manage'),
    controller.getById,
  );

  // Paid mutations (require active subscription + branches.manage + branch scope)
  router.post(
    '/',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('branches.manage'),
    controller.create,
  );
  router.patch(
    '/:branchId',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('branches.manage'),
    controller.update,
  );
  router.post(
    '/:branchId/deactivate',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('branches.manage'),
    controller.deactivate,
  );
  router.post(
    '/:branchId/activate',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('branches.manage'),
    controller.activate,
  );
  router.post(
    '/:branchId/archive',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('branches.manage'),
    controller.archive,
  );
  router.post(
    '/:branchId/set-default',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('branches.manage'),
    controller.setDefault,
  );

  return router;
};

export const branchesRouter = createBranchesRouter();
