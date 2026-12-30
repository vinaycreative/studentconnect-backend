import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Database } from '../../../types/supabase.js';
import type {
  BillingInterval,
  EntitlementScope,
  FeatureStatus,
  FeatureType,
  PlanStatus,
  PlanVersionStatus,
  PlatformFeature,
  PlatformPlan,
  PlatformPlanDetail,
  PlatformPlanEntitlement,
  PlatformPlanVersion,
  PlatformPlanVersionWithEntitlements,
  PublicPlan,
  PublicPlanEntitlement,
} from './plans.types.js';

type PlanRow = Database['public']['Tables']['platform_plans']['Row'];
type VersionRow = Database['public']['Tables']['platform_plan_versions']['Row'];
type FeatureRow = Database['public']['Tables']['platform_features']['Row'];

interface JoinedEntitlementRow {
  plan_version_id: string;
  feature_id: string;
  is_enabled: boolean;
  limit_value: number | null;
  platform_features: {
    key: string;
    name: string;
    feature_type: string;
    entitlement_scope: string;
    unit: string | null;
    status: string;
  } | null;
}

const PLAN_FIELDS = 'id, code, name, description, sort_order, status, created_at, updated_at';
const VERSION_FIELDS =
  'id, plan_id, version_number, billing_interval, price, currency, trial_days, effective_from, status, created_by, created_at';
const FEATURE_FIELDS =
  'id, key, name, description, feature_type, entitlement_scope, unit, status, created_at';

