import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { rateLimit } from '../../../middleware/rate-limit.middleware.js';
import { createAuthController } from './institute-auth.controller.js';
import { type AuthServiceOptions, createAuthService } from './institute-auth.service.js';

export interface InstituteAuthRouterOptions extends AuthServiceOptions {
  authMiddleware?: RequestHandler;
  rateLimitEnabled?: boolean;
}

export const createInstituteAuthRouter = (options: InstituteAuthRouterOptions = {}): Router => {
  const router = Router();
  const service = createAuthService(options);
  const controller = createAuthController(service);
  const auth = options.authMiddleware ?? requireInstituteAuth;

  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    enabled: options.rateLimitEnabled,
  });

  router.post('/verify', limit, controller.verify);
  router.post('/activation/status', limit, controller.activationStatus);
  router.post('/forgot-password', limit, controller.forgotPassword);
  router.post('/reset-password', limit, controller.resetPassword);
  router.post('/password-reset/status', limit, controller.passwordResetStatus);
  router.post('/resend-verification', limit, controller.resendVerification);
  router.post('/login', limit, controller.login);
  router.post('/refresh', limit, controller.refresh);

  router.post('/logout', auth, controller.logout);
  router.post('/switch', auth, controller.switchWorkspace);
  router.get('/me', auth, controller.me);
  router.get('/sessions', auth, controller.listSessions);
  router.delete('/sessions/:sessionId', auth, controller.revokeSession);
  router.delete('/sessions', auth, controller.revokeSessions);
  router.post('/change-password', auth, controller.changePassword);

  return router;
};

export const instituteAuthRouter = createInstituteAuthRouter();
