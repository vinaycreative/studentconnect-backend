import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createAcademicAttendanceController } from './attendance.controller.js';
import { academicAttendanceService, type AcademicAttendanceService } from './attendance.service.js';

export interface AcademicAttendanceRouterOptions {
  service?: AcademicAttendanceService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

export const createAcademicAttendanceRouter = (options: AcademicAttendanceRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const feature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const read = requireAnyInstitutePermission('academic.attendance.read', 'academic.attendance.manage', 'academic.attendance.correct');
  const manage = requireInstitutePermission('academic.attendance.manage');
  const correct = requireInstitutePermission('academic.attendance.correct');
  const common = [auth, context];
  const write = [auth, context, subscription, feature];
  const c = createAcademicAttendanceController(options.service ?? academicAttendanceService);

  router.post('/lectures/:lectureId/attendance-session', ...write, manage, c.createSession);
  router.post('/batches/:batchId/daily-attendance-sessions', ...write, manage, c.createDailySession);
  router.get('/attendance-sessions', ...common, read, c.listSessions);
  router.get('/attendance-sessions/:sessionId/roster', ...common, read, c.getRoster);
  router.get('/attendance-sessions/:sessionId/events', ...common, read, c.listEvents);
  router.get('/attendance-sessions/:sessionId', ...common, read, c.getSession);
  router.put('/attendance-sessions/:sessionId/records', ...write, manage, c.markBulk);
  router.put('/attendance-sessions/:sessionId/records/:batchAssignmentId', ...write, manage, c.markOne);
  router.post('/attendance-sessions/:sessionId/finalize', ...write, manage, c.finalize);
  router.post('/attendance-sessions/:sessionId/reopen', ...write, correct, c.reopen);
  router.patch('/attendance-sessions/:sessionId/records/correction', ...write, correct, c.correct);
  router.get('/students/:studentId/attendance-history', ...common, read, c.studentHistory);
  router.get('/batches/:batchId/attendance-summary', ...common, read, c.batchSummary);
  router.get('/subjects/:subjectId/attendance-summary', ...common, read, c.subjectSummary);
  return router;
};
