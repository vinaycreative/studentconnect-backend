import { Router } from 'express';
import { createStaffController } from './staff.controller.js';
import { createStaffService } from './staff.service.js';
import { createStaffRepository } from './staff.repository.js';
import { createRequireSession, requirePermission } from '../auth/auth.middleware.js';
import { createAuthService } from '../auth/auth.service.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { authClient } from '../../shared/supabase.js';

export function createStaffRouter(deps?: {
  controller?: ReturnType<typeof createStaffController>;
  authService?: ReturnType<typeof createAuthService>;
}) {
  const router = Router();

  const dbClient = (() => {
    try {
      return authClient();
    } catch {
      return {} as ReturnType<typeof authClient>;
    }
  })();

  const authRepo = createAuthRepository(dbClient);
  const authService = deps?.authService ?? createAuthService(authRepo);
  const staffRepo = createStaffRepository(dbClient);
  const staffService = createStaffService(staffRepo, authRepo);
  const controller = deps?.controller ?? createStaffController(() => staffService);
  const requireSession = createRequireSession(() => authService);

  // Staff routes require authenticated session with active institute and appropriate permission
  router.post('/staff/invitations', requireSession, requirePermission('staff.create'), controller.inviteStaff);
  router.get('/staff', requireSession, requirePermission('staff.read'), controller.listStaff);
  router.get('/staff/:id', requireSession, requirePermission('staff.read'), controller.getStaffMember);
  router.patch('/staff/:id', requireSession, requirePermission('staff.update'), controller.updateStaff);
  router.post('/staff/:id/suspend', requireSession, requirePermission('staff.disable'), controller.suspendStaff);
  router.post('/staff/:id/reactivate', requireSession, requirePermission('staff.disable'), controller.reactivateStaff);
  router.post('/staff/:id/resend-invitation', requireSession, requirePermission('staff.create'), controller.resendInvitation);

  return router;
}

export const staffRouter = createStaffRouter();
