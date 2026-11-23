import { Router } from 'express';
import { requireAuth } from '../../shared/auth.js';
import { requireRole, requireTenant } from '../../shared/tenant.js';
import { createInstitutesController } from './institutes.controller.js';

export function createInstitutesRouter(controller = createInstitutesController()) {
  const router = Router();

  // Onboarding (authenticated user creating their institute)
  router.post('/institutes/onboard', requireAuth, controller.onboard);

  // Tenant-scoped institute endpoints
  router.get('/institutes/current', requireAuth, requireTenant, controller.getCurrent);
  router.patch(
    '/institutes/current',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin']),
    controller.updateCurrent,
  );

  // Branches
  router.get('/branches', requireAuth, requireTenant, controller.listBranches);
  router.post(
    '/branches',
    requireAuth,
    requireTenant,
    requireRole(['institute_admin']),
    controller.createBranch,
  );

  return router;
}

export const institutesRouter = createInstitutesRouter();