const toPlan = (row: PlanRow): PlatformPlan => ({
  id: row.id,
  code: row.code,
  name: row.name,
  description: row.description,
  sort_order: row.sort_order,
  status: row.status as PlanStatus,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const toVersion = (row: VersionRow): PlatformPlanVersion => ({
  id: row.id,
  plan_id: row.plan_id,
  version_number: row.version_number,
  billing_interval: row.billing_interval as BillingInterval,
  price: Number(row.price).toFixed(2),
  currency: row.currency,
  trial_days: row.trial_days,
  effective_from: row.effective_from,
  status: row.status as PlanVersionStatus,
  created_by: row.created_by,
  created_at: row.created_at,
});

const toFeature = (row: FeatureRow): PlatformFeature => ({
  id: row.id,
  key: row.key,
  name: row.name,
  description: row.description,
  feature_type: row.feature_type as FeatureType,
  entitlement_scope: row.entitlement_scope as EntitlementScope,
  unit: row.unit,
  status: row.status as FeatureStatus,
  created_at: row.created_at,
});

const mapPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';
  if (error.code === '23505') {
    if (msg.includes('uq_platform_plans_code')) {
      throw new AppError(409, 'PLAN_CODE_TAKEN', 'A plan with this code already exists');
    }
    if (msg.includes('uq_platform_features_key')) {
      throw new AppError(409, 'FEATURE_KEY_TAKEN', 'A feature with this key already exists');
    }
    throw new AppError(409, 'RESOURCE_CONFLICT', 'A conflicting plan or version already exists');
  }
  if (error.code === 'P0002') {
    throw new AppError(404, 'NOT_FOUND', 'Requested plan or version was not found');
  }
  if (error.code === '23503') {
    throw new AppError(400, 'INVALID_FEATURE_REFERENCE', 'Referenced feature does not exist or is archived');
  }
  if (error.code === '23514' || error.code === '22023') {
    if (msg.includes('BOOLEAN_FEATURE_LIMIT_MUST_BE_NULL')) {
      throw new AppError(400, 'INVALID_ENTITLEMENT', 'Boolean features must have a null limit_value');
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid plan, feature, or entitlement configuration');
  }
  if (error.code === '42501') {
    if (msg.includes('PUBLISHED_VERSION_IMMUTABLE') || msg.includes('RETIRED_VERSION_IMMUTABLE')) {
      throw new AppError(409, 'VERSION_IMMUTABLE', 'Published or retired plan versions cannot be modified');
    }
    if (msg.includes('PUBLISHED_ENTITLEMENTS_IMMUTABLE')) {
      throw new AppError(
        409,
        'ENTITLEMENTS_IMMUTABLE',
        'Published or retired plan version entitlements cannot be modified',
      );
    }
    if (msg.includes('PLAN_ARCHIVED')) {
      throw new AppError(409, 'PLAN_ARCHIVED', 'Cannot create or publish versions on an archived plan');
    }
    if (msg.includes('VERSION_NOT_DRAFT')) {
      throw new AppError(409, 'VERSION_NOT_DRAFT', 'Only draft plan versions can be published');
    }
    if (msg.includes('FEATURE_CONTRACT_IMMUTABLE')) {
      throw new AppError(409, 'FEATURE_CONTRACT_IMMUTABLE', 'Feature key and feature_type cannot be changed');
    }
    if (msg.includes('PLATFORM_PERMISSION_DENIED')) {
      throw new AppError(403, 'PLATFORM_PERMISSION_DENIED', 'Insufficient platform permissions');
    }
  }
  throw error;
};

const fetchEntitlementsByVersionIds = async (
  db: ReturnType<typeof userDb> | ReturnType<typeof adminDb>,
  versionIds: string[],
): Promise<Map<string, PlatformPlanEntitlement[]>> => {
  const map = new Map<string, PlatformPlanEntitlement[]>();
  if (versionIds.length === 0) return map;

  const { data, error } = await db
    .from('platform_plan_entitlements')
    .select(
      'plan_version_id, feature_id, is_enabled, limit_value, platform_features (key, name, feature_type, entitlement_scope, unit, status)',
    )
    .in('plan_version_id', versionIds);

  if (error) throw error;

  for (const row of (data ?? []) as unknown as JoinedEntitlementRow[]) {
    if (!row.platform_features) continue;
    const list = map.get(row.plan_version_id) ?? [];
    list.push({
      plan_version_id: row.plan_version_id,
      feature_id: row.feature_id,
      feature_key: row.platform_features.key,
      feature_name: row.platform_features.name,
      feature_type: row.platform_features.feature_type as FeatureType,
      entitlement_scope: row.platform_features.entitlement_scope as EntitlementScope,
      unit: row.platform_features.unit,
      is_enabled: row.is_enabled,
      limit_value: row.limit_value,
    });
    map.set(row.plan_version_id, list);
  }

  for (const [k, list] of map) {
    map.set(
      k,
      list.sort((a, b) => a.feature_key.localeCompare(b.feature_key)),
    );
  }
  return map;
};

// ---------------------------------------------------------------------------
// Admin Plan & Version Persistence (RLS-enforced via userDb)
// ---------------------------------------------------------------------------

export const listPlans = async (
  accessToken: string,
  filters: { status?: PlanStatus; limit: number; offset: number },
): Promise<{ plans: PlatformPlan[]; total: number }> => {
  let query = userDb(accessToken)
    .from('platform_plans')
    .select(PLAN_FIELDS, { count: 'exact' })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  }

  const { data, count, error } = await query;
  if (error) throw error;
  return {
    plans: (data ?? []).map(toPlan),
    total: count ?? data?.length ?? 0,
  };
};

export const createPlan = async (
  accessToken: string,
  input: {
    code: string;
    name: string;
    description: string | null;
    sort_order: number;
    status: 'active' | 'inactive';
  },
): Promise<PlatformPlan> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_plans')
    .insert({
      code: input.code,
      name: input.name,
      description: input.description,
      sort_order: input.sort_order,
      status: input.status,
    })
    .select(PLAN_FIELDS)
    .single();

  if (error) mapPgError(error);
  return toPlan(data!);
};

