import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createAdjustmentsController } from './adjustments.controller.js';
import { adjustmentsService, type AdjustmentsService } from './adjustments.service.js';
export interface AdjustmentsRouterOptions { service?:AdjustmentsService; authMiddleware?:RequestHandler; contextMiddleware?:RequestHandler; subscriptionMiddleware?:RequestHandler; }
export const createAdjustmentsRouter=(o:AdjustmentsRouterOptions={})=>{const r=Router({mergeParams:true});const auth=o.authMiddleware??requireInstituteAuth;const ctx=o.contextMiddleware??requireInstituteContext;const sub=o.subscriptionMiddleware??requireActiveSubscription;const feature=requireFeatureEntitlement('fees.enabled');const manage=requireInstitutePermission('student.fees.manage');const read=requireAnyInstitutePermission('student.fees.read','student.fees.manage');const c=createAdjustmentsController(o.service??adjustmentsService);r.post('/fee-agreements/:agreementId/adjustments',auth,ctx,sub,feature,manage,c.adjustment);r.post('/fee-agreements/:agreementId/installments/reschedule',auth,ctx,sub,feature,manage,c.reschedule);r.get('/fee-adjustments',auth,ctx,sub,feature,read,c.adjustments);r.post('/payments/:paymentId/refunds',auth,ctx,sub,feature,manage,c.refund);r.post('/payments/:paymentId/void',auth,ctx,sub,feature,manage,c.void);r.get('/fee-refunds',auth,ctx,sub,feature,read,c.refunds);r.post('/allocations/:allocationId/reverse',auth,ctx,sub,feature,manage,c.reverse);return r;};
export const adjustmentsRouter=createAdjustmentsRouter();
