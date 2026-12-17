import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createHolidaysController } from './holidays.controller.js';
import { holidaysService, type HolidaysService } from './holidays.service.js';

export interface HolidaysRouterOptions {
  service?: HolidaysService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

export const createHolidaysRouter = (options: HolidaysRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const feature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const custom = Boolean(options.authMiddleware || options.contextMiddleware || options.subscriptionMiddleware || options.featureMiddleware);
  const read: RequestHandler[] = custom
    ? [auth, context, requireAnyInstitutePermission('academic.timetables.read', 'academic.timetables.manage')]
    : [auth, context, requireAnyInstitutePermission('academic.timetables.read', 'academic.timetables.manage')];
  const manage: RequestHandler[] = custom
    ? [auth, context, subscription, feature, requireInstitutePermission('academic.timetables.manage')]
    : [auth, context, subscription, feature, requireInstitutePermission('academic.timetables.manage')];
  const controller = createHolidaysController(options.service ?? holidaysService);

  router.get('/', ...read, controller.list);
  router.get('/:holidayId', ...read, controller.get);
  router.post('/', ...manage, controller.create);
  router.patch('/:holidayId', ...manage, controller.update);
  router.delete('/:holidayId', ...manage, controller.delete);
  return router;
};

export const holidaysRouter = createHolidaysRouter();
