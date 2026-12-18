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
} from '../../../middleware/subscription.middleware.js';
import { createExamResultsController } from './exam-results.controller.js';
import { examResultsService, type ExamResultsService } from './exam-results.service.js';

export interface ExamResultsRouterOptions {
  service?: ExamResultsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

export const createExamResultsRouter = (options: ExamResultsRouterOptions = {}) => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const feature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const controller = createExamResultsController(options.service ?? examResultsService);

  const read = [auth, context, requireAnyInstitutePermission('academic.exams.read', 'academic.exams.manage')];
  const manage = [auth, context, subscription, feature, requireInstitutePermission('academic.exams.manage')];
  const publish = [auth, context, subscription, feature, requireInstitutePermission('academic.exams.publish')];
  const correct = [auth, context, subscription, feature, requireInstitutePermission('academic.exams.correct')];

  router.get('/academic-exams/:examId/results', ...read, controller.list);
  router.get('/academic-exams/:examId/results/summary', ...read, controller.summary);
  router.get('/academic-exams/:examId/results/events', ...read, controller.events);

  router.put('/academic-exams/:examId/results/marks', ...manage, controller.enterBulkMarks);
  router.put('/academic-exams/:examId/papers/:paperId/results', ...manage, controller.enterPaperMarks);
  router.put(
    '/academic-exams/:examId/papers/:paperId/results/:enrollmentId',
    ...manage,
    controller.enterIndividualMarks,
  );
  router.post('/academic-exams/:examId/results/review', ...manage, controller.review);
  router.post('/academic-exams/:examId/results/publish', ...publish, controller.publish);
  router.post('/academic-exams/:examId/results/:resultId/correct', ...correct, controller.correct);

  router.get('/students/:studentId/exam-results', ...read, controller.listStudentPublished);
  router.get('/students/:studentId/exam-results/:examId', ...read, controller.getStudentPublished);

  return router;
};

export const examResultsRouter = createExamResultsRouter();
