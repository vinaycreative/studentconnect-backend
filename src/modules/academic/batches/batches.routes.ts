import { type RequestHandler, Router } from 'express';
import { requireBranchAccess } from '../../../middleware/branch-access.middleware.js';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import {
  type InstituteAuthorizationOptions,
  requireInstituteAuthorization,
} from '../../../middleware/institute-authorization.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from '../../../middleware/institute-rbac.middleware.js';
import {
  requireActiveSubscription,
  requireFeatureEntitlement,
} from '../../../middleware/subscription.middleware.js';
import { createBatchesController } from './batches.controller.js';
import { type BatchesService, batchesService } from './batches.service.js';

export interface BatchesRouterOptions {
  service?: BatchesService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
  branchMiddlewareFactory?: (
    options: Parameters<typeof requireBranchAccess>[0],
  ) => RequestHandler;
}

export const createBatchesRouter = (options: BatchesRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createBatchesController(options.service ?? batchesService);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const academicFeature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const branchGuard = options.branchMiddlewareFactory ?? requireBranchAccess;
  const hasCustomMiddleware = Boolean(
    options.authMiddleware ||
      options.contextMiddleware ||
      options.subscriptionMiddleware ||
      options.featureMiddleware ||
      options.branchMiddlewareFactory,
  );

  const authorize = (opts: InstituteAuthorizationOptions): RequestHandler[] =>
    hasCustomMiddleware
      ? [
          auth,
          instituteContext,
          ...(opts.requireSubscription !== false ? [activeSubscription] : []),
          ...(opts.feature ? [academicFeature] : []),
          ...(opts.permissions?.length ? [requireInstitutePermission(...opts.permissions)] : []),
          ...(opts.anyPermission?.length
            ? [requireAnyInstitutePermission(...opts.anyPermission)]
            : []),
          ...(opts.branch
            ? [branchGuard(typeof opts.branch === 'object' ? opts.branch : {})]
            : []),
        ]
      : requireInstituteAuthorization(opts);

  router.get(
    '/',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.batches.read', 'academic.batches.manage'],
    }),
    controller.list,
  );
  router.get(
    '/:batchId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.batches.read', 'academic.batches.manage'],
    }),
    controller.getById,
  );

  router.post(
    '/',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.batches.manage'],
      branch: { bodyField: 'branch_id', required: false, requireActiveBranch: true },
    }),
    controller.create,
  );
  router.patch(
    '/:batchId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.batches.manage'],
    }),
    controller.update,
  );
  router.post(
    '/:batchId/activate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.batches.manage'],
    }),
    controller.activate,
  );
  router.post(
    '/:batchId/complete',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.batches.manage'],
    }),
    controller.complete,
  );
  router.post(
    '/:batchId/cancel',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.batches.manage'],
    }),
    controller.cancel,
  );
  router.post(
    '/:batchId/archive',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.batches.manage'],
    }),
    controller.archive,
  );

  return router;
};

export const batchesRouter = createBatchesRouter();
