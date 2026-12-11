import { type RequestHandler, Router } from 'express';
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
import { createSubjectsController } from './subjects.controller.js';
import { type SubjectsService, subjectsService } from './subjects.service.js';

export interface SubjectsRouterOptions {
  service?: SubjectsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

export const createSubjectsRouter = (options: SubjectsRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createSubjectsController(options.service ?? subjectsService);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const academicFeature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const hasCustomMiddleware = Boolean(
    options.authMiddleware ||
      options.contextMiddleware ||
      options.subscriptionMiddleware ||
      options.featureMiddleware,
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
        ]
      : requireInstituteAuthorization(opts);

  router.get(
    '/',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.subjects.read', 'academic.subjects.manage'],
    }),
    controller.list,
  );
  router.get(
    '/:subjectId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.subjects.read', 'academic.subjects.manage'],
    }),
    controller.getById,
  );

  router.post(
    '/',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.subjects.manage'],
    }),
    controller.create,
  );
  router.patch(
    '/:subjectId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.subjects.manage'],
    }),
    controller.update,
  );
  router.post(
    '/:subjectId/deactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.subjects.manage'],
    }),
    controller.deactivate,
  );
  router.post(
    '/:subjectId/reactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.subjects.manage'],
    }),
    controller.reactivate,
  );
  router.post(
    '/:subjectId/archive',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.subjects.manage'],
    }),
    controller.archive,
  );

  return router;
};

export const subjectsRouter = createSubjectsRouter();
