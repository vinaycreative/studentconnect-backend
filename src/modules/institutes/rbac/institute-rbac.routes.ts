import { type RequestHandler, Router } from 'express';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription } from '../../../middleware/subscription.middleware.js';
import { createInstituteRbacController } from './institute-rbac.controller.js';
import {
  type InstituteRbacService,
  instituteRbacService,
} from './institute-rbac.service.js';

export interface InstituteRbacRouterOptions {
  service?: InstituteRbacService;
  authMiddleware?: RequestHandler;
  contextMiddleware?: RequestHandler;
  subscriptionMiddleware?: RequestHandler;
}

export const createInstituteRbacRouter = (
  options: InstituteRbacRouterOptions = {},
): Router => {
  const router = Router({ mergeParams: true });
  const controller = createInstituteRbacController(options.service ?? instituteRbacService);
  const auth = options.authMiddleware ?? requireInstituteAuth;
  const instituteContext = options.contextMiddleware ?? requireInstituteContext;
  const activeSubscription = options.subscriptionMiddleware ?? requireActiveSubscription;

  // Self authorization inspection (available to any active member in the institute)
  router.get('/me/authorization', auth, instituteContext, controller.getMyAuthorization);

  // Permission catalog (grouped by module) & role definitions
  router.get(
    '/permissions',
    auth,
    instituteContext,
    requireAnyInstitutePermission('roles.manage', 'members.manage'),
    controller.listPermissions,
  );
  router.get(
    '/roles',
    auth,
    instituteContext,
    requireAnyInstitutePermission('roles.manage', 'members.manage'),
    controller.listRoles,
  );
  router.get(
    '/roles/:roleId',
    auth,
    instituteContext,
    requireAnyInstitutePermission('roles.manage', 'members.manage'),
    controller.getRole,
  );

  // Role & role-permission mutations (require active subscription + roles.manage)
  router.post(
    '/roles',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('roles.manage'),
    controller.createRole,
  );
  router.patch(
    '/roles/:roleId',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('roles.manage'),
    controller.updateRole,
  );
  router.put(
    '/roles/:roleId/permissions',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('roles.manage'),
    controller.setRolePermissions,
  );
  router.post(
    '/roles/:roleId/archive',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('roles.manage'),
    controller.archiveRole,
  );

  // Member role assignments & effective permissions
  router.get('/members/:memberId/roles', auth, instituteContext, controller.getMemberRoles);
  router.get(
    '/members/:memberId/permissions',
    auth,
    instituteContext,
    controller.getMemberEffectivePermissions,
  );
  router.put(
    '/members/:memberId/roles',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('roles.manage'),
    controller.setMemberRoles,
  );
  router.post(
    '/members/:memberId/roles',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('roles.manage'),
    controller.assignMemberRole,
  );
  router.delete(
    '/members/:memberId/roles/:roleId',
    auth,
    instituteContext,
    activeSubscription,
    requireInstitutePermission('roles.manage'),
    controller.revokeMemberRole,
  );

  // Member branch access resolution & assignment
  router.get(
    '/members/:memberId/branches',
    auth,
    instituteContext,
    controller.getMemberBranchAccess,
  );
  router.put(
    '/members/:memberId/branches',
    auth,
    instituteContext,
    activeSubscription,
    requireAnyInstitutePermission('members.manage', 'branches.manage'),
    controller.setMemberBranchAccess,
  );

  return router;
};

export const instituteRbacRouter = createInstituteRbacRouter();
