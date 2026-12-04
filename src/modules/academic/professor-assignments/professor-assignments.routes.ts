import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import {
  type InstituteAuthorizationOptions,
  requireInstituteAuthorization,
} from '../../../middleware/institute-authorization.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from '../../../middleware/institute-rbac.middleware.js';
import {
  requireActiveSubscription,
  requireFeatureEntitlement,
} from '../../../middleware/subscription.middleware.js';
import { createProfessorAssignmentsController } from './professor-assignments.controller.js';
import {
  type ProfessorAssignmentsService,
  professorAssignmentsService,
} from './professor-assignments.service.js';

export interface ProfessorAssignmentsRouterOptions {
  service?: ProfessorAssignmentsService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
  featureMiddleware?: RequestHandler;
}

const buildAuthorizer = (options: ProfessorAssignmentsRouterOptions) => {
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const academicFeature = options.featureMiddleware ?? requireFeatureEntitlement('academic.enabled');
  const hasCustomMiddleware = Boolean(
    options.authMiddleware ||
      options.contextMiddleware ||
      options.subscriptionMiddleware ||
      options.featureMiddleware,
  );

  return (opts: InstituteAuthorizationOptions): RequestHandler[] =>
    hasCustomMiddleware
      ? [
          auth,
          instituteContext,
          ...(opts.requireSubscription !== false ? [activeSubscription] : []),
          ...(opts.feature ? [academicFeature] : []),
          ...(opts.permissions?.length ? [requireInstitutePermission(...opts.permissions)] : []),
          ...(opts.anyPermission?.length
            ? [requireAnyInstitutePermission(...opts.anyPermission)]
            : []),
        ]
      : requireInstituteAuthorization(opts);
};

export const createProfessorAssignmentsRouter = (
  options: ProfessorAssignmentsRouterOptions = {},
): Router => {
  const router = Router({ mergeParams: true });
  const controller = createProfessorAssignmentsController(
    options.service ?? professorAssignmentsService,
  );
  const authorize = buildAuthorizer(options);

  router.get(
    '/',
    ...authorize({
      requireSubscription: false,
      anyPermission: [
        'academic.professor_assignments.read',
        'academic.professor_assignments.manage',
      ],
    }),
    controller.listAssignments,
  );
  router.get(
    '/:assignmentId',
    ...authorize({
      requireSubscription: false,
      anyPermission: [
        'academic.professor_assignments.read',
        'academic.professor_assignments.manage',
      ],
    }),
    controller.getAssignmentById,
  );
  router.post(
    '/',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.createAssignment,
  );
  router.patch(
    '/:assignmentId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.updateAssignment,
  );
  router.post(
    '/:assignmentId/deactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.deactivateAssignment,
  );
  router.post(
    '/:assignmentId/reactivate',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.reactivateAssignment,
  );
  router.post(
    '/:assignmentId/complete',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.completeAssignment,
  );
  router.post(
    '/:assignmentId/cancel',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.cancelAssignment,
  );

  return router;
};

export const createProfessorSubjectsRouter = (
  options: ProfessorAssignmentsRouterOptions = {},
): Router => {
  const router = Router({ mergeParams: true });
  const controller = createProfessorAssignmentsController(
    options.service ?? professorAssignmentsService,
  );
  const authorize = buildAuthorizer(options);

  router.get(
    '/',
    ...authorize({
      requireSubscription: false,
      anyPermission: [
        'academic.professor_assignments.read',
        'academic.professor_assignments.manage',
      ],
    }),
    controller.listProfessorSubjects,
  );

  return router;
};

export const createProfessorScopedAcademicRouter = (
  options: ProfessorAssignmentsRouterOptions = {},
): Router => {
  const router = Router({ mergeParams: true });
  const controller = createProfessorAssignmentsController(
    options.service ?? professorAssignmentsService,
  );
  const authorize = buildAuthorizer(options);

  router.get(
    '/:professorId/subjects',
    ...authorize({
      requireSubscription: false,
      anyPermission: [
        'academic.professor_assignments.read',
        'academic.professor_assignments.manage',
      ],
    }),
    controller.getProfessorExpertise,
  );
  router.post(
    '/:professorId/subjects',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.assignProfessorSubject,
  );
  router.delete(
    '/:professorId/subjects/:subjectId',
    ...authorize({
      feature: 'academic.enabled',
      permissions: ['academic.professor_assignments.manage'],
    }),
    controller.removeProfessorSubject,
  );
  router.get(
    '/:professorId/assignments',
    ...authorize({
      requireSubscription: false,
      anyPermission: [
        'academic.professor_assignments.read',
        'academic.professor_assignments.manage',
      ],
    }),
    controller.listProfessorAssignments,
  );

  return router;
};

export const createBatchScopedProfessorRouter = (
  options: ProfessorAssignmentsRouterOptions = {},
): Router => {
  const router = Router({ mergeParams: true });
  const controller = createProfessorAssignmentsController(
    options.service ?? professorAssignmentsService,
  );
  const authorize = buildAuthorizer(options);

  router.get(
    '/:batchId/professors',
    ...authorize({
      requireSubscription: false,
      anyPermission: [
        'academic.professor_assignments.read',
        'academic.professor_assignments.manage',
      ],
    }),
    controller.listBatchProfessors,
  );

  return router;
};

export const professorAssignmentsRouter = createProfessorAssignmentsRouter();
export const professorSubjectsRouter = createProfessorSubjectsRouter();
export const professorScopedAcademicRouter = createProfessorScopedAcademicRouter();
export const batchScopedProfessorRouter = createBatchScopedProfessorRouter();
