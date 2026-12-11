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
import { requireActiveSubscription } from '../../../middleware/subscription.middleware.js';
import { createProfessorsController } from './professors.controller.js';
import { type ProfessorsService, professorsService } from './professors.service.js';

export interface ProfessorsRouterOptions {
  service?: ProfessorsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
}

export const createProfessorsRouter = (options: ProfessorsRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createProfessorsController(options.service ?? professorsService);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const hasCustomMiddleware = Boolean(
    options.authMiddleware || options.contextMiddleware || options.subscriptionMiddleware,
  );

  const authorize = (opts: InstituteAuthorizationOptions): RequestHandler[] =>
    hasCustomMiddleware
      ? [
          auth,
          instituteContext,
          ...(opts.requireSubscription !== false ? [activeSubscription] : []),
          ...(opts.permissions?.length ? [requireInstitutePermission(...opts.permissions)] : []),
          ...(opts.anyPermission?.length
            ? [requireAnyInstitutePermission(...opts.anyPermission)]
            : []),
        ]
      : requireInstituteAuthorization(opts);

  // Read operations (dashboard-accessible, filtered by permissions + branch scope)
  router.get(
    '/',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['professors.read', 'professors.manage'],
    }),
    controller.listProfessors,
  );
  router.get(
    '/:professorId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['professors.read', 'professors.manage'],
    }),
    controller.getProfessor,
  );

  // Paid professor lifecycle mutations (require active subscription + professors.manage)
  router.post(
    '/',
    ...authorize({ permissions: ['professors.manage'] }),
    controller.createProfessor,
  );
  router.patch(
    '/:professorId',
    ...authorize({ permissions: ['professors.manage'] }),
    controller.updateProfessor,
  );
  router.post(
    '/:professorId/deactivate',
    ...authorize({ permissions: ['professors.manage'] }),
    controller.deactivateProfessor,
  );
  router.post(
    '/:professorId/reactivate',
    ...authorize({ permissions: ['professors.manage'] }),
    controller.reactivateProfessor,
  );
  router.post(
    '/:professorId/archive',
    ...authorize({ permissions: ['professors.manage'] }),
    controller.archiveProfessor,
  );

  return router;
};

export const professorsRouter = createProfessorsRouter();

