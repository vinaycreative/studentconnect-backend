import type { RequestHandler } from 'express';
import { AppError } from './errors.js';
import type { UserRole } from './express.d.js';

interface MembershipRow {
  id: string;
  institute_id: string;
  branch_id: string | null;
  role: UserRole;
  status: string;
}

/**
 * Tenant resolution middleware:
 * Requires `requireAuth` to have run prior to this middleware.
 * Verifies that the authenticated user is an active member of the requested institute.
 */
export function createTenantMiddleware(deps?: {
  fetchMemberships?: (userId: string, db: unknown) => Promise<MembershipRow[]>;
}): RequestHandler {
  return async (req, _res, next) => {
    if (!req.auth?.userId || !req.auth.db) {
      return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    }

    const requestedInstituteId = req.header('x-institute-id')?.trim();

    try {
      let memberships: MembershipRow[];

      if (deps?.fetchMemberships) {
        memberships = await deps.fetchMemberships(req.auth.userId, req.auth.db);
      } else {
        const { data, error } = await req.auth.db
          .from('institute_memberships')
          .select('id, institute_id, branch_id, role, status')
          .eq('user_id', req.auth.userId)
          .eq('status', 'active');

        if (error) {
          return next(new AppError(500, 'INTERNAL_ERROR', 'Failed to resolve tenant membership'));
        }
        memberships = (data ?? []) as MembershipRow[];
      }

      if (memberships.length === 0) {
        return next(new AppError(403, 'NO_TENANT_MEMBERSHIP', 'User does not belong to any institute'));
      }

      let activeMembership: MembershipRow | undefined;

      if (requestedInstituteId) {
        activeMembership = memberships.find((m) => m.institute_id === requestedInstituteId);
        if (!activeMembership) {
          return next(new AppError(403, 'FORBIDDEN', 'Access denied to this institute'));
        }
      } else if (memberships.length === 1) {
        // Unambiguous single membership auto-select
        activeMembership = memberships[0];
      } else {
        return next(
          new AppError(400, 'TENANT_HEADER_REQUIRED', 'Please specify x-institute-id header for multi-institute user'),
        );
      }

      if (!activeMembership) {
        return next(
          new AppError(400, 'TENANT_HEADER_REQUIRED', 'Please specify x-institute-id header for multi-institute user'),
        );
      }

      // Attach resolved tenant context
      req.auth.instituteId = activeMembership.institute_id;
      req.auth.branchId = activeMembership.branch_id;
      req.auth.role = activeMembership.role;
      req.auth.membershipId = activeMembership.id;

      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireTenant = createTenantMiddleware();

/**
 * Role-Based Access Control middleware:
 * Requires `requireTenant` to have run prior to this middleware.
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
