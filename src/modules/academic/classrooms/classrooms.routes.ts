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
import { createClassroomsController } from './classrooms.controller.js';
import { type ClassroomsService, classroomsService } from './classrooms.service.js';

export interface ClassroomsRouterOptions {
  service?: ClassroomsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
  branchMiddlewareFactory?: (
    options: Parameters<typeof requireBranchAccess>[0],
  ) => RequestHandler;
}

export const createClassroomsRouter = (options: ClassroomsRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createClassroomsController(options.service ?? classroomsService);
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
      anyPermission: ['academic.classrooms.read', 'academic.classrooms.manage'],
    }),
    controller.list,
  );
  router.get(
    '/:classroomId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.classrooms.read', 'academic.classrooms.manage'],
    }),
    controller.getById,
  );

  router.post(
    '/',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.classrooms.manage'],
      branch: { bodyField: 'branch_id', required: false, requireActiveBranch: true },
    }),
    controller.create,
  );
  router.patch(
    '/:classroomId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.classrooms.manage'],
    }),
    controller.update,
  );
  router.post(
    '/:classroomId/deactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.classrooms.manage'],
    }),
    controller.deactivate,
  );
  router.post(
    '/:classroomId/reactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.classrooms.manage'],
    }),
    controller.reactivate,
  );
  router.post(
    '/:classroomId/archive',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.classrooms.manage'],
    }),
    controller.archive,
  );

  return router;
};

export const classroomsRouter = createClassroomsRouter();
