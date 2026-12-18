import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createExaminationsController } from './examinations.controller.js';
import { examinationsService, type ExaminationsService } from './examinations.service.js';

export interface ExaminationsRouterOptions {
  service?: ExaminationsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

export const createExaminationsRouter = (options: ExaminationsRouterOptions = {}) => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const feature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const controller = createExaminationsController(options.service ?? examinationsService);
  const read = [auth, context, requireAnyInstitutePermission('academic.exams.read', 'academic.exams.manage')];
  const manage = [auth, context, subscription, feature, requireInstitutePermission('academic.exams.manage')];

  router.get('/academic-exams', ...read, controller.list);
  router.get('/academic-exams/:examId', ...read, controller.get);
  router.get('/academic-exams/:examId/eligibility', ...read, controller.eligibility);
  router.post('/academic-exams', ...manage, controller.create);
  router.patch('/academic-exams/:examId', ...manage, controller.update);
  router.put('/academic-exams/:examId/batches', ...manage, controller.batches);
  router.put('/academic-exams/:examId/papers', ...manage, controller.papers);
  router.post('/academic-exams/:examId/schedule', ...manage, controller.schedule);
  router.post('/academic-exams/:examId/start', ...manage, controller.start);
  router.post('/academic-exams/:examId/complete', ...manage, controller.complete);
  router.post('/academic-exams/:examId/cancel', ...manage, controller.cancel);
  return router;
};

export const examinationsRouter = createExaminationsRouter();