export const getPlanDetail = async (
  accessToken: string,
  planId: string,
): Promise<PlatformPlanDetail | null> => {
  const db = userDb(accessToken);
  const { data: plan, error: planErr } = await db
    .from('platform_plans')
    .select(PLAN_FIELDS)
    .eq('id', planId)
    .maybeSingle();

  if (planErr) throw planErr;
  if (!plan) return null;

  const { data: versions, error: verErr } = await db
    .from('platform_plan_versions')
    .select(VERSION_FIELDS)
    .eq('plan_id', planId)
    .order('billing_interval', { ascending: true })
    .order('version_number', { ascending: false });

  if (verErr) throw verErr;

  const versionRows = (versions ?? []).map(toVersion);
  const entMap = await fetchEntitlementsByVersionIds(
    db,
    versionRows.map((v) => v.id),
  );

  return {
    ...toPlan(plan),
    versions: versionRows.map((v) => ({
      ...v,
      entitlements: entMap.get(v.id) ?? [],
    })),
  };
};

export const updatePlan = async (
  accessToken: string,
  planId: string,
  patch: { name?: string; description?: string | null; sort_order?: number; status?: PlanStatus },
): Promise<PlatformPlan | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_plans')
    .update(patch)
    .eq('id', planId)
    .select(PLAN_FIELDS)
    .maybeSingle();

  if (error) mapPgError(error);
  return data ? toPlan(data) : null;
};

export const findPlanVersion = async (
  accessToken: string,
  planId: string,
  versionId: string,
): Promise<PlatformPlanVersionWithEntitlements | null> => {
  const db = userDb(accessToken);
  const { data, error } = await db
    .from('platform_plan_versions')
    .select(VERSION_FIELDS)
    .eq('id', versionId)
    .eq('plan_id', planId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const entMap = await fetchEntitlementsByVersionIds(db, [data.id]);
  return {
    ...toVersion(data),
    entitlements: entMap.get(data.id) ?? [],
  };
};

export const createPlanVersionRpc = async (
  accessToken: string,
  input: {
    planId: string;
    billingInterval: BillingInterval;
    price: number;
    currency: string;
    trialDays: number;
    effectiveFrom: string;
    entitlements: Array<{ feature_id: string; is_enabled: boolean; limit_value: number | null }>;
  },
): Promise<PlatformPlanVersionWithEntitlements> => {
  const db = userDb(accessToken);
  const { data, error } = await db.rpc('create_platform_plan_version', {
    p_plan_id: input.planId,
    p_billing_interval: input.billingInterval,
    p_price: input.price,
    p_currency: input.currency,
    p_trial_days: input.trialDays,
    p_effective_from: input.effectiveFrom,
    p_entitlements: input.entitlements,
  });

  if (error) mapPgError(error);

  const created = toVersion(data as unknown as VersionRow);
  const entMap = await fetchEntitlementsByVersionIds(db, [created.id]);
  return {
    ...created,
    entitlements: entMap.get(created.id) ?? [],
  };
};

export const updateDraftPlanVersion = async (
  accessToken: string,
  planId: string,
  versionId: string,
  patch: {
    billing_interval?: BillingInterval;
    price?: number;
    currency?: string;
    trial_days?: number;
    effective_from?: string;
  },
): Promise<PlatformPlanVersion | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_plan_versions')
    .update(patch)
    .eq('id', versionId)
    .eq('plan_id', planId)
    .select(VERSION_FIELDS)
    .maybeSingle();

  if (error) mapPgError(error);
  return data ? toVersion(data) : null;
};

export const setPlanVersionEntitlementsRpc = async (
  accessToken: string,
  planId: string,
  versionId: string,
  entitlements: Array<{ feature_id: string; is_enabled: boolean; limit_value: number | null }>,
): Promise<void> => {
  const { error } = await userDb(accessToken).rpc('set_platform_plan_version_entitlements', {
    p_plan_id: planId,
    p_version_id: versionId,
    p_entitlements: entitlements,
  });

  if (error) mapPgError(error);
};

export const publishPlanVersionRpc = async (
  accessToken: string,
  planId: string,
  versionId: string,
  retirePrevious: boolean,
): Promise<PlatformPlanVersion> => {
  const { data, error } = await userDb(accessToken).rpc('publish_platform_plan_version', {
    p_plan_id: planId,
    p_version_id: versionId,
    p_retire_previous: retirePrevious,
  });

  if (error) mapPgError(error);
  return toVersion(data as unknown as VersionRow);
};

