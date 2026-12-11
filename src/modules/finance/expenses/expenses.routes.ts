import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createExpensesController } from './expenses.controller.js';
import { expensesService, type ExpensesService } from './expenses.service.js';
export interface ExpensesRouterOptions { service?: ExpensesService; authMiddleware?: RequestHandler; contextMiddleware?: RequestHandler; subscriptionMiddleware?: RequestHandler; featureMiddleware?: RequestHandler; }
export const createExpensesRouter=(o:ExpensesRouterOptions={})=>{const r=Router({mergeParams:true});const auth=o.authMiddleware??requireInstituteAuth;const ctx=o.contextMiddleware??requireInstituteContext;const sub=o.subscriptionMiddleware??requireActiveSubscription;const feature=o.featureMiddleware??requireFeatureEntitlement('fees.enabled');const manage=requireInstitutePermission('finance.expenses.manage');const read=requireInstitutePermission('finance.expenses.read');const c=createExpensesController(o.service??expensesService);r.post('/',auth,ctx,sub,feature,manage,c.create);r.get('/',auth,ctx,sub,feature,read,c.list);r.get('/report',auth,ctx,sub,feature,read,c.report);r.get('/:expenseId',auth,ctx,sub,feature,read,c.get);r.post('/:expenseId/void',auth,ctx,sub,feature,manage,c.void);return r;};
export const expensesRouter=createExpensesRouter();
