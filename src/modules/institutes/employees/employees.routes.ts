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
import { createEmployeesController } from './employees.controller.js';
import { type EmployeesService, employeesService } from './employees.service.js';

export interface EmployeesRouterOptions {
  service?: EmployeesService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
}

export const createEmployeesRouter = (options: EmployeesRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const controller = createEmployeesController(options.service ?? employeesService);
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
      anyPermission: ['employees.read', 'employees.manage'],
    }),
    controller.listEmployees,
  );
  router.get(
    '/:employeeId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['employees.read', 'employees.manage'],
    }),
    controller.getEmployee,
  );

  // Paid employee lifecycle mutations (require active subscription + employees.manage)
  router.post(
    '/',
    ...authorize({ permissions: ['employees.manage'] }),
    controller.createEmployee,
  );
  router.patch(
    '/:employeeId',
    ...authorize({ permissions: ['employees.manage'] }),
    controller.updateEmployee,
  );
  router.post(
    '/:employeeId/deactivate',
    ...authorize({ permissions: ['employees.manage'] }),
    controller.deactivateEmployee,
  );
  router.post(
    '/:employeeId/reactivate',
    ...authorize({ permissions: ['employees.manage'] }),
    controller.reactivateEmployee,
  );
  router.post(
    '/:employeeId/terminate',
    ...authorize({ permissions: ['employees.manage'] }),
    controller.terminateEmployee,
  );
  router.post(
    '/:employeeId/archive',
    ...authorize({ permissions: ['employees.manage'] }),
    controller.archiveEmployee,
  );

  return router;
};

export const employeesRouter = createEmployeesRouter();

