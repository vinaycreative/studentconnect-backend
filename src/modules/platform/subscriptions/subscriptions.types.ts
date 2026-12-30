import type {
  BillingInterval,
  EntitlementScope,
  FeatureType,
} from '../plans/plans.types.js';

export type SubscriptionStatus =
  | 'scheduled'
  | 'trial'
  | 'active'
  | 'past_due'
  | 'expired'
  | 'cancelled'
  | 'superseded';

export type EntitlementSource = 'plan' | 'override' | 'default_disabled';

export type SubscriptionAccessMode = 'full' | 'read_only' | 'denied';

export type SubscriptionType = 'trial' | 'paid';

export interface PlatformSubscription {
  id: string;
  owner_auth_id: string;
  plan_version_id: string;
  previous_subscription_id: string | null;
  subscription_code: string;
  subscription_type: SubscriptionType;
  is_trial: boolean;
  agreed_price: string;
  currency: string;
  billing_interval: BillingInterval;
  starts_at: string;
  ends_at: string;
  remaining_days: number;
  trial_ends_at: string | null;
  grace_ends_at: string | null;
  cancelled_at: string | null;
  auto_renew: boolean;
  status: SubscriptionStatus;
  effective_status: SubscriptionStatus;
  cancellation_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  plan?: {
    id: string;
    code: string;
    name: string;
    version_number: number;
  };
}

export interface PlatformSubscriptionOverride {
  subscription_id: string;
  owner_auth_id: string;
  feature_id: string;
  feature_key?: string;
  feature_name?: string;
  feature_type?: FeatureType;
  entitlement_scope?: EntitlementScope;
  unit?: string | null;
  is_enabled: boolean;
  limit_value: number | null;
  reason: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EffectiveEntitlement {
  feature_id: string;
  feature_key: string;
  feature_name: string;
  feature_type: FeatureType;
  entitlement_scope: EntitlementScope;
  unit: string | null;
  is_enabled: boolean;
  limit_value: number | null;
  unlimited: boolean;
  source: EntitlementSource;
}

export interface ResourceUsageMetric {
  feature_key: string;
  feature_name: string;
  entitlement_scope: EntitlementScope;
  unit: string | null;
  is_enabled: boolean;
  used: number | null;
  limit_value: number | null;
  remaining: number | null;
  unlimited: boolean;
  exceeded: boolean;
  tracked: boolean;
  source: EntitlementSource;
}

export interface InstituteUsageBreakdown {
  institute_id: string;
  code: string;
  name: string;
  status: string;
  limits: ResourceUsageMetric[];
}

export interface OwnerUsageReport {
  owner_auth_id: string;
  subscription_status: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  access_mode?: SubscriptionAccessMode;
  owner_limits: ResourceUsageMetric[];
  institutes: InstituteUsageBreakdown[];
}

export interface OwnerSubscriptionOverview {
  owner_auth_id: string;
  subscription_status: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  access_mode: SubscriptionAccessMode;
  current_subscription: PlatformSubscription | null;
  upcoming_subscriptions: PlatformSubscription[];
  latest_subscription: PlatformSubscription | null;
  overrides: PlatformSubscriptionOverride[];
  entitlements: EffectiveEntitlement[];
  usage: OwnerUsageReport;
}

export interface PlatformSubscriptionDetail {
  subscription: PlatformSubscription;
  overrides: PlatformSubscriptionOverride[];
  effective_entitlements: EffectiveEntitlement[];
}

export interface InstituteEntitlementSnapshot {
  institute_id: string;
  institute_status: string;
  subscription_status: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  access_mode: SubscriptionAccessMode;
  is_effective: boolean;
  business_operations_enabled: boolean;
  subscription: {
    id: string;
    billing_interval: BillingInterval;
    starts_at: string;
    ends_at: string;
    status: string;
    plan: {
      code: string;
      name: string;
    };
  } | null;
  entitlements: EffectiveEntitlement[];
  usage: ResourceUsageMetric[];
}

export interface LifecycleSyncResult {
  expired_count: number;
  activated_count: number;
}