export const retirePlanVersion = async (
  accessToken: string,
  planId: string,
  versionId: string,
): Promise<PlatformPlanVersion | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_plan_versions')
    .update({ status: 'retired' })
    .eq('id', versionId)
    .eq('plan_id', planId)
    .select(VERSION_FIELDS)
    .maybeSingle();

  if (error) mapPgError(error);
  return data ? toVersion(data) : null;
};

// ---------------------------------------------------------------------------
// Admin Feature Persistence (RLS-enforced via userDb)
// ---------------------------------------------------------------------------

export const listFeatures = async (
  accessToken: string,
  filters: {
    status?: FeatureStatus;
    feature_type?: FeatureType;
    entitlement_scope?: EntitlementScope;
    limit: number;
    offset: number;
  },
): Promise<{ features: PlatformFeature[]; total: number }> => {
  let query = userDb(accessToken)
    .from('platform_features')
    .select(FEATURE_FIELDS, { count: 'exact' })
    .order('key', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) query = query.eq('status', filters.status);
  if (filters.feature_type) query = query.eq('feature_type', filters.feature_type);
  if (filters.entitlement_scope) query = query.eq('entitlement_scope', filters.entitlement_scope);

  const { data, count, error } = await query;
  if (error) throw error;
  return {
    features: (data ?? []).map(toFeature),
    total: count ?? data?.length ?? 0,
  };
};

export const findFeatureById = async (
  accessToken: string,
  featureId: string,
): Promise<PlatformFeature | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_features')
    .select(FEATURE_FIELDS)
    .eq('id', featureId)
    .maybeSingle();

  if (error) throw error;
  return data ? toFeature(data) : null;
};

export const createFeature = async (
  accessToken: string,
  input: {
    key: string;
    name: string;
    description: string | null;
    feature_type: FeatureType;
    entitlement_scope: EntitlementScope;
    unit: string | null;
    status: 'active' | 'inactive';
  },
): Promise<PlatformFeature> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_features')
    .insert({
      key: input.key,
      name: input.name,
      description: input.description,
      feature_type: input.feature_type,
      entitlement_scope: input.entitlement_scope,
      unit: input.unit,
      status: input.status,
    })
    .select(FEATURE_FIELDS)
    .single();

  if (error) mapPgError(error);
  return toFeature(data!);
};

export const updateFeature = async (
  accessToken: string,
  featureId: string,
  patch: { name?: string; description?: string | null; unit?: string | null; status?: FeatureStatus },
): Promise<PlatformFeature | null> => {
  const { data, error } = await userDb(accessToken)
    .from('platform_features')
    .update(patch)
    .eq('id', featureId)
    .select(FEATURE_FIELDS)
    .maybeSingle();

  if (error) mapPgError(error);
  return data ? toFeature(data) : null;
};

// ---------------------------------------------------------------------------
// Public Plan Catalog Projection (Active + Published + Currently Effective)
// ---------------------------------------------------------------------------

const toPublicEntitlement = (item: PlatformPlanEntitlement): PublicPlanEntitlement => ({
  feature_key: item.feature_key,
  feature_name: item.feature_name,
  feature_type: item.feature_type,
  entitlement_scope: item.entitlement_scope,
  unit: item.unit,
  is_enabled: item.is_enabled,
  limit_value: item.limit_value,
});

