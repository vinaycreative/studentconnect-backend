import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from '../../../middleware/institute-rbac.middleware.js';
import {
  requireActiveSubscription,
  requireFeatureEntitlement,
  requireReadOnlyOrActiveSubscription,
} from '../../../middleware/subscription.middleware.js';
import { createAdmissionDraftsController } from './drafts.controller.js';
import {
  admissionDraftsService,
  type AdmissionDraftsService,
} from './drafts.service.js';

export interface AdmissionDraftsRouterOptions {
  service?: AdmissionDraftsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  academicFeatureMiddleware?: RequestHandler;
  feesFeatureMiddleware?: RequestHandler;
}

export const createAdmissionDraftsRouter = (options: AdmissionDraftsRouterOptions = {}) => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const ctx = options.contextMiddleware ?? requireInstituteContext;
  const sub = options.subscriptionMiddleware ?? requireActiveSubscription;
  const readSub = options.subscriptionMiddleware ?? requireReadOnlyOrActiveSubscription;
  const academic = options.academicFeatureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const fees = options.feesFeatureMiddleware ?? requireFeatureEntitlement('fees.enabled');
  const read = requireAnyInstitutePermission('student.enrollments.read', 'student.enrollments.manage');
  const manage = requireInstitutePermission('student.enrollments.manage');
  const controller = createAdmissionDraftsController(options.service ?? admissionDraftsService);

  router.get('/', auth, ctx, readSub, read, controller.list);
  router.get('/:draftId', auth, ctx, readSub, read, controller.get);
  router.post('/', auth, ctx, sub, academic, fees, manage, controller.create);
  router.patch('/:draftId', auth, ctx, sub, academic, fees, manage, controller.update);
  router.post('/:draftId/discard', auth, ctx, sub, manage, controller.discard);
  router.post('/:draftId/complete', auth, ctx, sub, academic, fees, manage, controller.complete);

  return router;
};

export const admissionDraftsRouter = createAdmissionDraftsRouter();
