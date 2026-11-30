import { Router } from 'express';
import { requireAuth } from '../../shared/auth.js';
import { requireRole, requireTenant } from '../../shared/tenant.js';
import { createAcademicsController } from './academics.controller.js';

export function createAcademicsRouter(controller = createAcademicsController()) {
  const router = Router();

  // ----------------------------------------------------
  // QUESTION BANK
  // ----------------------------------------------------
  router.post(
    '/academics/questions',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.createQuestion,
  );
  router.get('/academics/questions', requireAuth, requireTenant, controller.listQuestions);
  router.get('/academics/questions/:id', requireAuth, requireTenant, controller.getQuestion);
  router.patch(
    '/academics/questions/:id',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.updateQuestion,
  );
  router.delete(
    '/academics/questions/:id',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.deleteQuestion,
  );

  // ----------------------------------------------------
  // EXAMS
  // ----------------------------------------------------
  router.post(
    '/academics/exams',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.createExam,
  );
  router.get('/academics/exams', requireAuth, requireTenant, controller.listExams);
  router.get('/academics/exams/:id', requireAuth, requireTenant, controller.getExam);
  router.patch(
    '/academics/exams/:id',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.updateExam,
  );

  // ----------------------------------------------------
  // EXAM QUESTIONS
  // ----------------------------------------------------
  router.post(
    '/academics/exams/:id/questions',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.addExamQuestions,
  );
  router.get(
    '/academics/exams/:id/questions',
    requireAuth,
    requireTenant,
    controller.listExamQuestions,
  );
  router.delete(
    '/academics/exams/:id/questions/:questionId',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.removeExamQuestion,
  );

  // ----------------------------------------------------
  // RESULTS & EVALUATION
  // ----------------------------------------------------
  router.post(
    '/academics/exams/:id/results',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.recordResults,
  );
  router.get(
    '/academics/exams/:id/results',
    requireAuth,
    requireTenant,
    controller.listExamResults,
  );
  router.get(
    '/academics/students/:studentId/results',
    requireAuth,
    requireTenant,
    controller.getStudentResults,
  );

  // ----------------------------------------------------
  // REPORTS & ANALYTICS
  // ----------------------------------------------------
  router.get(
    '/academics/reports/exams/:id',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.getExamAnalytics,
  );
  router.get(
    '/academics/reports/batches/:batchId',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.getBatchAnalytics,
  );

  return router;
}
