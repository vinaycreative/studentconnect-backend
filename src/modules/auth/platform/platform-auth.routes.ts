import { type RequestHandler, Router } from 'express';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import { rateLimit } from '../../../middleware/rate-limit.middleware.js';
import { createPlatformAuthController } from './platform-auth.controller.js';
import {
  createPlatformAuthService,
  type PlatformAuthServiceOptions,
} from './platform-auth.service.js';

export interface PlatformAuthRouterOptions extends PlatformAuthServiceOptions {
  authMiddleware?: RequestHandler;
  rateLimitEnabled?: boolean;
}

export const createPlatformAuthRouter = (options: PlatformAuthRouterOptions = {}): Router => {
  const router = Router();
  const service = createPlatformAuthService(options);
  const controller = createPlatformAuthController(service);
  const auth = options.authMiddleware ?? requirePlatformAuth;

  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    enabled: options.rateLimitEnabled,
  });

  // Public registration is intentionally absent.
  router.post('/onboarding/complete', limit, controller.completeOnboarding);
  router.post('/mfa/enroll/confirm', limit, controller.confirmMfaEnrollment);
  router.post('/login', limit, controller.login);
  router.post('/mfa/verify', limit, controller.verifyMfa);
  router.post('/refresh', limit, controller.refresh);

  router.post('/logout', auth, controller.logout);
  router.get('/me', auth, controller.me);
  router.get('/sessions', auth, controller.listSessions);
  router.delete('/sessions/:sessionId', auth, controller.revokeSession);
  router.delete('/sessions', auth, controller.revokeSessions);
  router.post('/change-password', auth, controller.changePassword);

  return router;
};

export const platformAuthRouter = createPlatformAuthRouter();
