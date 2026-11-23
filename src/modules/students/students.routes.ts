import { Router } from 'express';
import { requireAuth } from '../../shared/auth.js';
import { requireRole, requireTenant } from '../../shared/tenant.js';
import { createStudentsController } from './students.controller.js';

export function createStudentsRouter(controller = createStudentsController()) {
  const router = Router();

  // Classes / Courses
  router.get('/classes', requireAuth, requireTenant, controller.listCourses);
  router.post(
    '/classes',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.createCourse,
  );
  router.get('/classes/:id', requireAuth, requireTenant, controller.getCourse);

  // Batches
  router.get('/batches', requireAuth, requireTenant, controller.listBatches);
  router.post(
    '/batches',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.createBatch,
  );
  router.get('/batches/:id', requireAuth, requireTenant, controller.getBatch);

  // Students & Admissions
  router.post(
    '/students/admit',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.admitStudent,
  );
  router.get('/students', requireAuth, requireTenant, controller.listStudents);
  router.get('/students/:id', requireAuth, requireTenant, controller.getStudent);
  router.patch(
    '/students/:id',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.updateStudent,
  );

  // Batch Enrollment
  router.post(
    '/students/:id/enroll',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.enrollStudent,
  );
  router.delete(
    '/students/:id/enroll/:batchId',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.unenrollStudent,
  );

  // ID Card Data
  router.get('/students/:id/id-card', requireAuth, requireTenant, controller.getIdCard);

  return router;
}

export const studentsRouter = createStudentsRouter();
