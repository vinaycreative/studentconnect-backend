import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { createTimetablesController } from './timetables.controller.js';
import { timetablesService, type TimetablesService } from './timetables.service.js';

export interface TimetablesRouterOptions {
  service?: TimetablesService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

const setup = (options: TimetablesRouterOptions, resource: 'timetables' | 'lectures') => {
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const subscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const feature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const custom = Boolean(options.authMiddleware || options.contextMiddleware || options.subscriptionMiddleware || options.featureMiddleware);
  const authorize = (manage = false): RequestHandler[] => custom
    ? [auth, context, ...(manage
      ? [subscription, feature, requireInstitutePermission(`academic.${resource}.manage`)]
      : [requireAnyInstitutePermission(`academic.${resource}.read`, `academic.${resource}.manage`)])]
    : manage
      ? [auth, context, subscription, feature, requireInstitutePermission(`academic.${resource}.manage`)]
      : [auth, context, requireAnyInstitutePermission(`academic.${resource}.read`, `academic.${resource}.manage`)];
  return { authorize, controller: createTimetablesController(options.service ?? timetablesService) };
};

export const createTimetablesRouter = (options: TimetablesRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true }); const { authorize, controller: c } = setup(options, 'timetables');
  router.get('/', ...authorize(false), c.listTimetables);
  router.get('/:timetableId', ...authorize(false), c.getTimetable);
  router.post('/', ...authorize(true), c.createTimetable);
  router.patch('/:timetableId', ...authorize(true), c.updateTimetable);
  router.post('/:timetableId/deactivate', ...authorize(true), c.transitionTimetable('deactivate'));
  router.post('/:timetableId/reactivate', ...authorize(true), c.transitionTimetable('reactivate'));
  router.post('/:timetableId/archive', ...authorize(true), c.transitionTimetable('archive'));
  router.post('/:timetableId/generate', ...authorize(true), c.generateLectures);
  return router;
};

export const createLecturesRouter = (options: TimetablesRouterOptions = {}): Router => {
  const router = Router({ mergeParams: true }); const { authorize, controller: c } = setup(options, 'lectures');
  router.get('/', ...authorize(false), c.listLectures);
  router.get('/:lectureId', ...authorize(false), c.getLecture);
  router.post('/', ...authorize(true), c.createLecture);
  router.post('/:lectureId/reschedule', ...authorize(true), c.rescheduleLecture);
  router.post('/:lectureId/substitute', ...authorize(true), c.substituteProfessor);
  router.post('/:lectureId/cancel', ...authorize(true), c.cancelLecture);
  router.post('/:lectureId/start', ...authorize(true), c.startLecture);
  router.post('/:lectureId/complete', ...authorize(true), c.completeLecture);
  return router;
};

export const timetablesRouter = createTimetablesRouter();
export const lecturesRouter = createLecturesRouter();
