import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createCollectionsController } from './collections.controller.js';
import { collectionsService, type CollectionsService } from './collections.service.js';

export interface CollectionsRouterOptions { service?: CollectionsService; authMiddleware?: RequestHandler; contextMiddleware?: RequestHandler; subscriptionMiddleware?: RequestHandler; featureMiddleware?: RequestHandler; }
export const createCollectionsRouter = (o: CollectionsRouterOptions = {}) => {
  const r = Router({ mergeParams: true }); const auth = o.authMiddleware ?? requireInstituteAuth; const context = o.contextMiddleware ?? requireInstituteContext; const subscription = o.subscriptionMiddleware ?? requireActiveSubscription; const feature = o.featureMiddleware ?? requireFeatureEntitlement('fees.enabled'); const manage = requireInstitutePermission('student.fees.manage'); const read = requireAnyInstitutePermission('student.fees.read', 'student.fees.manage'); const controller = createCollectionsController(o.service ?? collectionsService);
  r.post('/fee-agreements/:agreementId/payments', auth, context, subscription, feature, manage, controller.create);
  r.get('/payments', auth, context, subscription, feature, read, controller.list);
  r.get('/payments/:paymentId', auth, context, subscription, feature, read, controller.get);
  r.post('/payments/:paymentId/confirm', auth, context, subscription, feature, manage, controller.confirm);
  r.post('/payments/:paymentId/allocate', auth, context, subscription, feature, manage, controller.allocate);
  r.get('/payments/:paymentId/receipt', auth, context, subscription, feature, read, controller.paymentReceipt);
  r.get('/receipts', auth, context, subscription, feature, read, controller.receipts);
  r.get('/receipts/:receiptId', auth, context, subscription, feature, read, controller.receipt);
  r.get('/fee-collections/report', auth, context, subscription, feature, read, controller.report);
  return r;
};
export const collectionsRouter = createCollectionsRouter();
