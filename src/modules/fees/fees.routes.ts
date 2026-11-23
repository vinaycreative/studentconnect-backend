import { Router } from 'express';
import { requireAuth } from '../../shared/auth.js';
import { requireRole, requireTenant } from '../../shared/tenant.js';
import { createFeesController } from './fees.controller.js';

export function createFeesRouter(controller = createFeesController()) {
  const router = Router();

  // Fee Structures
  router.get('/fees/structures', requireAuth, requireTenant, controller.listFeeStructures);
  router.post(
    '/fees/structures',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.createFeeStructure,
  );
  router.get('/fees/structures/:id', requireAuth, requireTenant, controller.getFeeStructure);

  // Student Allocations & Balances
  router.post(
    '/fees/allocations',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.allocateFee,
  );
  router.get('/fees/students/:studentId', requireAuth, requireTenant, controller.getStudentFees);

  // Payments & Collections
  router.post(
    '/fees/payments',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.recordPayment,
  );
  router.get('/fees/payments', requireAuth, requireTenant, controller.listPayments);
  router.get('/fees/payments/:id/receipt', requireAuth, requireTenant, controller.getPaymentReceipt);

  // Pending Fees Monitoring
  router.get(
    '/fees/pending',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff', 'teacher']),
    controller.listPendingFees,
  );

  // Revenue Summary Report
  router.get(
    '/fees/reports/summary',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin', 'staff']),
    controller.getSummaryReport,
  );

  return router;
}

export const feesRouter = createFeesRouter();
