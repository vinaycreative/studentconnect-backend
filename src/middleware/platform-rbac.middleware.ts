import type { NextFunction, Request, Response } from 'express';
import { userDb } from '../config/db.js';
import type { PlatformRbacContext } from '../shared/express.d.js';
import { AppError } from './error.middleware.js';

export type LoadPlatformAuthorizationFn = (
  accessToken: string,
  authId: string,
) => Promise<PlatformRbacContext>;

interface JoinedRoleRow {
  role_id: string;
  platform_roles: {
    id: string;
    name: string;
    system_key: string | null;
    status: string;
  } | null;
}

interface JoinedPermissionRow {
  platform_permissions: {
    key: string;
  } | null;
}

export const loadPlatformAuthorization: LoadPlatformAuthorizationFn = async (
  accessToken,
  authId,
) => {
  const db = userDb(accessToken);

  const { data: roleRows, error: roleError } = await db
    .from('platform_auth_roles')
    .select('role_id, platform_roles (id, name, system_key, status)')
    .eq('auth_id', authId);

  if (roleError) {
    throw new AppError(403, 'PLATFORM_ACCESS_DENIED', 'Unable to resolve platform roles');
  }

  const activeRoles = ((roleRows ?? []) as unknown as JoinedRoleRow[])
    .map((r) => r.platform_roles)
    .filter((r): r is NonNullable<JoinedRoleRow['platform_roles']> => r !== null && r.status === 'active')
    .map((r) => ({ id: r.id, name: r.name, system_key: r.system_key }));

  if (activeRoles.length === 0) {
    return { roles: [], permissions: [] };
  }

  const roleIds = activeRoles.map((r) => r.id);
  const { data: permRows, error: permError } = await db
    .from('platform_role_permissions')
    .select('platform_permissions (key)')
    .in('role_id', roleIds);

  if (permError) {
    throw new AppError(403, 'PLATFORM_ACCESS_DENIED', 'Unable to resolve platform permissions');
  }

  const permissionSet = new Set<string>();
  for (const row of (permRows ?? []) as unknown as JoinedPermissionRow[]) {
    if (row.platform_permissions?.key) {
      permissionSet.add(row.platform_permissions.key);
    }
  }

  return {
    roles: activeRoles.sort((a, b) => a.name.localeCompare(b.name)),
    permissions: [...permissionSet].sort(),
  };
};

export interface PlatformPermissionMiddlewareDeps {
  loadAuthorization?: LoadPlatformAuthorizationFn;
}

const resolveRequestRbac = async (
  req: Request,
  loadAuthorization: LoadPlatformAuthorizationFn,
): Promise<PlatformRbacContext> => {
  const auth = req.platformAuth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }

  if (!req.platformRbac) {
    req.platformRbac = await loadAuthorization(auth.accessToken, auth.authId);
  }
  return req.platformRbac;
};

export const createRequirePlatformPermission = (
  requiredPermissions: readonly string[],
  deps: PlatformPermissionMiddlewareDeps = {},
) => {
  const loadAuthz = deps.loadAuthorization ?? loadPlatformAuthorization;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const rbac = await resolveRequestRbac(req, loadAuthz);
    const held = new Set(rbac.permissions);
    const missing = requiredPermissions.some((key) => !held.has(key));

    if (missing) {
      throw new AppError(
        403,
        'PLATFORM_PERMISSION_DENIED',
        'You do not have permission to perform this platform operation',
      );
    }

    next();
  };
};

export const createRequireAnyPlatformPermission = (
  allowedPermissions: readonly string[],
  deps: PlatformPermissionMiddlewareDeps = {},
) => {
  const loadAuthz = deps.loadAuthorization ?? loadPlatformAuthorization;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const rbac = await resolveRequestRbac(req, loadAuthz);
    const held = new Set(rbac.permissions);
    const hasOne = allowedPermissions.some((key) => held.has(key));

    if (!hasOne) {
      throw new AppError(
        403,
        'PLATFORM_PERMISSION_DENIED',
        'You do not have permission to perform this platform operation',
      );
    }

    next();
  };
};

export const requirePlatformPermission = (...permissions: string[]) =>
  createRequirePlatformPermission(permissions);

export const requireAnyPlatformPermission = (...permissions: string[]) =>
  createRequireAnyPlatformPermission(permissions);
