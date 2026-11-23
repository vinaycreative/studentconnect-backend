import { Router } from 'express';
import { createPlatformController } from './platform.controller.js';
import { createPlatformService } from './platform.service.js';
import { createPlatformRepository } from './platform.repository.js';
import { createRequireSession, requireSuperAdmin } from '../auth/auth.middleware.js';
import { createAuthService } from '../auth/auth.service.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import { authClient } from '../../shared/supabase.js';

export function createPlatformRouter(deps?: {
  controller?: ReturnType<typeof createPlatformController>;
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
  const platformRepo = createPlatformRepository(dbClient);
  const platformService = createPlatformService(platformRepo, authRepo);
  const controller = deps?.controller ?? createPlatformController(() => platformService);
  const requireSession = createRequireSession(() => authService);

  // Platform admin routes require authenticated session with isSuperAdmin=true
  router.get('/platform/cities', requireSession, requireSuperAdmin, controller.listCities);
  router.post('/platform/cities', requireSession, requireSuperAdmin, controller.createCity);
  router.post('/platform/institutes', requireSession, requireSuperAdmin, controller.provisionInstitute);
  router.get('/platform/institutes', requireSession, requireSuperAdmin, controller.listInstitutes);
  router.get('/platform/institutes/:id', requireSession, requireSuperAdmin, controller.getInstitute);
  router.patch('/platform/institutes/:id', requireSession, requireSuperAdmin, controller.updateInstitute);
  router.post('/platform/institutes/:id/suspend', requireSession, requireSuperAdmin, controller.suspendInstitute);
  router.post('/platform/institutes/:id/reactivate', requireSession, requireSuperAdmin, controller.reactivateInstitute);
  router.post('/platform/institutes/:id/admin-invitation', requireSession, requireSuperAdmin, controller.resendAdminInvitation);

  return router;
}

export const platformRouter = createPlatformRouter();
