import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription } from '../../../middleware/subscription.middleware.js';
import { createStudentIdCardsController } from './id-cards.controller.js';
import { studentIdCardsService, type StudentIdCardsService } from './id-cards.service.js';

export interface StudentIdCardsRouterOptions {
  service?: StudentIdCardsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
}

export const createStudentIdCardsRouter = (options: StudentIdCardsRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const read = [auth, context, subscription, requireAnyInstitutePermission('student.profiles.read', 'student.profiles.manage')];
  const manage = [auth, context, subscription, requireInstitutePermission('student.profiles.manage')];
  const controller = createStudentIdCardsController(options.service ?? studentIdCardsService);

  router.post('/student-id-cards/issue', ...manage, controller.issue);
  router.post('/student-id-cards/resolve', ...read, controller.resolve);
  router.get('/students/:studentId/id-cards', ...read, controller.list);
  router.post('/student-id-cards/:cardId/replace', ...manage, controller.replace);
  router.post('/student-id-cards/:cardId/revoke', ...manage, controller.revoke);
  return router;
};
