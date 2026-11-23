import { Router } from 'express';
import { requireAuth } from '../../shared/auth.js';
import { requireRole, requireTenant } from '../../shared/tenant.js';
import { createAttendanceController } from './attendance.controller.js';

export function createAttendanceRouter(controller = createAttendanceController()) {
  const router = Router();

  // Attendance Sessions
  router.post(
    '/attendance/sessions',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.createSession,
  );
  router.get('/attendance/sessions', requireAuth, requireTenant, controller.listSessions);
  router.get('/attendance/sessions/:id', requireAuth, requireTenant, controller.getSession);

  // QR Code Rotation & Lifecycle
  router.post(
    '/attendance/sessions/:id/qr',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.rotateQr,
  );
  router.patch(
    '/attendance/sessions/:id/close',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.closeSession,
  );

  // Student QR Check-in (open to authenticated students and scanning staff)
  router.post('/attendance/check-in', requireAuth, requireTenant, controller.checkIn);

  // Batch Manual Marking
  router.post(
    '/attendance/sessions/:id/mark-batch',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.markBatch,
  );

  // Student Attendance Records & Reports
  router.get(
    '/attendance/students/:studentId',
    requireAuth,
    requireTenant,
    controller.getStudentAttendance,
  );
  router.get(
    '/attendance/reports/batch',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.getBatchReport,
  );

  return router;
}

export const attendanceRouter = createAttendanceRouter();
