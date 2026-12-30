import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { subscriptionsService } from '../modules/platform/subscriptions/index.js';
import { AppError } from './error.middleware.js';

const uuidSchema = z.uuid('Invalid institute ID');

export type SubscriptionCheckFn = (instituteId: string) => Promise<boolean> | boolean;
export type FeatureCheckFn = (instituteId: string, featureKey: string) => Promise<boolean> | boolean;

const resolveInstituteIdForSubscription = (req: Request): string => {
  const fromContext = req.instituteContext?.instituteId;
  const fromParam =
    typeof req.params.instituteId === 'string' && req.params.instituteId.trim()
      ? req.params.instituteId.trim()
      : undefined;
  const fromHeader = req.header('x-institute-id')?.trim() || undefined;

  if (fromParam && fromHeader && fromParam !== fromHeader) {
    throw new AppError(
      400,
      'CONFLICTING_INSTITUTE_CONTEXT',
      'Route instituteId and X-Institute-Id header do not match',
    );
  }

  const candidate = fromContext ?? fromParam ?? fromHeader ?? req.instituteAuth?.instituteId;
  if (!candidate) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }

  const parsed = uuidSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid institute ID');
  }

  if (req.instituteAuth?.instituteId && req.instituteAuth.instituteId !== parsed.data) {
    throw new AppError(
      403,
      'CROSS_TENANT_ACCESS_DENIED',
      'Access token is scoped to a different institute',
    );
  }

  return parsed.data;
};

/**
 * Resolves subscription access through the institute's primary owner authentication
 * account (never the currently logged-in member's personal subscription) and restricts
 * paid business operations when unsubscribed, expired, or cancelled.
 */
const defaultHasActiveSubscription: SubscriptionCheckFn = async (instituteId: string) =>
  subscriptionsService.hasActiveSubscriptionForInstitute(instituteId);

const defaultHasFeatureEntitlement: FeatureCheckFn = async (
  instituteId: string,
  featureKey: string,
) => {
  await subscriptionsService.assertInstituteFeatureEnabled(instituteId, featureKey);
  return true;
};

export const createSubscriptionMiddleware = (
  hasActiveSubscription?: SubscriptionCheckFn,
) => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const instituteId = resolveInstituteIdForSubscription(req);

    if (hasActiveSubscription) {
      const active = await hasActiveSubscription(instituteId);
      if (!active) {
        throw new AppError(
          403,
          'SUBSCRIPTION_REQUIRED',
          'An active subscription is required to perform this business operation',
        );
      }
      req.subscriptionContext = {
        instituteId,
        subscriptionStatus: 'active',
        subscriptionId: null,
        accessMode: 'full',
      };
      next();
      return;
    }

    const snapshot = await subscriptionsService.resolveEffectiveForInstitute(instituteId);
    if (!snapshot || !snapshot.business_operations_enabled) {
      if (snapshot?.access_mode === 'read_only') {
        throw new AppError(
          403,
          'SUBSCRIPTION_READ_ONLY',
          'Your owner subscription has expired; the workspace is in read-only mode until renewed',
        );
      }
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active subscription is required to perform this business operation',
      );
    }

    req.subscriptionContext = {
      instituteId,
      subscriptionStatus: snapshot.subscription_status,
      subscriptionId: snapshot.subscription?.id ?? null,
      accessMode: snapshot.access_mode,
    };

    next();
  };
};

/**
 * Allows authorized read-only access for expired/ended subscriptions while still
 * rejecting unsubscribed or deactivated institutes.
 */
export const createReadAccessSubscriptionMiddleware = () => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const instituteId = resolveInstituteIdForSubscription(req);
    const snapshot = await subscriptionsService.resolveEffectiveForInstitute(instituteId);
    if (!snapshot || snapshot.access_mode === 'denied') {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active or expired subscription is required to access this workspace',
      );
    }

    req.subscriptionContext = {
      instituteId,
      subscriptionStatus: snapshot.subscription_status,
      subscriptionId: snapshot.subscription?.id ?? null,
      accessMode: snapshot.access_mode,
    };

    next();
  };
};

export const createFeatureEntitlementMiddleware = (
  featureKey: string,
  checkFeature: FeatureCheckFn = defaultHasFeatureEntitlement,
) => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const instituteId = resolveInstituteIdForSubscription(req);

    if (checkFeature !== defaultHasFeatureEntitlement) {
      const ok = await defaultHasActiveSubscription(instituteId);
      if (!ok) {
        throw new AppError(
          403,
          'SUBSCRIPTION_REQUIRED',
          'An active subscription is required to perform this business operation',
        );
      }
      const allowed = await checkFeature(instituteId, featureKey);
      if (!allowed) {
        throw new AppError(
          403,
          'ENTITLEMENT_DISABLED',
          `Your active subscription does not include ${featureKey}`,
        );
      }
      next();
      return;
    }

    await checkFeature(instituteId, featureKey);
    next();
  };
};

export const requireActiveSubscription = createSubscriptionMiddleware();
export const requireReadOnlyOrActiveSubscription = createReadAccessSubscriptionMiddleware();
export const requireFeatureEntitlement = (featureKey: string) =>
  createFeatureEntitlementMiddleware(featureKey);
