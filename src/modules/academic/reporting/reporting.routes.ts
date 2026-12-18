import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { createAcademicReportingController } from './reporting.controller.js';
import { academicReportingService, type AcademicReportingService } from './reporting.service.js';

export interface AcademicReportingRouterOptions {
  service?: AcademicReportingService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
}

export const createAcademicReportingRouter = (options: AcademicReportingRouterOptions = {}) => {
  const router = Router({ mergeParams: true });
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const context = options.contextMiddleware ?? requireInstituteContext;
  const read = [
    auth,
    context,
    requireAnyInstitutePermission(
      'academic.attendance.read',
      'academic.attendance.manage',
      'academic.assignments.read',
      'academic.assignments.manage',
      'academic.exams.read',
      'academic.exams.manage',
      'academic.courses.read',
      'academic.batches.read',
    ),
  ];
  const controller = createAcademicReportingController(options.service ?? academicReportingService);

  router.get('/academic-reports/overview', ...read, controller.overview);
  router.get('/academic-reports/students/:studentId', ...read, controller.student);
  router.get('/academic-reports/batches/:batchId', ...read, controller.batch);
  router.get('/academic-reports/courses/:courseId', ...read, controller.course);
  router.get('/academic-reports/subjects/:subjectId', ...read, controller.subject);

  return router;
};

export const academicReportingRouter = createAcademicReportingRouter();
