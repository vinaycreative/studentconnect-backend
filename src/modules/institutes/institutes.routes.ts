import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { rateLimit } from '../../middleware/rate-limit.middleware.js';
import { createAuthService, type SendActivationFn } from '../auth/institute/index.js';
import { createInstitutesController } from './institutes.controller.js';
import {
  createInstitutesService,
  type InstitutesService,
  type InstitutesServiceOptions,
} from './institutes.service.js';

export interface InstitutesRouterOptions extends InstitutesServiceOptions {
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  service?: InstitutesService;
  sendActivation?: SendActivationFn;
  activationResendCooldownSeconds?: number;
  rateLimitEnabled?: boolean;
}

export const createInstitutesRouter = (options: InstitutesRouterOptions = {}): Router => {
  const router = Router();
  const authService =
    options.auth ??
    (options.sendActivation !== undefined || options.activationResendCooldownSeconds !== undefined
      ? createAuthService({
          sendActivation: options.sendActivation,
          activationResendCooldownSeconds: options.activationResendCooldownSeconds,
        })
      : undefined);

  const service =
    options.service ??
    createInstitutesService({
      auth: authService,
      canCreateAdditionalWorkspace: options.canCreateAdditionalWorkspace,
    });

  const controller = createInstitutesController(service);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;

  const publicWriteLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    enabled: options.rateLimitEnabled,
  });

  const resendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    enabled: options.rateLimitEnabled,
  });

  // Public registration & email activation (Task 03 §1-2)
  router.post('/register', publicWriteLimiter, controller.register);
  router.post('/activate', publicWriteLimiter, controller.activate);
  router.post('/resend-activation', resendLimiter, controller.resendActivation);

  // Post-activation onboarding status & lightweight setup (Task 03 §3)
  router.get('/onboarding/status', auth, controller.getOnboardingStatus);
  router.post('/:instituteId/setup', auth, instituteContext, controller.completeSetup);

  // Accessible workspaces & entitlement-gated additional institute creation (Task 03 §5)
  router.post('/', auth, publicWriteLimiter, controller.createAdditional);
  router.get('/', auth, controller.list);
  router.get('/:instituteId', auth, controller.getById);

  return router;
};

export const institutesRouter = createInstitutesRouter();
