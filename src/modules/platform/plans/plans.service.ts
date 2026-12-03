import { AppError } from '../../../middleware/error.middleware.js';
import * as repo from './plans.repository.js';
import type {
  CreateFeatureInput,
  CreatePlanInput,
  CreatePlanVersionInput,
  ListFeaturesQuery,
  ListPlansQuery,
  ListPublicPlansQuery,
  PublishPlanVersionInput,
  SetVersionEntitlementsInput,
  UpdateDraftPlanVersionInput,
  UpdateFeatureInput,
  UpdatePlanInput,
} from './plans.schema.js';
import type {
  PlatformFeature,
  PlatformPlan,
  PlatformPlanDetail,
  PlatformPlanVersion,
  PlatformPlanVersionWithEntitlements,
  PublicPlan,
} from './plans.types.js';

export const createPlansService = () => {
  const listPlans = async (accessToken: string, query: ListPlansQuery) => {
    const { plans, total } = await repo.listPlans(accessToken, query);
    return {
      plans,
      pagination: { total, limit: query.limit, offset: query.offset },
    };
  };

  const createPlan = (accessToken: string, input: CreatePlanInput): Promise<PlatformPlan> =>
    repo.createPlan(accessToken, {
      code: input.code,
      name: input.name,
      description: input.description ?? null,
      sort_order: input.sort_order,
      status: input.status,
    });

  const getPlan = async (accessToken: string, planId: string): Promise<PlatformPlanDetail> => {
    const detail = await repo.getPlanDetail(accessToken, planId);
    if (!detail) {
      throw new AppError(404, 'PLAN_NOT_FOUND', 'Subscription plan not found');
    }
    return detail;
  };

  const updatePlan = async (
    accessToken: string,
    planId: string,
    input: UpdatePlanInput,
  ): Promise<PlatformPlan> => {
    const updated = await repo.updatePlan(accessToken, planId, input);
    if (!updated) {
      throw new AppError(404, 'PLAN_NOT_FOUND', 'Subscription plan not found');
    }
    return updated;
  };

  const createPlanVersion = (
    accessToken: string,
    planId: string,
    input: CreatePlanVersionInput,
  ): Promise<PlatformPlanVersionWithEntitlements> =>
    repo.createPlanVersionRpc(accessToken, {
      planId,
      billingInterval: input.billing_interval,
      price: input.price,
      currency: input.currency,
      trialDays: input.trial_days,
      effectiveFrom: input.effective_from ?? new Date().toISOString(),
      entitlements: input.entitlements,
    });

  const updateDraftVersion = async (
    accessToken: string,
    planId: string,
    versionId: string,
    input: UpdateDraftPlanVersionInput,
  ): Promise<PlatformPlanVersionWithEntitlements> => {
    const existing = await repo.findPlanVersion(accessToken, planId, versionId);
    if (!existing) {
      throw new AppError(404, 'PLAN_VERSION_NOT_FOUND', 'Subscription plan version not found');
    }
    if (existing.status !== 'draft') {
      throw new AppError(
        409,
        'VERSION_IMMUTABLE',
        'Published or retired plan versions cannot be modified; create a new version instead',
      );
    }

    const updated = await repo.updateDraftPlanVersion(accessToken, planId, versionId, input);
    if (!updated) {
      throw new AppError(404, 'PLAN_VERSION_NOT_FOUND', 'Subscription plan version not found');
    }

    return {
      ...updated,
      entitlements: existing.entitlements,
    };
  };

  const setVersionEntitlements = async (
    accessToken: string,
    planId: string,
    versionId: string,
    input: SetVersionEntitlementsInput,
  ): Promise<PlatformPlanVersionWithEntitlements> => {
    await repo.setPlanVersionEntitlementsRpc(accessToken, planId, versionId, input.entitlements);
    const updated = await repo.findPlanVersion(accessToken, planId, versionId);
    if (!updated) {
      throw new AppError(404, 'PLAN_VERSION_NOT_FOUND', 'Subscription plan version not found');
    }
    return updated;
  };

  const publishVersion = async (
    accessToken: string,
    planId: string,
    versionId: string,
    input: PublishPlanVersionInput,
  ): Promise<PlatformPlanVersionWithEntitlements> => {
    const published = await repo.publishPlanVersionRpc(
      accessToken,
      planId,
      versionId,
      input.retire_previous,
    );
    const full = await repo.findPlanVersion(accessToken, planId, published.id);
    return full ?? { ...published, entitlements: [] };
  };

  const retireVersion = async (
    accessToken: string,
    planId: string,
    versionId: string,
  ): Promise<PlatformPlanVersion> => {
    const existing = await repo.findPlanVersion(accessToken, planId, versionId);
    if (!existing) {
      throw new AppError(404, 'PLAN_VERSION_NOT_FOUND', 'Subscription plan version not found');
    }
    if (existing.status === 'retired') {
      throw new AppError(409, 'VERSION_ALREADY_RETIRED', 'Plan version is already retired');
    }

    const retired = await repo.retirePlanVersion(accessToken, planId, versionId);
    if (!retired) {
      throw new AppError(404, 'PLAN_VERSION_NOT_FOUND', 'Subscription plan version not found');
    }
    return retired;
  };

  const listFeatures = async (accessToken: string, query: ListFeaturesQuery) => {
    const { features, total } = await repo.listFeatures(accessToken, query);
    return {
      features,
      pagination: { total, limit: query.limit, offset: query.offset },
    };
  };

  const createFeature = (
    accessToken: string,
    input: CreateFeatureInput,
  ): Promise<PlatformFeature> =>
    repo.createFeature(accessToken, {
      key: input.key,
      name: input.name,
      description: input.description ?? null,
      feature_type: input.feature_type,
      entitlement_scope:
        input.entitlement_scope ?? (input.feature_type === 'boolean' ? 'owner' : 'institute'),
      unit: input.feature_type === 'boolean' ? null : (input.unit ?? null),
      status: input.status,
    });

  const updateFeature = async (
    accessToken: string,
    featureId: string,
    input: UpdateFeatureInput,
  ): Promise<PlatformFeature> => {
    const existing = await repo.findFeatureById(accessToken, featureId);
    if (!existing) {
      throw new AppError(404, 'FEATURE_NOT_FOUND', 'Platform feature not found');
    }
    if (existing.feature_type === 'boolean' && input.unit !== undefined && input.unit !== null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Boolean features must not specify a unit');
    }
    if (existing.feature_type === 'limit' && input.unit === null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Limit features require a measurement unit');
    }

    const updated = await repo.updateFeature(accessToken, featureId, input);
    if (!updated) {
      throw new AppError(404, 'FEATURE_NOT_FOUND', 'Platform feature not found');
    }
    return updated;
  };

  const listPublicPlans = (query: ListPublicPlansQuery): Promise<PublicPlan[]> =>
    repo.listPublicPlans(query);

  const getPublicPlanByCode = async (
    planCode: string,
    query: ListPublicPlansQuery,
  ): Promise<PublicPlan> => {
    const plans = await repo.listPublicPlans({ ...query, planCode });
    const match = plans[0];
    if (!match) {
      throw new AppError(404, 'PLAN_NOT_FOUND', 'Published subscription plan not found');
    }
    return match;
  };

  return {
    listPlans,
    createPlan,
    getPlan,
    updatePlan,
    createPlanVersion,
    updateDraftVersion,
    setVersionEntitlements,
    publishVersion,
    retireVersion,
    listFeatures,
    createFeature,
    updateFeature,
    listPublicPlans,
    getPublicPlanByCode,
  };
};

export type PlansService = ReturnType<typeof createPlansService>;
export const plansService = createPlansService();
