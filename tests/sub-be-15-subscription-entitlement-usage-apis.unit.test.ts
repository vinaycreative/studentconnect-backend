import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeRemainingDays,
  deriveEffectiveStatus,
  deriveSubscriptionAccessMode,
  deriveSubscriptionType,
} from '../src/modules/platform/subscriptions/subscriptions.repository.js';
import * as repo from '../src/modules/platform/subscriptions/subscriptions.repository.js';
import { createSubscriptionsService } from '../src/modules/platform/subscriptions/subscriptions.service.js';
import type { OwnerSubscriptionOverview } from '../src/modules/platform/subscriptions/subscriptions.types.js';

const OWNER_ID = '01950000-0000-7000-8000-000000000001';
const SUB_ID = '01950000-0000-7000-8000-000000000099';

describe('SUB-BE-15 subscription entitlement & usage APIs (unit)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('distinguishes trial from paid subscriptions unambiguously even when effective_status is active', () => {
    expect(deriveSubscriptionType('trial', 'trial', null)).toBe('trial');
    expect(deriveSubscriptionType('active', 'trial', null)).toBe('trial');
    expect(deriveSubscriptionType('expired', 'trial', '2026-12-01T00:00:00Z')).toBe('trial');
    expect(deriveSubscriptionType('expired', null, '2026-12-01T00:00:00Z')).toBe('trial');

    expect(deriveSubscriptionType('active', 'starter', null)).toBe('paid');
    expect(deriveSubscriptionType('active', 'growth', null)).toBe('paid');
    expect(deriveSubscriptionType('active', 'professional', null)).toBe('paid');
    expect(deriveSubscriptionType('scheduled', 'starter', null)).toBe('paid');
    expect(deriveSubscriptionType('cancelled', 'growth', null)).toBe('paid');
  });

  it('computes remaining_days accurately without negative values', () => {
    const now = Date.parse('2026-12-30T12:00:00.000Z');
    expect(computeRemainingDays('2027-01-29T12:00:00.000Z', now)).toBe(30);
    expect(computeRemainingDays('2026-12-30T12:00:01.000Z', now)).toBe(1);
    expect(computeRemainingDays('2026-12-30T12:00:00.000Z', now)).toBe(0);
    expect(computeRemainingDays('2026-12-01T00:00:00.000Z', now)).toBe(0);
    expect(computeRemainingDays('invalid-date', now)).toBe(0);
  });

  it('derives effective_status accurately across lifecycle boundaries', () => {
    const now = Date.parse('2026-12-30T12:00:00.000Z');
    expect(deriveEffectiveStatus('trial', '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z', now)).toBe('active');
    expect(deriveEffectiveStatus('trial', '2026-11-30T00:00:00Z', '2026-12-30T12:00:00Z', now)).toBe('expired');
    expect(deriveEffectiveStatus('scheduled', '2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z', now)).toBe('scheduled');
    expect(deriveEffectiveStatus('scheduled', '2026-12-30T12:00:00Z', '2027-12-30T12:00:00Z', now)).toBe('active');
    expect(deriveEffectiveStatus('cancelled', '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z', now)).toBe('cancelled');
  });

  it('includes consistent access_mode on getOwnerEntitlements and getOwnerUsage', async () => {
    const overview: OwnerSubscriptionOverview = {
      owner_auth_id: OWNER_ID,
      subscription_status: 'expired',
      access_mode: 'read_only',
      current_subscription: null,
      upcoming_subscriptions: [],
      latest_subscription: {
        id: SUB_ID,
        owner_auth_id: OWNER_ID,
        plan_version_id: '01950000-0000-7000-8000-000000000010',
        previous_subscription_id: null,
        subscription_code: 'SUB-001',
        subscription_type: 'trial',
        is_trial: true,
        agreed_price: '0.00',
        currency: 'INR',
        billing_interval: 'annual',
        starts_at: '2026-11-30T00:00:00Z',
        ends_at: '2026-12-30T00:00:00Z',
        remaining_days: 0,
        trial_ends_at: '2026-12-30T00:00:00Z',
        grace_ends_at: null,
        cancelled_at: null,
        auto_renew: false,
        status: 'trial',
        effective_status: 'expired',
        cancellation_reason: null,
        created_by: null,
        created_at: '2026-11-30T00:00:00Z',
        updated_at: '2026-11-30T00:00:00Z',
      },
      overrides: [],
      entitlements: [],
      usage: {
        owner_auth_id: OWNER_ID,
        subscription_status: 'expired',
        access_mode: 'read_only',
        owner_limits: [],
        institutes: [],
      },
    };

    vi.spyOn(repo, 'getOwnerOverviewForOwner').mockResolvedValue(overview);
    const service = createSubscriptionsService();

    const ent = await service.getOwnerEntitlements('token', OWNER_ID);
    expect(ent.access_mode).toBe('read_only');
    expect(ent.subscription_status).toBe('expired');
    expect(ent.subscription_id).toBeNull();

    const usage = await service.getOwnerUsage('token', OWNER_ID);
    expect(usage.access_mode).toBe('read_only');
    expect(usage.subscription_status).toBe('expired');
  });

  it('keeps access_mode derivation aligned with SUB-BE-12/13/14', () => {
    expect(deriveSubscriptionAccessMode({ businessOperationsEnabled: true, instituteStatus: 'active', subscriptionStatus: 'active' })).toBe('full');
    expect(deriveSubscriptionAccessMode({ businessOperationsEnabled: false, instituteStatus: 'active', subscriptionStatus: 'expired' })).toBe('read_only');
    expect(deriveSubscriptionAccessMode({ businessOperationsEnabled: false, instituteStatus: 'active', subscriptionStatus: 'cancelled' })).toBe('read_only');
    expect(deriveSubscriptionAccessMode({ businessOperationsEnabled: false, instituteStatus: 'active', subscriptionStatus: 'unsubscribed' })).toBe('denied');
  });
});
