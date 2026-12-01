import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { createRateLimiter } from '../../../middleware/rate-limit.middleware.js';
import { InstituteAuthController } from './institute-auth.controller.js';
import { InstituteAuthRepository } from './institute-auth.repository.js';
import {
  InstituteAuthService,
  type InstituteAuthServiceConfig,
} from './institute-auth.service.js';
import type { VerificationNotifier } from './institute-auth.types.js';

export interface InstituteAuthRouterOptions {
  authMiddleware?: RequestHandler;
  notifier?: VerificationNotifier;
  serviceConfig?: InstituteAuthServiceConfig;
  repository?: InstituteAuthRepository;
  rateLimitEnabled?: boolean;
}

export function createInstituteAuthRouter(options: InstituteAuthRouterOptions = {}): Router {
  const router = Router();
  const repository = options.repository ?? new InstituteAuthRepository();
  const service = new InstituteAuthService(repository, options.notifier, options.serviceConfig);
  const controller = new InstituteAuthController(service);
  const authenticate = options.authMiddleware ?? requireInstituteAuth;

  const authWriteRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    enabled: options.rateLimitEnabled,
  });

  router.post('/register', authWriteRateLimiter, controller.register);
  router.post('/verify', authWriteRateLimiter, controller.verify);
  router.post('/resend-verification', authWriteRateLimiter, controller.resendVerification);
  router.post('/login', authWriteRateLimiter, controller.login);
  router.post('/refresh', authWriteRateLimiter, controller.refresh);

  router.post('/logout', authenticate, controller.logout);
  router.get('/me', authenticate, controller.me);
  router.get('/sessions', authenticate, controller.listSessions);
  router.delete('/sessions/:sessionId', authenticate, controller.revokeSession);
  router.delete('/sessions', authenticate, controller.revokeSessions);
  router.post('/change-password', authenticate, controller.changePassword);

  return router;
}

export const instituteAuthRouter = createInstituteAuthRouter();
