import { type NextFunction, type Request, type RequestHandler, type Response, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import {
  type InstituteAuthorizationOptions,
  requireInstituteAuthorization,
} from '../../../middleware/institute-authorization.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from '../../../middleware/institute-rbac.middleware.js';
import { rateLimit } from '../../../middleware/rate-limit.middleware.js';
import { requireActiveSubscription } from '../../../middleware/subscription.middleware.js';
import { createMembersController } from './members.controller.js';
import { type MembersService, membersService } from './members.service.js';

export interface InstituteMembersRouterOptions {
  service?: MembersService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
}

export const createInstituteMembersRouter = (
  options: InstituteMembersRouterOptions = {},
): Router => {
  const router = Router({ mergeParams: true });
  const controller = createMembersController(options.service ?? membersService);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;
  const hasCustomMiddleware = Boolean(
    options.authMiddleware || options.contextMiddleware || options.subscriptionMiddleware,
  );

  const authorize = (opts: InstituteAuthorizationOptions): RequestHandler[] =>
    hasCustomMiddleware
      ? [
          auth,
          instituteContext,
          ...(opts.requireSubscription !== false ? [activeSubscription] : []),
          ...(opts.permissions?.length ? [requireInstitutePermission(...opts.permissions)] : []),
          ...(opts.anyPermission?.length
            ? [requireAnyInstitutePermission(...opts.anyPermission)]
            : []),
        ]
      : requireInstituteAuthorization(opts);

  // Read operations (dashboard-accessible, filtered by permissions + branch scope)
  router.get(
    '/members',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['members.read', 'members.manage', 'members.invite'],
    }),
    controller.listMembers,
  );
  router.get(
    '/members/:memberId',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['members.read', 'members.manage', 'members.invite'],
    }),
    controller.getMember,
  );
  router.get(
    '/invitations',
    ...authorize({
      requireSubscription: false,
      anyPermission: ['members.read', 'members.manage', 'members.invite'],
    }),
    controller.listInvitations,
  );

  // Paid member lifecycle mutations (require active subscription + members.manage)
  router.post(
    '/members',
    ...authorize({ permissions: ['members.manage'] }),
    controller.createMember,
  );
  router.patch(
    '/members/:memberId',
    ...authorize({ permissions: ['members.manage'] }),
    controller.updateMember,
  );
  router.post(
    '/members/:memberId/deactivate',
    ...authorize({ permissions: ['members.manage'] }),
    controller.deactivateMember,
  );
  router.post(
    '/members/:memberId/reactivate',
    ...authorize({ permissions: ['members.manage'] }),
    controller.reactivateMember,
  );
  router.post(
    '/members/:memberId/archive',
    ...authorize({ permissions: ['members.manage'] }),
    controller.archiveMember,
  );

  // Paid member invitation mutations (require active subscription + members.invite)
  router.post(
    '/members/:memberId/invite',
    ...authorize({ permissions: ['members.invite'] }),
    controller.inviteMember,
  );
  router.post(
    '/invitations/:invitationId/resend',
    ...authorize({ permissions: ['members.invite'] }),
    controller.resendInvitation,
  );
  router.post(
    '/invitations/:invitationId/revoke',
    ...authorize({ permissions: ['members.invite'] }),
    controller.revokeInvitation,
  );

  return router;
};

export interface PublicInvitationsRouterOptions {
  service?: MembersService;
  authMiddleware?: RequestHandler;
  rateLimitEnabled?: boolean;
}

export const createPublicInvitationsRouter = (
  options: PublicInvitationsRouterOptions = {},
): Router => {
  const router = Router();
  const controller = createMembersController(options.service ?? membersService);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    enabled: options.rateLimitEnabled,
  });

  const optionalAuth = (req: Request, res: Response, next: NextFunction): void => {
    if (req.headers.authorization !== undefined) {
      void Promise.resolve(auth(req, res, next)).catch(next);
      return;
    }
    next();
  };

  router.post('/inspect', limiter, controller.inspectInvitation);
  router.post('/accept', limiter, optionalAuth, controller.acceptInvitation);

  return router;
};

export const instituteMembersRouter = createInstituteMembersRouter();
export const publicInvitationsRouter = createPublicInvitationsRouter();
