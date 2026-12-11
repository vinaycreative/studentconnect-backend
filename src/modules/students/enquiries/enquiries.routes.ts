import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireBranchAccess } from '../../../middleware/branch-access.middleware.js';
import { requireActiveSubscription } from '../../../middleware/subscription.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { createEnquiriesController } from './enquiries.controller.js';
import { type EnquiriesService, enquiriesService } from './enquiries.service.js';

export interface EnquiriesRouterOptions { service?: EnquiriesService; authMiddleware?: RequestHandler; contextMiddleware?: RequestHandler; subscriptionMiddleware?: RequestHandler; branchMiddleware?: RequestHandler; }
export const createEnquiriesRouter = (options: EnquiriesRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true }); const auth = options.authMiddleware ?? requireInstituteAuth; const context = options.contextMiddleware ?? requireInstituteContext; const subscription = options.subscriptionMiddleware ?? requireActiveSubscription; const controller = createEnquiriesController(options.service ?? enquiriesService);
  const read = [auth, context, subscription, requireAnyInstitutePermission('student.enquiries.read', 'student.enquiries.manage')];
  const manage = [auth, context, subscription, requireInstitutePermission('student.enquiries.manage')];
  const branch = options.branchMiddleware ?? requireBranchAccess({ required: false, bodyField: 'branch_id' });
  router.get('/', ...read, branch, controller.list); router.get('/:enquiryId', ...read, branch, controller.get); router.post('/', ...manage, branch, controller.create); router.patch('/:enquiryId', ...manage, branch, controller.update);
  router.get('/:enquiryId/followups', ...read, branch, controller.listFollowups); router.post('/:enquiryId/followups', ...manage, branch, controller.createFollowup); router.patch('/:enquiryId/followups/:followupId', ...manage, branch, controller.updateFollowup);
  return router;
};
export const enquiriesRouter = createEnquiriesRouter();
