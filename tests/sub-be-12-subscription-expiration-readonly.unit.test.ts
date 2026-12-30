import type { NextFunction, Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createReadAccessSubscriptionMiddleware,
  createSubscriptionMiddleware,
} from '../src/middleware/subscription.middleware.js';
import { deriveSubscriptionAccessMode } from '../src/modules/platform/subscriptions/subscriptions.repository.js';
import { subscriptionsService } from '../src/modules/platform/subscriptions/index.js';
import type { InstituteEntitlementSnapshot } from '../src/modules/platform/subscriptions/subscriptions.types.js';

const INST_ID = '01950000-0000-7000-8000-000000000010';

const makeReq = () =>
  ({
    params: { instituteId: INST_ID },
    header: () => undefined,
    instituteContext: { instituteId: INST_ID },
  }) as unknown as Request;

const makeSnapshot = (
  overrides: Partial<InstituteEntitlementSnapshot>,
): InstituteEntitlementSnapshot => ({
  institute_id: INST_ID,
  institute_status: 'active',
  subscription_status: 'active',
  access_mode: 'full',
  is_effective: true,
  business_operations_enabled: true,
  subscription: null,
  entitlements: [],
  usage: [],
  ...overrides,
});

describe('SUB-BE-12 subscription expiration and read-only access (unit)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('derives access_mode accurately across all subscription and institute states', () => {
    expect(
      deriveSubscriptionAccessMode({
        businessOperationsEnabled: true,
        instituteStatus: 'active',
        subscriptionStatus: 'active',
      }),
    ).toBe('full');

    expect(
      deriveSubscriptionAccessMode({
        businessOperationsEnabled: false,
        instituteStatus: 'active',
        subscriptionStatus: 'expired',
      }),
    ).toBe('read_only');

    expect(
      deriveSubscriptionAccessMode({
        businessOperationsEnabled: false,
        instituteStatus: 'active',
        subscriptionStatus: 'cancelled',
      }),
    ).toBe('read_only');

    expect(
      deriveSubscriptionAccessMode({
        businessOperationsEnabled: false,
        instituteStatus: 'active',
        subscriptionStatus: 'unsubscribed',
      }),
    ).toBe('denied');

    expect(
      deriveSubscriptionAccessMode({
        businessOperationsEnabled: false,
        instituteStatus: 'deactivated',
        subscriptionStatus: 'expired',
      }),
    ).toBe('denied');
  });

  it('throws SUBSCRIPTION_READ_ONLY for expired mutations and SUBSCRIPTION_REQUIRED for unsubscribed mutations', async () => {
    const mw = createSubscriptionMiddleware();
    const next = vi.fn() as unknown as NextFunction;

    // Active -> full access
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot({ access_mode: 'full', business_operations_enabled: true }),
    );
    const activeReq = makeReq();
    await mw(activeReq, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(activeReq.subscriptionContext?.accessMode).toBe('full');

    // Expired -> 403 SUBSCRIPTION_READ_ONLY
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot({
        subscription_status: 'expired',
        access_mode: 'read_only',
        is_effective: false,
        business_operations_enabled: false,
      }),
    );
    await expect(mw(makeReq(), {} as Response, next)).rejects.toMatchObject({
      status: 403,
      code: 'SUBSCRIPTION_READ_ONLY',
    });

    // Unsubscribed -> 403 SUBSCRIPTION_REQUIRED
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot({
        subscription_status: 'unsubscribed',
        access_mode: 'denied',
        is_effective: false,
        business_operations_enabled: false,
      }),
    );
    await expect(mw(makeReq(), {} as Response, next)).rejects.toMatchObject({
      status: 403,
      code: 'SUBSCRIPTION_REQUIRED',
    });
  });

  it('allows read-only access on expired subscriptions while denying unsubscribed or deactivated institutes', async () => {
    const readMw = createReadAccessSubscriptionMiddleware();
    const next = vi.fn() as unknown as NextFunction;

    // Expired -> allowed with accessMode = 'read_only'
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot({
        subscription_status: 'expired',
        access_mode: 'read_only',
        is_effective: false,
        business_operations_enabled: false,
      }),
    );
    const expiredReq = makeReq();
    await readMw(expiredReq, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(expiredReq.subscriptionContext?.accessMode).toBe('read_only');

    // Unsubscribed -> denied 403 SUBSCRIPTION_REQUIRED
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot({
        subscription_status: 'unsubscribed',
        access_mode: 'denied',
        is_effective: false,
        business_operations_enabled: false,
      }),
    );
    await expect(readMw(makeReq(), {} as Response, next)).rejects.toMatchObject({
      status: 403,
      code: 'SUBSCRIPTION_REQUIRED',
    });
  });
});
