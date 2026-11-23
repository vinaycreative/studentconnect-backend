import type { RequestHandler } from 'express';
import { AppError } from './error.middleware.js';
import type { UserRole } from '../shared/express.d.js';

interface MembershipRow {
  id: string;
  institute_id: string;
  branch_id: string | null;
  role: UserRole;
  status: string;
}

/**
 * Tenant resolution middleware:
 * Requires authenticated user (`req.auth.userId`).
 * Resolves active institute context from session or `x-institute-id` header.
 */
export function createTenantMiddleware(deps?: {
  fetchMemberships?: (userId: string, db: unknown) => Promise<MembershipRow[]>;
}): RequestHandler {
  return async (req, _res, next) => {
    if (!req.auth?.userId) {
      return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    }

    // If active institute already resolved from opaque session, proceed directly
    if (req.auth.instituteId) {
      return next();
    }

    const requestedInstituteId = req.header('x-institute-id')?.trim();

    try {
      let memberships: MembershipRow[];

      if (deps?.fetchMemberships) {
        memberships = await deps.fetchMemberships(req.auth.userId, req.auth.db);
      } else if (req.auth.db && typeof req.auth.db.from === 'function') {
        const { data, error } = await req.auth.db
          .from('institute_memberships')
          .select('id, institute_id, branch_id, role, status')
          .eq('user_id', req.auth.userId)
          .eq('status', 'active');

        if (error) {
          return next(new AppError(500, 'INTERNAL_ERROR', 'Failed to resolve tenant membership'));
        }
        memberships = (data ?? []) as MembershipRow[];
      } else {
        memberships = [];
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
