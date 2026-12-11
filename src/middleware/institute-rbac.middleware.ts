import type { NextFunction, Request, Response } from 'express';
import { userDb } from '../config/db.js';
import type { InstituteContext, InstituteRbacContext } from '../shared/express.d.js';
import { AppError } from './error.middleware.js';

export type LoadInstituteAuthorizationFn = (
  accessToken: string,
  context: Pick<InstituteContext, 'instituteId' | 'memberId' | 'isOwner'>,
) => Promise<InstituteRbacContext>;

interface JoinedInstituteRoleRow {
  role_id: string;
  institute_roles: {
    id: string;
    name: string;
    system_key: string | null;
    status: string;
  } | null;
}

interface JoinedInstitutePermissionRow {
  institute_permissions: {
    key: string;
  } | null;
}

/**
 * Resolves an active institute member's active roles and additive effective permissions.
 * Institute ownership is independent of role assignments and grants all catalog permissions
 * (subject to subscription eligibility & entitlements enforced separately).
 */
export const loadInstituteAuthorization: LoadInstituteAuthorizationFn = async (
  accessToken,
  context,
) => {
  const db = userDb(accessToken);

  const { data: roleRows, error: roleError } = await db
    .from('institute_member_roles')
    .select('role_id, institute_roles (id, name, system_key, status)')
    .eq('institute_id', context.instituteId)
    .eq('member_id', context.memberId);

  if (roleError) {
    throw new AppError(403, 'INSTITUTE_ACCESS_DENIED', 'Unable to resolve institute roles');
  }

  const activeRoles = ((roleRows ?? []) as unknown as JoinedInstituteRoleRow[])
    .map((r) => r.institute_roles)
    .filter(
      (r): r is NonNullable<JoinedInstituteRoleRow['institute_roles']> =>
        r !== null && r.status === 'active',
    )
    .map((r) => ({ id: r.id, name: r.name, system_key: r.system_key }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (context.isOwner) {
    const { data: allPerms, error: permErr } = await db
      .from('institute_permissions')
      .select('key')
      .order('key', { ascending: true });

    if (permErr) {
      throw new AppError(403, 'INSTITUTE_ACCESS_DENIED', 'Unable to resolve owner permissions');
    }

    return {
      instituteId: context.instituteId,
      memberId: context.memberId,
      isOwner: true,
      roles: activeRoles,
      permissions: (allPerms ?? []).map((p) => p.key),
    };
  }

  if (activeRoles.length === 0) {
    return {
      instituteId: context.instituteId,
      memberId: context.memberId,
      isOwner: false,
      roles: [],
      permissions: [],
    };
  }

  const roleIds = activeRoles.map((r) => r.id);
  const { data: permRows, error: permError } = await db
    .from('institute_role_permissions')
    .select('institute_permissions (key)')
    .eq('institute_id', context.instituteId)
    .in('role_id', roleIds);

  if (permError) {
    throw new AppError(403, 'INSTITUTE_ACCESS_DENIED', 'Unable to resolve role permissions');
  }

  const permissionSet = new Set<string>();
  for (const row of (permRows ?? []) as unknown as JoinedInstitutePermissionRow[]) {
    if (row.institute_permissions?.key) {
      permissionSet.add(row.institute_permissions.key);
    }
  }

  return {
    instituteId: context.instituteId,
    memberId: context.memberId,
    isOwner: false,
    roles: activeRoles,
    permissions: [...permissionSet].sort(),
  };
};

export interface InstitutePermissionMiddlewareDeps {
  loadAuthorization?: LoadInstituteAuthorizationFn;
}

export const resolveRequestInstituteRbac = async (
  req: Request,
  loadAuthorization: LoadInstituteAuthorizationFn = loadInstituteAuthorization,
): Promise<InstituteRbacContext> => {
  const auth = req.instituteAuth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }

  const ctx = req.instituteContext;
  if (!ctx) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }

  if (
    !req.instituteRbac ||
    req.instituteRbac.instituteId !== ctx.instituteId ||
    req.instituteRbac.memberId !== ctx.memberId
  ) {
    req.instituteRbac = await loadAuthorization(auth.accessToken, ctx);
  }

  return req.instituteRbac;
};

export const createRequireInstitutePermission = (
  requiredPermissions: readonly string[],
  deps: InstitutePermissionMiddlewareDeps = {},
) => {
  const loadAuthz = deps.loadAuthorization ?? loadInstituteAuthorization;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const rbac = await resolveRequestInstituteRbac(req, loadAuthz);

    if (rbac.isOwner) {
      next();
      return;
    }

    const held = new Set(rbac.permissions);
    const missing = requiredPermissions.some((key) => !held.has(key));
    if (missing) {
      throw new AppError(
        403,
        'PERMISSION_DENIED',
        'You do not have permission to perform this operation',
      );
    }

    next();
  };
};

export const createRequireAnyInstitutePermission = (
  allowedPermissions: readonly string[],
  deps: InstitutePermissionMiddlewareDeps = {},
) => {
  const loadAuthz = deps.loadAuthorization ?? loadInstituteAuthorization;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const rbac = await resolveRequestInstituteRbac(req, loadAuthz);

    if (rbac.isOwner) {
      next();
      return;
    }

    const held = new Set(rbac.permissions);
    const hasOne = allowedPermissions.some((key) => held.has(key));
    if (!hasOne) {
      throw new AppError(
        403,
        'PERMISSION_DENIED',
        'You do not have permission to perform this operation',
      );
    }

    next();
  };
};

export const requireInstitutePermission = (...permissions: string[]) =>
  createRequireInstitutePermission(permissions);

export const requireAnyInstitutePermission = (...permissions: string[]) =>
  createRequireAnyInstitutePermission(permissions);
