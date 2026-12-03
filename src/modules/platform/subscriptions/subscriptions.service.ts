import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import * as repo from './subscriptions.repository.js';
import type {
  ActivateSubscriptionInput,
  CancelSubscriptionInput,
  DeleteOverrideInput,
  ListHistoryQuery,
  ListSubscriptionsQuery,
  RenewSubscriptionInput,
  SyncLifecycleInput,
  UpsertOverrideInput,
} from './subscriptions.schema.js';
import type {
  EffectiveEntitlement,
  InstituteEntitlementSnapshot,
  LifecycleSyncResult,
  OwnerSubscriptionOverview,
  OwnerUsageReport,
  PlatformSubscription,
  PlatformSubscriptionDetail,
  PlatformSubscriptionOverride,
  ResourceUsageMetric,
} from './subscriptions.types.js';

export const createSubscriptionsService = () => {
  const assertOwnerScopeIfTokenScoped = async (
    accessToken: string,
    authId: string,
    scopedInstituteId?: string,
  ): Promise<void> => {
    if (!scopedInstituteId) return;
    const isOwner = await repo.verifyCallerOwnsInstitute(accessToken, authId, scopedInstituteId);
    if (!isOwner) {
      throw new AppError(
        403,
        'OWNER_REQUIRED',
        'Only the institute primary owner can access owner-level subscription records',
      );
    }
  };

  // -------------------------------------------------------------------------
  // Owner-Account Endpoints (/v1/subscriptions/*)
  // -------------------------------------------------------------------------

  const getOwnerCurrentSubscription = async (
    accessToken: string,
    authId: string,
    scopedInstituteId?: string,
  ): Promise<OwnerSubscriptionOverview> => {
    await assertOwnerScopeIfTokenScoped(accessToken, authId, scopedInstituteId);
    return repo.getOwnerOverviewForOwner(accessToken, authId);
  };

  const getOwnerSubscriptionHistory = async (
    accessToken: string,
    authId: string,
    query: ListHistoryQuery,
    scopedInstituteId?: string,
  ) => {
    await assertOwnerScopeIfTokenScoped(accessToken, authId, scopedInstituteId);
    const { subscriptions, total } = await repo.listOwnerSubscriptionHistory(
      accessToken,
      authId,
      query,
    );
    return {
      subscriptions,
      pagination: { total, limit: query.limit, offset: query.offset },
    };
  };

  const getOwnerEntitlements = async (
    accessToken: string,
    authId: string,
    scopedInstituteId?: string,
  ): Promise<{
    owner_auth_id: string;
    subscription_status: OwnerSubscriptionOverview['subscription_status'];
    subscription_id: string | null;
    entitlements: EffectiveEntitlement[];
  }> => {
    await assertOwnerScopeIfTokenScoped(accessToken, authId, scopedInstituteId);
    const overview = await repo.getOwnerOverviewForOwner(accessToken, authId);
    return {
      owner_auth_id: overview.owner_auth_id,
      subscription_status: overview.subscription_status,
      subscription_id: overview.current_subscription?.id ?? null,
      entitlements: overview.entitlements,
    };
  };

  const getOwnerUsage = async (
    accessToken: string,
    authId: string,
    scopedInstituteId?: string,
  ): Promise<OwnerUsageReport> => {
    await assertOwnerScopeIfTokenScoped(accessToken, authId, scopedInstituteId);
    const overview = await repo.getOwnerOverviewForOwner(accessToken, authId);
    return overview.usage;
  };

  // -------------------------------------------------------------------------
  // Institute-Scoped Entitlements & Usage (/v1/institutes/:instituteId/*)
  // -------------------------------------------------------------------------

  const getInstituteEntitlements = (
    accessToken: string,
    instituteId: string,
  ): Promise<InstituteEntitlementSnapshot> =>
    repo.getInstituteSnapshotForMember(accessToken, instituteId);

  const getInstituteUsage = async (
    accessToken: string,
    instituteId: string,
  ): Promise<{
    institute_id: string;
    subscription_status: InstituteEntitlementSnapshot['subscription_status'];
    business_operations_enabled: boolean;
    limits: ResourceUsageMetric[];
  }> => {
    const snapshot = await repo.getInstituteSnapshotForMember(accessToken, instituteId);
    return {
      institute_id: snapshot.institute_id,
      subscription_status: snapshot.subscription_status,
      business_operations_enabled: snapshot.business_operations_enabled,
      limits: snapshot.usage,
    };
  };

  // -------------------------------------------------------------------------
  // Reusable Server-Side Entitlement & Enforcement Helpers
  // -------------------------------------------------------------------------

  const resolveEffectiveForInstitute = (
    instituteId: string,
  ): Promise<InstituteEntitlementSnapshot | null> =>
    repo.getInstituteSnapshotServer(instituteId);

  const hasActiveSubscriptionForInstitute = async (instituteId: string): Promise<boolean> => {
    const snapshot = await repo.getInstituteSnapshotServer(instituteId);
    return Boolean(snapshot && snapshot.business_operations_enabled);
  };

  const assertInstituteFeatureEnabled = async (
    instituteId: string,
    featureKey: string,
  ): Promise<EffectiveEntitlement> => {
    const snapshot = await repo.getInstituteSnapshotServer(instituteId);
    if (!snapshot || !snapshot.business_operations_enabled) {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active subscription is required to perform this business operation',
      );
    }

    const ent = snapshot.entitlements.find((e) => e.feature_key === featureKey);
    if (!ent || !ent.is_enabled) {
      throw new AppError(
        403,
        'ENTITLEMENT_DISABLED',
        `Your active subscription does not include ${featureKey}`,
      );
    }

    return ent;
  };

  const assertInstituteQuotaAvailable = async (
    instituteId: string,
    featureKey: string,
    increment = 1,
  ): Promise<void> => {
    const ent = await assertInstituteFeatureEnabled(instituteId, featureKey);
    if (ent.feature_type === 'limit' && ent.limit_value !== null) {
      const snapshot = await repo.getInstituteSnapshotServer(instituteId);
      const metric = snapshot?.usage.find((u) => u.feature_key === featureKey);
      const used = metric?.used ?? 0;
      if (used + increment > ent.limit_value) {
        throw new AppError(
          403,
          'ENTITLEMENT_LIMIT_EXCEEDED',
          `Resource limit reached for ${featureKey} (${used}/${ent.limit_value})`,
        );
      }
    }
  };

  const canOwnerCreateAdditionalInstitute = async (ownerAuthId: string): Promise<boolean> => {
    const overview = await repo.getOwnerOverviewServer(ownerAuthId);
    if (!overview.current_subscription) return false;

    const instLimit = overview.entitlements.find((e) => e.feature_key === 'institutes.limit');
    if (!instLimit || !instLimit.is_enabled) return false;
    if (instLimit.limit_value === null) return true;

    const used =
      overview.usage.owner_limits.find((u) => u.feature_key === 'institutes.limit')?.used ?? 0;
    return used < instLimit.limit_value;
  };

  // -------------------------------------------------------------------------
  // Platform Admin Subscription Management (/v1/platform/subscriptions/*)
  // -------------------------------------------------------------------------

  const listSubscriptions = async (accessToken: string, query: ListSubscriptionsQuery) => {
    const { subscriptions, total } = await repo.listSubscriptionsForAdmin(accessToken, query);
    return {
      subscriptions,
      pagination: { total, limit: query.limit, offset: query.offset },
    };
  };

  const getSubscription = async (
    accessToken: string,
    subscriptionId: string,
  ): Promise<PlatformSubscriptionDetail> => {
    const detail = await repo.getSubscriptionDetailForAdmin(accessToken, subscriptionId);
    if (!detail) {
      throw new AppError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found');
    }
    return detail;
  };

  const getOwnerOverviewForAdmin = (
    accessToken: string,
    ownerAuthId: string,
  ): Promise<OwnerSubscriptionOverview> =>
    repo.getOwnerOverviewForAdmin(accessToken, ownerAuthId);

  const getOwnerHistoryForAdmin = async (
    accessToken: string,
    ownerAuthId: string,
    query: ListHistoryQuery,
  ) => {
    const { subscriptions, total } = await repo.listSubscriptionsForAdmin(accessToken, {
      owner_auth_id: ownerAuthId,
      status: query.status,
      limit: query.limit,
      offset: query.offset,
    });
    return {
      subscriptions,
      pagination: { total, limit: query.limit, offset: query.offset },
    };
  };

  const activateSubscription = (
    accessToken: string,
    input: ActivateSubscriptionInput,
  ): Promise<PlatformSubscription> =>
    repo.activateOwnerSubscriptionRpc(accessToken, {
      ownerAuthId: input.owner_auth_id,
      planVersionId: input.plan_version_id,
      paymentConfirmed: input.payment_confirmed,
      paymentReference: input.payment_reference,
      agreedPrice: input.agreed_price,
      startsAt: input.starts_at,
    });

  const renewSubscription = (
    accessToken: string,
    subscriptionId: string,
    input: RenewSubscriptionInput,
  ): Promise<PlatformSubscription> =>
    repo.renewOwnerSubscriptionRpc(accessToken, {
      subscriptionId,
      planVersionId: input.plan_version_id,
      paymentConfirmed: input.payment_confirmed,
      paymentReference: input.payment_reference,
      agreedPrice: input.agreed_price,
    });

  const cancelSubscription = (
    accessToken: string,
    subscriptionId: string,
    input: CancelSubscriptionInput,
  ): Promise<PlatformSubscription> =>
    repo.cancelOwnerSubscriptionRpc(accessToken, {
      subscriptionId,
      reason: input.reason,
      cancelScheduledRenewals: input.cancel_scheduled_renewals,
    });

  const syncLifecycles = (
    accessToken: string,
    input: SyncLifecycleInput,
  ): Promise<LifecycleSyncResult> =>
    repo.syncSubscriptionLifecyclesRpc(userDb(accessToken), input.owner_auth_id);

  const listOverrides = async (
    accessToken: string,
    subscriptionId: string,
  ): Promise<PlatformSubscriptionOverride[]> => {
    const overrides = await repo.listSubscriptionOverridesForAdmin(accessToken, subscriptionId);
    if (!overrides) {
      throw new AppError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found');
    }
    return overrides;
  };

  const upsertOverride = (
    accessToken: string,
    subscriptionId: string,
    featureId: string,
    input: UpsertOverrideInput,
  ): Promise<PlatformSubscriptionOverride> =>
    repo.upsertSubscriptionOverrideRpc(accessToken, {
      subscriptionId,
      featureId,
      isEnabled: input.is_enabled,
      limitValue: input.limit_value,
      reason: input.reason,
    });

  const deleteOverride = (
    accessToken: string,
    subscriptionId: string,
    featureId: string,
    input: DeleteOverrideInput,
  ): Promise<void> =>
    repo.deleteSubscriptionOverrideRpc(accessToken, {
      subscriptionId,
      featureId,
      reason: input.reason,
    });

  // -------------------------------------------------------------------------
  // Trusted Server-Side Payment-Confirmation Workflows (never client-exposed)
  // -------------------------------------------------------------------------

  const confirmPaymentAndActivateSubscription = (
    input: ActivateSubscriptionInput,
  ): Promise<PlatformSubscription> =>
    repo.activateOwnerSubscriptionRpc(null, {
      ownerAuthId: input.owner_auth_id,
      planVersionId: input.plan_version_id,
      paymentConfirmed: input.payment_confirmed,
      paymentReference: input.payment_reference,
      agreedPrice: input.agreed_price,
      startsAt: input.starts_at,
    });

  const confirmPaymentAndRenewSubscription = (
    subscriptionId: string,
    input: RenewSubscriptionInput,
  ): Promise<PlatformSubscription> =>
    repo.renewOwnerSubscriptionRpc(null, {
      subscriptionId,
      planVersionId: input.plan_version_id,
      paymentConfirmed: input.payment_confirmed,
      paymentReference: input.payment_reference,
      agreedPrice: input.agreed_price,
    });

  return {
    getOwnerCurrentSubscription,
    getOwnerSubscriptionHistory,
    getOwnerEntitlements,
    getOwnerUsage,
    getInstituteEntitlements,
    getInstituteUsage,
    resolveEffectiveForInstitute,
    hasActiveSubscriptionForInstitute,
    assertInstituteFeatureEnabled,
    assertInstituteQuotaAvailable,
    canOwnerCreateAdditionalInstitute,
    listSubscriptions,
    getSubscription,
    getOwnerOverviewForAdmin,
    getOwnerHistoryForAdmin,
    activateSubscription,
    renewSubscription,
    cancelSubscription,
    syncLifecycles,
    listOverrides,
    upsertOverride,
    deleteOverride,
    confirmPaymentAndActivateSubscription,
    confirmPaymentAndRenewSubscription,
  };
};

export type SubscriptionsService = ReturnType<typeof createSubscriptionsService>;
export const subscriptionsService = createSubscriptionsService();
