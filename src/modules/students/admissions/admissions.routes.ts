import { Router,type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission,requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription,requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createAdmissionsController } from './admissions.controller.js';
import { admissionsService,type AdmissionsService } from './admissions.service.js';
export interface AdmissionsRouterOptions { service?:AdmissionsService; authMiddleware?:RequestHandler; contextMiddleware?:RequestHandler; subscriptionMiddleware?:RequestHandler; academicFeatureMiddleware?:RequestHandler; feesFeatureMiddleware?:RequestHandler; }
export const createAdmissionsRouter=(o:AdmissionsRouterOptions={})=>{const r=Router({mergeParams:true});const auth=o.authMiddleware??requireInstituteAuth;const ctx=o.contextMiddleware??requireInstituteContext;const sub=o.subscriptionMiddleware??requireActiveSubscription;const academic=o.academicFeatureMiddleware??requireFeatureEntitlement('academic.enabled');const fees=o.feesFeatureMiddleware??requireFeatureEntitlement('fees.enabled');const c=createAdmissionsController(o.service??admissionsService);r.get('/',auth,ctx,sub,requireAnyInstitutePermission('student.enrollments.read','student.enrollments.manage'),c.list);r.get('/:enrollmentId',auth,ctx,sub,requireAnyInstitutePermission('student.enrollments.read','student.enrollments.manage'),c.get);r.post('/',auth,ctx,sub,academic,fees,requireInstitutePermission('student.enrollments.manage'),c.admit);return r;};
export const admissionsRouter=createAdmissionsRouter();