export const listPublicPlans = async (filters: {
  billing_interval?: BillingInterval;
  currency?: string;
  planCode?: string;
}): Promise<PublicPlan[]> => {
  const db = adminDb();
  const nowIso = new Date().toISOString();
  const pageSize = 500;
  const plans: unknown[] = [];
  for (let offset = 0; ; offset += pageSize) {
    let planQuery = db
      .from('platform_plans')
      .select(
        'id, code, name, description, sort_order, created_at, platform_plan_versions!inner(id, plan_id, version_number, billing_interval, price, currency, trial_days, effective_from, status, platform_plan_entitlements(plan_version_id, feature_id, is_enabled, limit_value, platform_features(key, name, feature_type, entitlement_scope, unit, status)))',
      )
      .eq('status', 'active')
      .in('code', ['trial', 'starter', 'growth', 'professional'])
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .eq('platform_plan_versions.status', 'published')
      // Monthly intervals remain supported internally but are not public commercial offerings.
      .eq('platform_plan_versions.billing_interval', 'annual')
      .lte('platform_plan_versions.effective_from', nowIso)
      .order('effective_from', { referencedTable: 'platform_plan_versions', ascending: false })
      .order('version_number', { referencedTable: 'platform_plan_versions', ascending: false });

    if (filters.billing_interval) {
      planQuery = planQuery.eq('platform_plan_versions.billing_interval', filters.billing_interval);
    }
    if (filters.currency) {
      planQuery = planQuery.eq('platform_plan_versions.currency', filters.currency);
    }
    if (filters.planCode) {
      planQuery = planQuery.eq('code', filters.planCode.trim().toLowerCase());
    }

    const { data, error } = await planQuery.range(offset, offset + pageSize - 1);
    if (error) throw error;
    plans.push(...(data ?? []));
    if ((data ?? []).length < pageSize) break;
  }
  if (!plans.length) return [];

  // Supabase relationship inference is regenerated from the local schema. Keep
  // the nested public projection explicit so catalog size never expands an IN URL.
  type PublicCatalogRow = {
    id: string; code: string; name: string; description: string | null; sort_order: number;
    platform_plan_versions: Array<{
      id: string; plan_id: string; version_number: number; billing_interval: string;
      price: number; currency: string; trial_days: number; effective_from: string;
      status: string;
      platform_plan_entitlements: Array<{
        plan_version_id: string; feature_id: string; is_enabled: boolean; limit_value: number | null;
        platform_features: { key: string; name: string; feature_type: string; entitlement_scope: string; unit: string | null; status: string } | null;
      }>;
    }>;
  };
  const catalog = plans as unknown as PublicCatalogRow[];
  return catalog.map((p) => {
    const latestByInterval = new Map<string, PublicCatalogRow['platform_plan_versions'][number]>();
    for (const version of p.platform_plan_versions) {
      const key = version.billing_interval;
      const current = latestByInterval.get(key);
      if (!current || version.effective_from > current.effective_from ||
          (version.effective_from === current.effective_from && version.version_number > current.version_number)) {
        latestByInterval.set(key, version);
      }
    }
    const versions = [...latestByInterval.values()].map((version) => ({
      id: version.id,
      version_number: version.version_number,
      plan_type: p.code === 'trial' ? 'trial' as const : 'paid' as const,
      billing_interval: p.code === 'trial' ? 'trial' as const : version.billing_interval as BillingInterval,
      price: Number(version.price).toFixed(2),
      currency: version.currency,
      price_includes_gst: false,
      trial_days: version.trial_days,
      effective_from: version.effective_from,
      entitlements: version.platform_plan_entitlements.flatMap((entitlement) => {
        const feature = entitlement.platform_features;
        return feature ? [toPublicEntitlement({
          plan_version_id: entitlement.plan_version_id,
          feature_id: entitlement.feature_id,
          feature_key: feature.key,
          feature_name: feature.name,
          feature_type: feature.feature_type as FeatureType,
          entitlement_scope: feature.entitlement_scope as EntitlementScope,
          unit: feature.unit,
          is_enabled: entitlement.is_enabled,
          limit_value: entitlement.limit_value,
        })] : [];
      }).sort((a, b) => a.feature_key.localeCompare(b.feature_key)),
    })).sort((a, b) => a.billing_interval.localeCompare(b.billing_interval));
    const visibleVersions = filters.billing_interval && p.code === 'trial'
      ? []
      : versions;
    return { id: p.id, code: p.code, name: p.name, description: p.description, sort_order: p.sort_order, versions: visibleVersions };
  }).filter((p) => p.versions.length > 0);
};
