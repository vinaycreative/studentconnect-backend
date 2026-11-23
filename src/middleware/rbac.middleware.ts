import type { RequestHandler } from 'express';
import { AppError } from './error.middleware.js';
import type { UserRole } from '../shared/express.d.js';

/**
 * Role-Based Access Control middleware:
 * Requires tenant context to be resolved prior to this middleware.
 */
export function requireRole(allowedRoles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth?.instituteId || !req.auth.role) {
      return next(new AppError(400, 'TENANT_CONTEXT_MISSING', 'Tenant context required before role check'));
    }

    if (!allowedRoles.includes(req.auth.role)) {
      return next(new AppError(403, 'INSUFFICIENT_PERMISSIONS', 'Insufficient permissions for this action'));
    }

    next();
  };
}

/**
 * Platform Super Admin guard middleware:
 * Ensures the authenticated user is a platform administrator.
 */
export const requireSuperAdmin: RequestHandler = (req, _res, next) => {
  if (!req.auth?.userId) {
    return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
  }

  if (!req.auth.isSuperAdmin) {
    return next(new AppError(403, 'SUPER_ADMIN_REQUIRED', 'StudentConnect platform Super Admin access required'));
  }

  next();
};

/**
 * Granular Permission guard middleware:
 * Checks if the user holds a specific permission key, or is an admin / super admin.
 */
export function requirePermission(permissionKey: string): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth?.userId) {
      return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    }

    if (req.auth.isSuperAdmin) {
      return next();
    }

    if (req.auth.role === 'institute_admin' || req.auth.role === 'INSTITUTE_ADMIN') {
      return next();
    }

    if (req.auth.permissions?.includes(permissionKey)) {
      return next();
    }

    return next(
      new AppError(403, 'INSUFFICIENT_PERMISSIONS', `Permission '${permissionKey}' is required for this action`),
    );
  };
}
