import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription } from '../../../middleware/subscription.middleware.js';
import { createBatchAllocationsController } from './batch-allocations.controller.js';
import { batchAllocationsService } from './batch-allocations.service.js';
export interface BatchAllocationsRouterOptions { authMiddleware?: RequestHandler; contextMiddleware?: RequestHandler; subscriptionMiddleware?: RequestHandler; service?: typeof batchAllocationsService; }
export const createBatchAllocationsRouter = (o: BatchAllocationsRouterOptions = {}) => { const r = Router({ mergeParams: true }); const c = createBatchAllocationsController(o.service ?? batchAllocationsService); r.get('/:batchId/students', o.authMiddleware ?? requireInstituteAuth, o.contextMiddleware ?? requireInstituteContext, o.subscriptionMiddleware ?? requireActiveSubscription, requireAnyInstitutePermission('student.batch_assignments.read','student.batch_assignments.manage'), c.list); return r; };
export const batchAllocationsRouter = createBatchAllocationsRouter();
