import type { RequestHandler } from 'express';
import {
  type RequireBranchAccessOptions,
  requireBranchAccess,
} from './branch-access.middleware.js';
import { requireInstituteAuth } from './institute-auth.middleware.js';
import { requireInstituteContext } from './institute-context.middleware.js';
import {
  requireAnyInstitutePermission,
  requireInstitutePermission,
} from './institute-rbac.middleware.js';
import {
  requireActiveSubscription,
  requireFeatureEntitlement,
} from './subscription.middleware.js';

export interface InstituteAuthorizationOptions {
  /** Enforce active owner subscription (default: true). */
  requireSubscription?: boolean;
  /** Optional feature entitlement key required for this operation. */
  feature?: string;
  /** Require ALL specified permissions (AND semantics). */
  permissions?: readonly string[];
  /** Require AT LEAST ONE of the specified permissions (OR semantics). */
  anyPermission?: readonly string[];
  /** Enforce branch authorization when configured (`true` uses default options). */
  branch?: boolean | RequireBranchAccessOptions;
}

/**
 * Composes standard Institute authorization enforcement in canonical request order:
 * 1. Authentication (`requireInstituteAuth`)
 * 2. Active membership & tenant isolation (`requireInstituteContext`)
 * 3. Subscription eligibility (`requireActiveSubscription`)
 * 4. Feature entitlement (`requireFeatureEntitlement`), when specified
 * 5. Member permissions (`requireInstitutePermission` / `requireAnyInstitutePermission`)
 * 6. Branch access (`requireBranchAccess`), when specified
 */
export const requireInstituteAuthorization = (
  options: InstituteAuthorizationOptions = {},
): RequestHandler[] => {
  const handlers: RequestHandler[] = [requireInstituteAuth, requireInstituteContext];

  if (options.requireSubscription !== false) {
    handlers.push(requireActiveSubscription);
  }

  if (options.feature) {
    handlers.push(requireFeatureEntitlement(options.feature));
  }

  if (options.permissions && options.permissions.length > 0) {
    handlers.push(requireInstitutePermission(...options.permissions));
  }

  if (options.anyPermission && options.anyPermission.length > 0) {
    handlers.push(requireAnyInstitutePermission(...options.anyPermission));
  }

  if (options.branch) {
    handlers.push(
      requireBranchAccess(typeof options.branch === 'object' ? options.branch : {}),
    );
  }

  return handlers;
};
