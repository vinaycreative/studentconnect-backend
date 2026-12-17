import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createMaterialsController } from './materials.controller.js';
import { materialsService, type MaterialsService } from './materials.service.js';

export interface MaterialsRouterOptions { service?: MaterialsService; authMiddleware?: RequestHandler; contextMiddleware?: RequestHandler; subscriptionMiddleware?: RequestHandler; featureMiddleware?: RequestHandler; }
export const createMaterialsRouter = (options: MaterialsRouterOptions = {}) => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth; const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription; const feature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const controller = createMaterialsController(options.service ?? materialsService);
  const read = [auth, context, requireAnyInstitutePermission('academic.materials.read','academic.materials.manage')];
  const manage = [auth, context, subscription, feature, requireInstitutePermission('academic.materials.manage')];
  router.get('/students/:studentId/academic-materials', ...read, requireAnyInstitutePermission('student.enrollments.read','student.enrollments.manage'), controller.studentList);
  router.get('/academic-materials', ...read, controller.list);
  router.get('/academic-materials/:materialId', ...read, controller.get);
  router.post('/academic-materials', ...manage, controller.create);
  router.patch('/academic-materials/:materialId', ...manage, controller.update);
  router.put('/academic-materials/:materialId/targets', ...manage, controller.targets);
  router.post('/academic-materials/:materialId/publish', ...manage, controller.publish);
  router.post('/academic-materials/:materialId/unpublish', ...manage, controller.unpublish);
  router.post('/academic-materials/:materialId/archive', ...manage, controller.archive);
  return router;
};
export const materialsRouter = createMaterialsRouter();
