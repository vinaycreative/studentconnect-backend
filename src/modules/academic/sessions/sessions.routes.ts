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
import { createSessionsController } from './sessions.controller.js';
import { type SessionsService, sessionsService } from './sessions.service.js';

export interface SessionsRouterOptions {
  service?: SessionsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

export const createSessionsRouter = (options: SessionsRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createSessionsController(options.service ?? sessionsService);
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
      anyPermission: ['academic.sessions.read', 'academic.sessions.manage'],
    }),
    controller.list,
  );
  router.get(
    '/:sessionId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['academic.sessions.read', 'academic.sessions.manage'],
    }),
    controller.getById,
  );

  router.post(
    '/',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.sessions.manage'],
    }),
    controller.create,
  );
  router.patch(
    '/:sessionId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.sessions.manage'],
    }),
    controller.update,
  );
  router.post(
    '/:sessionId/activate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.sessions.manage'],
    }),
    controller.activate,
  );
  router.post(
    '/:sessionId/complete',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.sessions.manage'],
    }),
    controller.complete,
  );
  router.post(
    '/:sessionId/archive',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.sessions.manage'],
    }),
    controller.archive,
  );

  return router;
};

export const sessionsRouter = createSessionsRouter();
