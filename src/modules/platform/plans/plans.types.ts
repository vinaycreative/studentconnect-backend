export type PlanStatus = 'active' | 'inactive' | 'archived';
export type PlanVersionStatus = 'draft' | 'published' | 'retired';
export type BillingInterval = 'monthly' | 'annual';
export type FeatureType = 'boolean' | 'limit';
export type EntitlementScope = 'owner' | 'institute';
export type FeatureStatus = 'active' | 'inactive' | 'archived';

export interface PlatformPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sort_order: number;
  status: PlanStatus;
  created_at: string;
  updated_at: string;
}

export interface PlatformFeature {
  id: string;
  key: string;
  name: string;
  description: string | null;
  feature_type: FeatureType;
  entitlement_scope: EntitlementScope;
  unit: string | null;
  status: FeatureStatus;
  created_at: string;
}

export interface PlatformPlanEntitlement {
  plan_version_id: string;
  feature_id: string;
  feature_key: string;
  feature_name: string;
  feature_type: FeatureType;
  entitlement_scope: EntitlementScope;
  unit: string | null;
  is_enabled: boolean;
  limit_value: number | null;
}

export interface PlatformPlanVersion {
  id: string;
  plan_id: string;
  version_number: number;
  billing_interval: BillingInterval;
  price: string;
  currency: string;
  trial_days: number;
  effective_from: string;
  status: PlanVersionStatus;
  created_by: string;
  created_at: string;
}

export interface PlatformPlanVersionWithEntitlements extends PlatformPlanVersion {
  entitlements: PlatformPlanEntitlement[];
}

export interface PlatformPlanDetail extends PlatformPlan {
  versions: PlatformPlanVersionWithEntitlements[];
}

export interface PublicPlanEntitlement {
  feature_key: string;
  feature_name: string;
  feature_type: FeatureType;
  entitlement_scope: EntitlementScope;
  unit: string | null;
  is_enabled: boolean;
  limit_value: number | null;
}

export interface PublicPlanVersion {
  id: string;
  version_number: number;
  plan_type: 'trial' | 'paid';
  billing_interval: BillingInterval | 'trial';
  price: string;
  currency: string;
  price_includes_gst: boolean;
  trial_days: number;
  effective_from: string;
  entitlements: PublicPlanEntitlement[];
}

export interface PublicPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sort_order: number;
  versions: PublicPlanVersion[];
}
