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
import { createCoursesController } from './courses.controller.js';
import { type CoursesService, coursesService } from './courses.service.js';

export interface CoursesRouterOptions {
  service?: CoursesService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
  branchMiddlewareFactory?: (
    options: Parameters<typeof requireBranchAccess>[0],
  ) => RequestHandler;
}

export const createCoursesRouter = (options: CoursesRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createCoursesController(options.service ?? coursesService);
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

  // Course read & catalog
  router.get(
    '/',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.courses.read', 'academic.courses.manage'],
    }),
    controller.list,
  );
  router.get(
    '/:courseId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.courses.read', 'academic.courses.manage'],
    }),
    controller.getById,
  );

  // Course definition & lifecycle (institute-wide)
  router.post(
    '/',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.create,
  );
  router.patch(
    '/:courseId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.update,
  );
  router.post(
    '/:courseId/deactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.deactivate,
  );
  router.post(
    '/:courseId/reactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.reactivate,
  );
  router.post(
    '/:courseId/archive',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.archive,
  );

  // Course branch availability & pricing
  router.get(
    '/:courseId/branches',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.courses.read', 'academic.courses.manage'],
    }),
    controller.getBranches,
  );
  router.put(
    '/:courseId/branches',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.setBranches,
  );
  router.put(
    '/:courseId/branches/:branchId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
      branch: { paramName: 'branchId', requireActiveBranch: true },
    }),
    controller.setBranchPricing,
  );
  router.patch(
    '/:courseId/branches/:branchId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
      branch: { paramName: 'branchId', requireActiveBranch: true },
    }),
    controller.setBranchPricing,
  );

  // Course subject associations
  router.get(
    '/:courseId/subjects',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.courses.read', 'academic.courses.manage'],
    }),
    controller.getSubjects,
  );
  router.post(
    '/:courseId/subjects',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.assignSubject,
  );
  router.put(
    '/:courseId/subjects/reorder',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.reorderSubjects,
  );
  router.patch(
    '/:courseId/subjects/reorder',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.reorderSubjects,
  );
  router.delete(
    '/:courseId/subjects/:subjectId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.courses.manage'],
    }),
    controller.removeSubject,
  );

  return router;
};

export const coursesRouter = createCoursesRouter();
