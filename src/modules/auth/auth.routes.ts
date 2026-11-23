import { Router } from 'express';
import { createAuthController } from './auth.controller.js';
import { createAuthService } from './auth.service.js';
import { createAuthRepository } from './auth.repository.js';
import { createRequireSession } from './auth.middleware.js';
import { authClient } from '../../shared/supabase.js';

export function createAuthRouter(deps?: {
  controller?: ReturnType<typeof createAuthController>;
  authService?: ReturnType<typeof createAuthService>;
}) {
  const router = Router();

  const authService =
    deps?.authService ??
    createAuthService(
      createAuthRepository(
        (() => {
          try {
            return authClient();
          } catch {
            return {} as ReturnType<typeof authClient>;
          }
        })(),
      ),
    );

  const controller = deps?.controller ?? createAuthController(() => authService);
  const requireSession = createRequireSession(() => authService);

  // Public authentication routes
  router.post('/auth/login', controller.login);
  router.post('/auth/invitations/accept', controller.acceptInvitation);
  router.post('/auth/password/forgot', controller.forgotPassword);
  router.post('/auth/password/reset', controller.resetPassword);

  // Authenticated routes
  router.post('/auth/logout', requireSession, controller.logout);
  router.post('/auth/logout-all', requireSession, controller.logoutAll);
  router.get('/auth/me', requireSession, controller.me);
  router.get('/auth/sessions', requireSession, controller.listSessions);
  router.delete('/auth/sessions/:id', requireSession, controller.revokeSession);
  router.post('/auth/password/change', requireSession, controller.changePassword);
  router.get('/auth/institutes', requireSession, controller.listInstitutes);
  router.post('/auth/switch-institute', requireSession, controller.switchInstitute);

  return router;
}

export const authRouter = createAuthRouter();
