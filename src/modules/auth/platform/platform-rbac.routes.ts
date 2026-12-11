import { type RequestHandler, Router } from 'express';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import {
  requireAnyPlatformPermission,
  requirePlatformPermission,
} from '../../../middleware/platform-rbac.middleware.js';
import { createPlatformAuthController } from './platform-auth.controller.js';
import {
  type PlatformAuthService,
  platformAuthService,
} from './platform-auth.service.js';

export interface PlatformRbacRouterOptions {
  service?: PlatformAuthService;
  authMiddleware?: RequestHandler;
}

export const createPlatformRbacRouter = (options: PlatformRbacRouterOptions = {}): Router => {
  const router = Router();
  const controller = createPlatformAuthController(options.service ?? platformAuthService);
  const auth = options.authMiddleware ?? requirePlatformAuth;

  router.use(auth);

  router.get(
    '/permissions',
    requireAnyPlatformPermission('platform.roles.manage', 'platform.auth.manage'),
    controller.listPermissions,
  );
  router.get(
    '/roles',
    requireAnyPlatformPermission('platform.roles.manage', 'platform.auth.manage'),
    controller.listRoles,
  );
  router.post('/roles', requirePlatformPermission('platform.roles.manage'), controller.createRole);
  router.patch(
    '/roles/:roleId',
    requirePlatformPermission('platform.roles.manage'),
    controller.updateRole,
  );
  router.put(
    '/roles/:roleId/permissions',
    requirePlatformPermission('platform.roles.manage'),
    controller.setRolePermissions,
  );

  router.post(
    '/accounts',
    requirePlatformPermission('platform.auth.manage'),
    controller.provisionAccount,
  );
  router.get(
    '/accounts/:authId/roles',
    requireAnyPlatformPermission('platform.auth.manage', 'platform.roles.manage'),
    controller.getAccountRoles,
  );
  router.put(
    '/accounts/:authId/roles',
    requireAnyPlatformPermission('platform.auth.manage', 'platform.roles.manage'),
    controller.setAccountRoles,
  );

  return router;
};

export const platformRbacRouter = createPlatformRbacRouter();
