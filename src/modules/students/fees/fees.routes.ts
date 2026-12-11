import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createFeesController } from './fees.controller.js';
import { feesService, type FeesService } from './fees.service.js';

export interface FeesRouterOptions { service?: FeesService; authMiddleware?: RequestHandler; contextMiddleware?: RequestHandler; subscriptionMiddleware?: RequestHandler; featureMiddleware?: RequestHandler; }

export const createFeesRouter = (o: FeesRouterOptions = {}) => {
  const r = Router({ mergeParams: true });
  const auth = o.authMiddleware ?? requireInstituteAuth;
  const context = o.contextMiddleware ?? requireInstituteContext;
  const subscription = o.subscriptionMiddleware ?? requireActiveSubscription;
  const feature = o.featureMiddleware ?? requireFeatureEntitlement('fees.enabled');
  const permissions = requireAnyInstitutePermission('student.fees.read', 'student.fees.manage');
  const controller = createFeesController(o.service ?? feesService);
  r.get('/', auth, context, subscription, feature, permissions, controller.list);
  r.get('/enrollment/:enrollmentId', auth, context, subscription, feature, permissions, controller.getByEnrollment);
  r.get('/:agreementId', auth, context, subscription, feature, permissions, controller.get);
  return r;
};

export const feesRouter = createFeesRouter();
