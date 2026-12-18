import { Router, type RequestHandler } from 'express';
import { requireBranchAccess } from '../../../middleware/branch-access.middleware.js';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createInstituteAttendanceController } from './attendance.controller.js';
import { instituteAttendanceService, type InstituteAttendanceService } from './attendance.service.js';

export interface InstituteAttendanceRouterOptions {
  service?: InstituteAttendanceService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
  branchAccessMiddleware?: RequestHandler;
}

export const createInstituteAttendanceRouter = (options: InstituteAttendanceRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const feature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const manage = requireInstitutePermission('institute.attendance.manage');
  const read = requireAnyInstitutePermission(
    'institute.attendance.read', 'institute.attendance.manage', 'institute.attendance.correct',
  );
  const correct = requireInstitutePermission('institute.attendance.correct');
  const branchBody = options.branchAccessMiddleware ?? requireBranchAccess({ bodyField: 'branch_id' });
  // A branch may become inactive while a student is on site; checkout must remain possible.
  const checkoutBranchBody = options.branchAccessMiddleware ?? requireBranchAccess({
    bodyField: 'branch_id', requireActiveBranch: false,
  });
  const branchQuery = options.branchAccessMiddleware ?? requireBranchAccess({
    required: false, requireActiveBranch: false, queryName: 'branch_id',
  });
  const controller = createInstituteAttendanceController(options.service ?? instituteAttendanceService);
  const common = [auth, context, subscription, feature];

  router.post('/check-in', ...common, manage, branchBody, controller.checkIn);
  router.post('/check-out', ...common, manage, checkoutBranchBody, controller.checkOut);
  router.post('/manual', ...common, manage, branchBody, controller.manual);
  router.post('/fee-decisions', ...common, manage, branchBody, controller.feeDecision);
  router.get('/visits', ...common, read, branchQuery, controller.listDaily);
  router.get('/on-premises', ...common, read, branchQuery, controller.listOnPremises);
  router.get('/students/:studentId/visits', ...common, read, controller.listStudent);
  router.get('/visits/:visitId/events', ...common, read, controller.listEvents);
  router.patch('/visits/:visitId/correction', ...common, correct, controller.correct);
  return router;
};
