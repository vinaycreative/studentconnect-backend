import type { NextFunction, Request, Response } from 'express';
import { AppError } from './error.middleware.js';

export type SubscriptionCheckFn = (instituteId: string) => Promise<boolean> | boolean;

/**
 * Default backend gate until platform_subscriptions & entitlements (07-platform.md) exist.
 * Restricts real business operations for unsubscribed institutes while keeping dashboard/setup accessible.
 */
const defaultHasActiveSubscription: SubscriptionCheckFn = () => false;

export const createSubscriptionMiddleware = (
  hasActiveSubscription: SubscriptionCheckFn = defaultHasActiveSubscription,
) => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const instituteId =
      (typeof req.params.instituteId === 'string' && req.params.instituteId) ||
      req.instituteAuth?.instituteId;

    if (!instituteId) {
      throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
    }

    const active = await hasActiveSubscription(instituteId);
    if (!active) {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active subscription is required to perform this business operation',
      );
    }

    next();
  };
};

export const requireActiveSubscription = createSubscriptionMiddleware();
