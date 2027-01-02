import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Database } from '../../../types/supabase.js';
import type {
  BillingInterval,
  EntitlementScope,
  FeatureType,
} from '../plans/plans.types.js';
import type {
  EffectiveEntitlement,
  InstituteEntitlementSnapshot,
  InstituteUsageBreakdown,
  LifecycleSyncResult,
  OwnerSubscriptionOverview,
  OwnerUsageReport,
  PlatformSubscription,
  PlatformSubscriptionDetail,
  PlatformSubscriptionOverride,
  ResourceUsageMetric,
  SubscriptionAccessMode,
  SubscriptionStatus,
} from './subscriptions.types.js';

export const deriveSubscriptionAccessMode = (params: {
  businessOperationsEnabled: boolean;
  instituteStatus: string;
  subscriptionStatus: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
}): SubscriptionAccessMode => {
  if (params.businessOperationsEnabled) return 'full';
  if (
    params.instituteStatus === 'active' &&
    (params.subscriptionStatus === 'expired' || params.subscriptionStatus === 'cancelled')
  ) {
    return 'read_only';
  }
  return 'denied';
};

type SubRow = Database['public']['Tables']['platform_subscriptions']['Row'];
type OverrideRow = Database['public']['Tables']['platform_subscription_overrides']['Row'];
type FeatureRow = Database['public']['Tables']['platform_features']['Row'];

interface DbClientLike {
  from: ReturnType<typeof adminDb>['from'];
}

const SUB_FIELDS =
  'id, owner_auth_id, plan_version_id, previous_subscription_id, subscription_code, agreed_price, currency, billing_interval, starts_at, ends_at, trial_ends_at, grace_ends_at, cancelled_at, auto_renew, status, cancellation_reason, created_by, created_at, updated_at';

const OVERRIDE_FIELDS =
  'subscription_id, owner_auth_id, feature_id, is_enabled, limit_value, reason, created_by, created_at, updated_at';

const FEATURE_FIELDS =
  'id, key, name, description, feature_type, entitlement_scope, unit, status, created_at';

export const deriveEffectiveStatus = (
  status: SubscriptionStatus,
  startsAt: string,
  endsAt: string,
  nowMs: number = Date.now(),
): SubscriptionStatus => {
  const startMs = new Date(startsAt).getTime();
  const endMs = new Date(endsAt).getTime();

  if (status === 'active' || status === 'trial' || status === 'past_due') {
    return endMs <= nowMs ? 'expired' : 'active';
  }
  if (status === 'scheduled') {
    if (endMs <= nowMs) return 'expired';
    if (startMs <= nowMs) return 'active';
    return 'scheduled';
  }
  return status;
};

export const deriveSubscriptionType = (
  status: SubscriptionStatus,
  planCode?: string | null,
  trialEndsAt?: string | null,
): 'trial' | 'paid' => {
  if (status === 'trial' || planCode === 'trial' || trialEndsAt !== null && trialEndsAt !== undefined) {
    return 'trial';
  }
  return 'paid';
};

export const computeRemainingDays = (endsAt: string, nowMs: number = Date.now()): number => {
  const endMs = new Date(endsAt).getTime();
  if (!Number.isFinite(endMs) || endMs <= nowMs) return 0;
  return Math.ceil((endMs - nowMs) / 86_400_000);
};

const toSubscription = (
  row: SubRow,
  planMeta?: { id: string; code: string; name: string; version_number: number; trial_days: number },
): PlatformSubscription => {
  const subscriptionType = deriveSubscriptionType(
    row.status as SubscriptionStatus,
    planMeta?.code,
    row.trial_ends_at,
  );
  return {
    id: row.id,
    owner_auth_id: row.owner_auth_id,
    plan_version_id: row.plan_version_id,
    previous_subscription_id: row.previous_subscription_id,
    subscription_code: row.subscription_code,
    subscription_type: subscriptionType,
    is_trial: subscriptionType === 'trial',
    agreed_price: Number(row.agreed_price).toFixed(2),
    currency: row.currency,
    billing_interval: row.billing_interval as BillingInterval,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    remaining_days: computeRemainingDays(row.ends_at),
    trial_ends_at: row.trial_ends_at,
    grace_ends_at: row.grace_ends_at,
    cancelled_at: row.cancelled_at,
    auto_renew: row.auto_renew,
    status: row.status as SubscriptionStatus,
    effective_status: deriveEffectiveStatus(
      row.status as SubscriptionStatus,
      row.starts_at,
      row.ends_at,
    ),
    cancellation_reason: row.cancellation_reason,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...(planMeta ? {
      plan: {
        id: planMeta.id,
        code: planMeta.code,
        name: planMeta.code === 'trial' && planMeta.trial_days === 14 ? '14-Day Trial' : planMeta.name,
        version_number: planMeta.version_number,
      },
    } : {}),
  };
};

const mapPgError = (error: { code?: string; message?: string }): never => {
  const msg = error.message ?? '';
  if (error.code === 'P0002') {
    if (msg.includes('OWNER_ACCOUNT_NOT_FOUND')) {
      throw new AppError(404, 'OWNER_ACCOUNT_NOT_FOUND', 'Owner authentication account not found');
    }
    if (msg.includes('PLAN_VERSION_NOT_FOUND')) {
      throw new AppError(404, 'PLAN_VERSION_NOT_FOUND', 'Subscription plan version not found');
    }
    if (msg.includes('SUBSCRIPTION_NOT_FOUND')) {
      throw new AppError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found');
    }
    if (msg.includes('OVERRIDE_NOT_FOUND')) {
      throw new AppError(404, 'OVERRIDE_NOT_FOUND', 'Subscription override not found');
    }
    if (msg.includes('INSTITUTE_NOT_FOUND')) {
      throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
    }
    if (msg.includes('TRIAL_PLAN_UNAVAILABLE')) {
      throw new AppError(503, 'TRIAL_PLAN_UNAVAILABLE', 'The trial plan is temporarily unavailable');
    }
    throw new AppError(404, 'NOT_FOUND', 'Requested subscription resource was not found');
  }

  if (error.code === '23505' || error.code === '23P01') {
    if (msg.includes('TRIAL_NOT_ELIGIBLE')) {
      throw new AppError(409, 'TRIAL_NOT_ELIGIBLE', 'This owner account is not eligible for a trial');
    }
    if (msg.includes('ACTIVE_SUBSCRIPTION_EXISTS')) {
      throw new AppError(
        409,
        'ACTIVE_SUBSCRIPTION_EXISTS',
        'Owner already has an active or scheduled subscription; use renewal instead',
      );
    }
    if (msg.includes('SCHEDULED_RENEWAL_EXISTS')) {
      throw new AppError(
        409,
        'SCHEDULED_RENEWAL_EXISTS',
        'Cancel scheduled renewals explicitly or pass cancel_scheduled_renewals=true',
      );
    }
    if (msg.includes('STALE_SUBSCRIPTION_REFERENCE')) {
      throw new AppError(
        409,
        'STALE_SUBSCRIPTION_REFERENCE',
        'Renew from the owner’s current active or scheduled subscription',
      );
    }
    throw new AppError(409, 'SUBSCRIPTION_PERIOD_CONFLICT', 'Overlapping or duplicate subscription period');
  }

  if (error.code === '23503') {
    throw new AppError(400, 'INVALID_FEATURE_REFERENCE', 'Referenced feature does not exist or is archived');
  }

  if (error.code === '23514' || error.code === '22023') {
    if (msg.includes('PLAN_VERSION_NOT_ELIGIBLE')) {
      throw new AppError(
        409,
        'PLAN_VERSION_NOT_ELIGIBLE',
        'Subscription requires an active plan and an effective published plan version',
      );
    }
    if (msg.includes('BOOLEAN_FEATURE_LIMIT_MUST_BE_NULL')) {
      throw new AppError(400, 'INVALID_OVERRIDE', 'Boolean feature overrides must have a null limit_value');
    }
    if (msg.includes('TRIAL_NOT_SUPPORTED') || msg.includes('GRACE_PERIOD_NOT_SUPPORTED')) {
      throw new AppError(400, 'COMMERCIAL_POLICY_RESTRICTED', msg);
    }
    if (msg.includes('CANCELLATION_REASON_REQUIRED') || msg.includes('OVERRIDE_REASON_REQUIRED')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'A non-empty reason is required');
    }
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid subscription or entitlement payload');
  }

  if (error.code === '42501') {
    if (msg.includes('PAYMENT_CONFIRMATION_REQUIRED')) {
      throw new AppError(
        400,
        'PAYMENT_CONFIRMATION_REQUIRED',
        'Confirmed payment is required before activating or renewing a subscription',
      );
    }
    if (msg.includes('PLATFORM_PERMISSION_DENIED')) {
      throw new AppError(403, 'PLATFORM_PERMISSION_DENIED', 'Insufficient platform permissions');
    }
    if (msg.includes('INSTITUTE_ACCESS_DENIED')) {
      throw new AppError(403, 'INSTITUTE_ACCESS_DENIED', 'Active membership in this institute is required');
    }
    if (msg.includes('OWNER_ACCOUNT_NOT_ACTIVE')) {
      throw new AppError(409, 'OWNER_ACCOUNT_NOT_ACTIVE', 'Owner authentication account must be active');
    }
    if (msg.includes('TRIAL_REQUIRES_VERIFIED_ACTIVE_ACCOUNT')) {
      throw new AppError(409, 'TRIAL_REQUIRES_VERIFIED_ACCOUNT', 'A verified active account is required for the trial');
    }
    if (msg.includes('SUBSCRIPTION_NOT_RENEWABLE')) {
      throw new AppError(
        409,
        'SUBSCRIPTION_NOT_RENEWABLE',
        'Cancelled or superseded subscriptions cannot be renewed directly',
      );
    }
    if (msg.includes('SUBSCRIPTION_NOT_CANCELLABLE')) {
      throw new AppError(
        409,
        'SUBSCRIPTION_NOT_CANCELLABLE',
        'Only active or scheduled subscriptions can be cancelled',
      );
    }
    if (msg.includes('SUBSCRIPTION_NOT_MODIFIABLE')) {
      throw new AppError(
        409,
        'SUBSCRIPTION_NOT_MODIFIABLE',
        'Overrides can only be modified on active or scheduled subscriptions',
      );
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      throw new AppError(
        403,
        'SUBSCRIPTION_REQUIRED',
        'An active subscription is required to perform this business operation',
      );
    }
    if (msg.includes('ENTITLEMENT_DISABLED')) {
      throw new AppError(403, 'ENTITLEMENT_DISABLED', 'This capability is not enabled on the subscription');
    }
    if (msg.includes('ENTITLEMENT_LIMIT_EXCEEDED')) {
      throw new AppError(403, 'ENTITLEMENT_LIMIT_EXCEEDED', 'Subscription resource limit exceeded');
    }
  }

  throw error;
};

const fetchPlanMetaByVersionIds = async (
  versionIds: string[],
): Promise<Map<string, { id: string; code: string; name: string; version_number: number; trial_days: number }>> => {
  const map = new Map<string, { id: string; code: string; name: string; version_number: number; trial_days: number }>();
  const uniqueIds = [...new Set(versionIds)];
  if (uniqueIds.length === 0) return map;

  const { data: versions, error: verErr } = await adminDb()
    .from('platform_plan_versions')
    .select('id, version_number, trial_days, platform_plans (id, code, name)')
    .in('id', uniqueIds);

  if (verErr) throw verErr;

  for (const row of (versions ?? []) as unknown as Array<{
    id: string;
    version_number: number;
    trial_days: number;
    platform_plans: { id: string; code: string; name: string } | null;
  }>) {
    if (!row.platform_plans) continue;
    map.set(row.id, {
      id: row.platform_plans.id,
      code: row.platform_plans.code,
      name: row.platform_plans.name,
      version_number: row.version_number,
      trial_days: row.trial_days,
    });
  }

  return map;
};

const fetchActiveFeatures = async (): Promise<FeatureRow[]> => {
  const { data, error } = await adminDb()
    .from('platform_features')
    .select(FEATURE_FIELDS)
    .eq('status', 'active')
    .order('key', { ascending: true });

  if (error) throw error;
  return data ?? [];
};

const fetchPlanEntitlementMap = async (
  planVersionId: string,
): Promise<Map<string, { is_enabled: boolean; limit_value: number | null }>> => {
  const { data, error } = await adminDb()
    .from('platform_plan_entitlements')
    .select('feature_id, is_enabled, limit_value')
    .eq('plan_version_id', planVersionId);

  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.feature_id, { is_enabled: row.is_enabled, limit_value: row.limit_value }]));
};

const fetchOverridesForSubscription = async (
  db: DbClientLike,
  subscriptionId: string,
): Promise<PlatformSubscriptionOverride[]> => {
  const { data: rows, error } = await db
    .from('platform_subscription_overrides')
    .select(OVERRIDE_FIELDS)
    .eq('subscription_id', subscriptionId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  if (!rows || rows.length === 0) return [];

  const featureIds = [...new Set(rows.map((r) => r.feature_id))];
  const { data: features, error: featErr } = await adminDb()
    .from('platform_features')
    .select(FEATURE_FIELDS)
    .in('id', featureIds);

  if (featErr) throw featErr;
  const featureById = new Map((features ?? []).map((f) => [f.id, f]));

  return rows.map((r: OverrideRow) => {
    const f = featureById.get(r.feature_id);
    return {
      ...r,
      ...(f
        ? {
            feature_key: f.key,
            feature_name: f.name,
            feature_type: f.feature_type as FeatureType,
            entitlement_scope: f.entitlement_scope as EntitlementScope,
            unit: f.unit,
          }
        : {}),
    };
  });
};

export const resolveEffectiveEntitlements = async (
  subscription: PlatformSubscription | null,
  overrides: PlatformSubscriptionOverride[],
): Promise<EffectiveEntitlement[]> => {
  const features = await fetchActiveFeatures();

  if (!subscription || subscription.effective_status !== 'active') {
    return features.map((f) => ({
      feature_id: f.id,
      feature_key: f.key,
      feature_name: f.name,
      feature_type: f.feature_type as FeatureType,
      entitlement_scope: f.entitlement_scope as EntitlementScope,
      unit: f.unit,
      is_enabled: false,
      limit_value: null,
      unlimited: false,
      source: 'default_disabled',
    }));
  }

  const planMap = await fetchPlanEntitlementMap(subscription.plan_version_id);
  const overrideMap = new Map(overrides.map((o) => [o.feature_id, o]));

  return features.map((f) => {
    const override = overrideMap.get(f.id);
    const planEnt = planMap.get(f.id);
    const source = override ? 'override' : planEnt ? 'plan' : 'default_disabled';
    const isEnabled = override ? override.is_enabled : (planEnt?.is_enabled ?? false);
    const limitValue = !isEnabled
      ? null
      : override
        ? override.limit_value
        : (planEnt?.limit_value ?? null);

    return {
      feature_id: f.id,
      feature_key: f.key,
      feature_name: f.name,
      feature_type: f.feature_type as FeatureType,
      entitlement_scope: f.entitlement_scope as EntitlementScope,
      unit: f.unit,
      is_enabled: isEnabled,
      limit_value: limitValue,
      unlimited: f.feature_type === 'limit' && isEnabled && limitValue === null,
      source,
    };
  });
};

const toUsageMetric = (
  ent: EffectiveEntitlement,
  used: number | null,
): ResourceUsageMetric => {
  const tracked = used !== null;
  const unlimited = ent.unlimited;
  const limit = ent.is_enabled ? ent.limit_value : 0;
  const remaining =
    !tracked || !ent.is_enabled || limit === null ? null : Math.max(0, limit - used);
  const exceeded =
    tracked && (!ent.is_enabled || (limit !== null && used > limit));

  return {
    feature_key: ent.feature_key,
    feature_name: ent.feature_name,
    entitlement_scope: ent.entitlement_scope,
    unit: ent.unit,
    is_enabled: ent.is_enabled,
    used,
    limit_value: ent.is_enabled ? ent.limit_value : null,
    remaining,
    unlimited,
    exceeded,
    tracked,
    source: ent.source,
  };
};

const fetchOwnedInstitutesForOwner = async (
  ownerAuthId: string,
): Promise<Array<{ id: string; code: string; name: string; status: string }>> => {
  const { data: memberships, error: memErr } = await adminDb()
    .from('institute_members')
    .select('id, institute_id')
    .eq('auth_id', ownerAuthId)
    .eq('status', 'active');

  if (memErr) throw memErr;
  if (!memberships || memberships.length === 0) return [];

  const memberIds = memberships.map((m) => m.id);
  const { data: institutes, error: instErr } = await adminDb()
    .from('institutes')
    .select('id, code, name, status, owner_member_id')
    .in('owner_member_id', memberIds)
    .neq('status', 'deactivated')
    .order('created_at', { ascending: true });

  if (instErr) throw instErr;
  return (institutes ?? []).map((i) => ({
    id: i.id,
    code: i.code,
    name: i.name,
    status: i.status,
  }));
};

export const buildOwnerUsageReport = async (
  ownerAuthId: string,
  subscriptionStatus: OwnerSubscriptionOverview['subscription_status'],
  entitlements: EffectiveEntitlement[],
): Promise<Omit<OwnerUsageReport, 'access_mode'>> => {
  const ownedInstitutes = await fetchOwnedInstitutesForOwner(ownerAuthId);
  const instituteIds = ownedInstitutes.map((i) => i.id);

  const branchCountByInst = new Map<string, number>();
  const employeeCountByInst = new Map<string, number>();
  const professorCountByInst = new Map<string, number>();
  const customRoleCountByInst = new Map<string, number>();
  const studentCountByInst = new Map<string, number>();
  const sessionCountByInst = new Map<string, number>();
  const courseCountByInst = new Map<string, number>();
  const subjectCountByInst = new Map<string, number>();
  const batchCountByInst = new Map<string, number>();
  const classroomCountByInst = new Map<string, number>();
  const assignmentCountByInst = new Map<string, number>();
  const examCountByInst = new Map<string, number>();
  const enquiryCountByInst = new Map<string, number>();
  const enrollmentCountByInst = new Map<string, number>();
  const commTemplateCountByInst = new Map<string, number>();
  const commSenderCountByInst = new Map<string, number>();
  const storageBytesByInst = new Map<string, number>();

  const bump = (map: Map<string, number>, rows: Array<{ institute_id: string }> | null) => {
    for (const row of rows ?? []) {
      map.set(row.institute_id, (map.get(row.institute_id) ?? 0) + 1);
    }
  };

  if (instituteIds.length > 0) {
    const [
      { data: branches, error: bErr },
      { data: employees, error: eErr },
      { data: professors, error: pErr },
      { data: customRoles, error: rErr },
      { data: students, error: sErr },
      { data: sessions, error: sesErr },
      { data: courses, error: cErr },
      { data: subjects, error: subErr },
      { data: batches, error: batErr },
      { data: classrooms, error: clsErr },
      { data: assignments, error: asgErr },
      { data: exams, error: exErr },
      { data: enquiries, error: enqErr },
      { data: enrollments, error: enrErr },
      { data: commTemplates, error: tplErr },
      { data: commSenders, error: sndErr },
      { data: storageRows, error: stErr },
    ] = await Promise.all([
      adminDb()
        .from('institute_branches')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .eq('status', 'active'),
      adminDb()
        .from('institute_employees')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .eq('status', 'active'),
      adminDb()
        .from('institute_professors')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .eq('status', 'active'),
      adminDb()
        .from('institute_roles')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .is('system_key', null)
        .eq('status', 'active'),
      adminDb()
        .from('students')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .eq('status', 'active'),
      adminDb()
        .from('academic_sessions')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .in('status', ['upcoming', 'active', 'completed']),
      adminDb()
        .from('academic_courses')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .eq('status', 'active'),
      adminDb()
        .from('academic_subjects')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .eq('status', 'active'),
      adminDb()
        .from('academic_batches')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .in('status', ['upcoming', 'active']),
      adminDb()
        .from('institute_classrooms')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .eq('status', 'active'),
      adminDb()
        .from('academic_assignments')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .in('status', ['draft', 'published']),
      adminDb()
        .from('academic_exams')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .in('status', ['draft', 'scheduled', 'in_progress']),
      adminDb()
        .from('student_enquiries')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .in('status', ['new', 'contacted', 'interested', 'follow_up']),
      adminDb()
        .from('student_enrollments')
        .select('institute_id')
        .in('institute_id', instituteIds)
        .in('status', ['active', 'on_hold']),
      adminDb()
        .from('communication_templates')
        .select('institute_id, template_key, channel, language')
        .eq('ownership_model', 'institute')
        .in('institute_id', instituteIds)
        .in('status', ['draft', 'active']),
      adminDb()
        .from('communication_sender_identities')
        .select('institute_id')
        .eq('ownership_model', 'institute')
        .in('institute_id', instituteIds)
        .in('activation_status', ['inactive', 'active']),
      adminDb().rpc('service_get_institute_storage_bytes' as never, {
        p_institute_ids: instituteIds,
      } as never),
    ]);

    if (bErr) throw bErr;
    if (eErr) throw eErr;
    if (pErr) throw pErr;
    if (rErr) throw rErr;
    if (sErr) throw sErr;
    if (sesErr) throw sesErr;
    if (cErr) throw cErr;
    if (subErr) throw subErr;
    if (batErr) throw batErr;
    if (clsErr) throw clsErr;
    if (asgErr) throw asgErr;
    if (exErr) throw exErr;
    if (enqErr) throw enqErr;
    if (enrErr) throw enrErr;
    if (tplErr) throw tplErr;
    if (sndErr) throw sndErr;
    if (stErr) throw stErr;

    bump(branchCountByInst, branches);
    bump(employeeCountByInst, employees);
    bump(professorCountByInst, professors);
    bump(customRoleCountByInst, customRoles);
    bump(studentCountByInst, students);
    bump(sessionCountByInst, sessions);
    bump(courseCountByInst, courses);
    bump(subjectCountByInst, subjects);
    bump(batchCountByInst, batches);
    bump(classroomCountByInst, classrooms);
    bump(assignmentCountByInst, assignments);
    bump(examCountByInst, exams);
    bump(enquiryCountByInst, enquiries);
    bump(enrollmentCountByInst, enrollments);

    // Deduplicate communication templates by logical key (template_key + channel + language)
    const seenLogicalTemplates = new Set<string>();
    for (const row of commTemplates ?? []) {
      if (!row.institute_id) continue;
      const logicalKey = `${row.institute_id}::${row.template_key}::${row.channel}::${row.language}`;
      if (seenLogicalTemplates.has(logicalKey)) continue;
      seenLogicalTemplates.add(logicalKey);
      commTemplateCountByInst.set(
        row.institute_id,
        (commTemplateCountByInst.get(row.institute_id) ?? 0) + 1,
      );
    }
    bump(
      commSenderCountByInst,
      (commSenders ?? []).filter((r): r is { institute_id: string } => Boolean(r.institute_id)),
    );
    for (const row of (storageRows ?? []) as Array<{ institute_id: string; used_bytes: number | string }>) {
      storageBytesByInst.set(row.institute_id, Number(row.used_bytes));
    }
  }

  const countByKey: Record<string, Map<string, number>> = {
    'branches.limit': branchCountByInst,
    'employees.limit': employeeCountByInst,
    'professors.limit': professorCountByInst,
    'custom_roles.limit': customRoleCountByInst,
    'students.limit': studentCountByInst,
    'academic_sessions.limit': sessionCountByInst,
    'courses.limit': courseCountByInst,
    'subjects.limit': subjectCountByInst,
    'batches.limit': batchCountByInst,
    'classrooms.limit': classroomCountByInst,
    'assignments.limit': assignmentCountByInst,
    'examinations.limit': examCountByInst,
    'enquiries.limit': enquiryCountByInst,
    'enrollments.limit': enrollmentCountByInst,
    'communication.templates.limit': commTemplateCountByInst,
    'communication.senders.limit': commSenderCountByInst,
    'storage.bytes.limit': storageBytesByInst,
  };

  const limitEntitlements = entitlements.filter((e) => e.feature_type === 'limit');
  const ownerLimitEnts = limitEntitlements.filter((e) => e.entitlement_scope === 'owner');
  const instituteLimitEnts = limitEntitlements.filter((e) => e.entitlement_scope === 'institute');

  const ownerLimits = ownerLimitEnts.map((ent) =>
    toUsageMetric(ent, ent.feature_key === 'institutes.limit' ? ownedInstitutes.length : null),
  );

  const institutes: InstituteUsageBreakdown[] = ownedInstitutes.map((inst) => ({
    institute_id: inst.id,
    code: inst.code,
    name: inst.name,
    status: inst.status,
    limits: instituteLimitEnts.map((ent) => {
      const counter = countByKey[ent.feature_key];
      const used = counter ? counter.get(inst.id) ?? 0 : null;
      return toUsageMetric(ent, used);
    }),
  }));

  return {
    owner_auth_id: ownerAuthId,
    subscription_status: subscriptionStatus,
    owner_limits: ownerLimits,
    institutes,
  };
};

const resolveOverviewWithClient = async (
  subDb: DbClientLike,
  ownerAuthId: string,
): Promise<OwnerSubscriptionOverview> => {
  const { data: rows, error } = await subDb
    .from('platform_subscriptions')
    .select(SUB_FIELDS)
    .eq('owner_auth_id', ownerAuthId)
    .order('starts_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) throw error;

  const subRows = rows ?? [];
  const planMetaMap = await fetchPlanMetaByVersionIds(subRows.map((r) => r.plan_version_id));
  const subs = subRows.map((r) => toSubscription(r, planMetaMap.get(r.plan_version_id)));

  const current = subs.find((s) => s.effective_status === 'active') ?? null;
  const upcoming = subs
    .filter((s) => s.effective_status === 'scheduled')
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  const latest = subs[0] ?? null;

  let subscriptionStatus: OwnerSubscriptionOverview['subscription_status'] = 'unsubscribed';
  if (current) {
    subscriptionStatus = 'active';
  } else if (latest) {
    subscriptionStatus =
      latest.effective_status === 'cancelled' ? 'cancelled' : 'expired';
  }

  const overrides = current ? await fetchOverridesForSubscription(subDb, current.id) : [];
  const entitlements = await resolveEffectiveEntitlements(current, overrides);
  const usage = await buildOwnerUsageReport(ownerAuthId, subscriptionStatus, entitlements);
  const accessMode = deriveSubscriptionAccessMode({
    businessOperationsEnabled: Boolean(current),
    instituteStatus: 'active',
    subscriptionStatus,
  });

  return {
    owner_auth_id: ownerAuthId,
    subscription_status: subscriptionStatus,
    access_mode: accessMode,
    current_subscription: current,
    upcoming_subscriptions: upcoming,
    latest_subscription: latest,
    overrides,
    entitlements,
    usage: { ...usage, access_mode: accessMode },
  };
};

// ---------------------------------------------------------------------------
// Owner-Scoped Reads (RLS-enforced via userDb)
// ---------------------------------------------------------------------------

export const verifyCallerOwnsInstitute = async (
  accessToken: string,
  authId: string,
  instituteId: string,
): Promise<boolean> => {
  const db = userDb(accessToken);
  const [{ data: inst, error: instErr }, { data: member, error: memErr }] = await Promise.all([
    db.from('institutes').select('id, owner_member_id, status').eq('id', instituteId).maybeSingle(),
    db
      .from('institute_members')
      .select('id, status')
      .eq('institute_id', instituteId)
      .eq('auth_id', authId)
      .eq('status', 'active')
      .maybeSingle(),
  ]);

  if (instErr || memErr) return false;
  if (!inst || !member || inst.status === 'deactivated') return false;
  return inst.owner_member_id === member.id;
};

export const getOwnerOverviewForOwner = (
  accessToken: string,
  ownerAuthId: string,
): Promise<OwnerSubscriptionOverview> =>
  resolveOverviewWithClient(userDb(accessToken), ownerAuthId);

export const listOwnerSubscriptionHistory = async (
  accessToken: string,
  ownerAuthId: string,
  filters: { status?: SubscriptionStatus; limit: number; offset: number },
): Promise<{ subscriptions: PlatformSubscription[]; total: number }> => {
  let query = userDb(accessToken)
    .from('platform_subscriptions')
    .select(SUB_FIELDS, { count: 'exact' })
    .eq('owner_auth_id', ownerAuthId)
    .order('starts_at', { ascending: false })
    .order('created_at', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  }

  const { data, count, error } = await query;
  if (error) throw error;
  const rows = data ?? [];
  const planMap = await fetchPlanMetaByVersionIds(rows.map((r) => r.plan_version_id));

  return {
    subscriptions: rows.map((r) => toSubscription(r, planMap.get(r.plan_version_id))),
    total: count ?? rows.length,
  };
};

// ---------------------------------------------------------------------------
// Institute-Scoped Snapshot (Member-safe via RPC; Server-side via adminDb)
// ---------------------------------------------------------------------------

interface RawInstituteSnapshot {
  institute_id: string;
  institute_status: string;
  owner_auth_id: string | null;
  subscription_status: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  is_effective: boolean;
  business_operations_enabled: boolean;
  subscription: {
    id: string;
    billing_interval: BillingInterval;
    starts_at: string;
    ends_at: string;
    status: string;
    plan: { code: string; name: string };
  } | null;
  entitlements: EffectiveEntitlement[];
  usage: Record<string, number>;
}

const formatInstituteSnapshot = (
  raw: RawInstituteSnapshot,
): InstituteEntitlementSnapshot => {
  const usageMetrics = raw.entitlements
    .filter((e) => e.feature_type === 'limit' && e.entitlement_scope === 'institute')
    .filter((e) => Object.prototype.hasOwnProperty.call(raw.usage, e.feature_key))
    .map((ent) => {
      const used = Object.prototype.hasOwnProperty.call(raw.usage, ent.feature_key)
        ? raw.usage[ent.feature_key]!
        : null;
      return toUsageMetric(ent, used);
    });

  return {
    institute_id: raw.institute_id,
    institute_status: raw.institute_status,
    subscription_status: raw.subscription_status,
    access_mode: deriveSubscriptionAccessMode({
      businessOperationsEnabled: raw.business_operations_enabled,
      instituteStatus: raw.institute_status,
      subscriptionStatus: raw.subscription_status,
    }),
    is_effective: raw.is_effective,
    business_operations_enabled: raw.business_operations_enabled,
    subscription: raw.subscription,
    entitlements: raw.entitlements,
    usage: usageMetrics,
  };
};

export const getInstituteSnapshotForMember = async (
  accessToken: string,
  instituteId: string,
): Promise<InstituteEntitlementSnapshot> => {
  const { data, error } = await userDb(accessToken).rpc('get_institute_entitlement_snapshot', {
    p_institute_id: instituteId,
  });

  if (error) mapPgError(error);
  return formatInstituteSnapshot(data as unknown as RawInstituteSnapshot);
};

export const getInstituteSnapshotServer = async (
  instituteId: string,
): Promise<InstituteEntitlementSnapshot | null> => {
  const { data, error } = await adminDb().rpc('get_institute_entitlement_snapshot_internal', {
    p_institute_id: instituteId,
  });

  if (error) {
    if (error.code === 'P0002') return null;
    throw error;
  }
  return formatInstituteSnapshot(data as unknown as RawInstituteSnapshot);
};

export const getOwnerOverviewServer = (ownerAuthId: string): Promise<OwnerSubscriptionOverview> =>
  resolveOverviewWithClient(adminDb(), ownerAuthId);

// ---------------------------------------------------------------------------
// Batch Workspace-State Enrichment for Institute Listings
// ---------------------------------------------------------------------------

export interface ResolvedWorkspaceState {
  subscription_status: 'unsubscribed' | 'active' | 'expired' | 'cancelled';
  crm_dashboard_access: boolean;
  business_operations_enabled: boolean;
}

export const resolveWorkspaceStatesForInstitutes = async (
  institutes: Array<{ id: string; owner_member_id: string; status: string }>,
): Promise<Map<string, ResolvedWorkspaceState>> => {
  const result = new Map<string, ResolvedWorkspaceState>();
  if (institutes.length === 0) return result;

  const ownerMemberIds = [...new Set(institutes.map((i) => i.owner_member_id))];
  const { data: members, error: memErr } = await adminDb()
    .from('institute_members')
    .select('id, auth_id')
    .in('id', ownerMemberIds);

  if (memErr) throw memErr;

  const ownerAuthByMember = new Map(
    (members ?? [])
      .filter((m): m is { id: string; auth_id: string } => m.auth_id !== null)
      .map((m) => [m.id, m.auth_id]),
  );

  const ownerAuthIds = [...new Set(ownerAuthByMember.values())];
  const subsByOwner = new Map<string, PlatformSubscription[]>();

  if (ownerAuthIds.length > 0) {
    const { data: subs, error: subErr } = await adminDb()
      .from('platform_subscriptions')
      .select(SUB_FIELDS)
      .in('owner_auth_id', ownerAuthIds)
      .order('starts_at', { ascending: false })
      .order('created_at', { ascending: false });

    if (subErr) throw subErr;

    for (const row of subs ?? []) {
      const list = subsByOwner.get(row.owner_auth_id) ?? [];
      list.push(toSubscription(row));
      subsByOwner.set(row.owner_auth_id, list);
    }
  }

  for (const inst of institutes) {
    const ownerAuthId = ownerAuthByMember.get(inst.owner_member_id);
    const ownerSubs = ownerAuthId ? (subsByOwner.get(ownerAuthId) ?? []) : [];
    const activeSub = ownerSubs.find((s) => s.effective_status === 'active');

    if (activeSub) {
      result.set(inst.id, {
        subscription_status: 'active',
        crm_dashboard_access: true,
        business_operations_enabled: inst.status === 'active',
      });
      continue;
    }

    const latestStarted = ownerSubs.find(
      (s) => new Date(s.starts_at).getTime() <= Date.now(),
    );
    if (latestStarted) {
      result.set(inst.id, {
        subscription_status:
          latestStarted.effective_status === 'cancelled' ? 'cancelled' : 'expired',
        crm_dashboard_access: true,
        business_operations_enabled: false,
      });
      continue;
    }

    result.set(inst.id, {
      subscription_status: 'unsubscribed',
      crm_dashboard_access: true,
      business_operations_enabled: false,
    });
  }

  return result;
};

// ---------------------------------------------------------------------------
// Platform Admin Persistence & Lifecycle RPCs
// ---------------------------------------------------------------------------

export const listSubscriptionsForAdmin = async (
  accessToken: string,
  filters: {
    owner_auth_id?: string;
    status?: SubscriptionStatus;
    billing_interval?: BillingInterval;
    limit: number;
    offset: number;
  },
): Promise<{ subscriptions: PlatformSubscription[]; total: number }> => {
  let query = userDb(accessToken)
    .from('platform_subscriptions')
    .select(SUB_FIELDS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.owner_auth_id) query = query.eq('owner_auth_id', filters.owner_auth_id);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.billing_interval) query = query.eq('billing_interval', filters.billing_interval);

  const { data, count, error } = await query;
  if (error) throw error;
  const rows = data ?? [];
  const planMap = await fetchPlanMetaByVersionIds(rows.map((r) => r.plan_version_id));

  return {
    subscriptions: rows.map((r) => toSubscription(r, planMap.get(r.plan_version_id))),
    total: count ?? rows.length,
  };
};

export const getSubscriptionDetailForAdmin = async (
  accessToken: string,
  subscriptionId: string,
): Promise<PlatformSubscriptionDetail | null> => {
  const db = userDb(accessToken);
  const { data: row, error } = await db
    .from('platform_subscriptions')
    .select(SUB_FIELDS)
    .eq('id', subscriptionId)
    .maybeSingle();

  if (error) throw error;
  if (!row) return null;

  const planMap = await fetchPlanMetaByVersionIds([row.plan_version_id]);
  const subscription = toSubscription(row, planMap.get(row.plan_version_id));
  const overrides = await fetchOverridesForSubscription(db, subscription.id);
  const effective_entitlements = await resolveEffectiveEntitlements(subscription, overrides);

  return {
    subscription,
    overrides,
    effective_entitlements,
  };
};

export const getOwnerOverviewForAdmin = (
  accessToken: string,
  ownerAuthId: string,
): Promise<OwnerSubscriptionOverview> =>
  resolveOverviewWithClient(userDb(accessToken), ownerAuthId);

export const activateOwnerSubscriptionRpc = async (
  accessToken: string | null,
  input: {
    ownerAuthId: string;
    planVersionId: string;
    paymentConfirmed: boolean;
    paymentReference: string;
    agreedPrice?: number;
    startsAt?: string;
  },
): Promise<PlatformSubscription> => {
  const params = {
    p_owner_auth_id: input.ownerAuthId,
    p_plan_version_id: input.planVersionId,
    p_payment_confirmed: input.paymentConfirmed,
    p_payment_reference: input.paymentReference,
    p_agreed_price: input.agreedPrice,
    p_starts_at: input.startsAt,
  };
  const { data, error } = accessToken
    ? await userDb(accessToken).rpc('activate_owner_subscription', params)
    : await adminDb().rpc('service_activate_owner_subscription', params);

  if (error) mapPgError(error);
  const row = data as unknown as SubRow;
  const planMap = await fetchPlanMetaByVersionIds([row.plan_version_id]);
  return toSubscription(row, planMap.get(row.plan_version_id));
};

export const claimOwnerTrialRpc = async (ownerAuthId: string) => {
  const { data, error } = await adminDb().rpc('service_claim_owner_trial', {
    p_owner_auth_id: ownerAuthId,
  });

  if (error) mapPgError(error);
  const result = data as {
    already_claimed?: boolean;
    claim_id: string;
    subscription_id: string;
    claimed_at: string;
    trial_ends_at: string;
  };
  return {
    activated: result.already_claimed !== true,
    claim_id: result.claim_id,
    subscription_id: result.subscription_id,
    claimed_at: result.claimed_at,
    trial_ends_at: result.trial_ends_at,
  };
};

export const renewOwnerSubscriptionRpc = async (
  accessToken: string | null,
  input: {
    subscriptionId: string;
    planVersionId?: string;
    paymentConfirmed: boolean;
    paymentReference: string;
    agreedPrice?: number;
  },
): Promise<PlatformSubscription> => {
  const params = {
    p_subscription_id: input.subscriptionId,
    p_plan_version_id: input.planVersionId,
    p_payment_confirmed: input.paymentConfirmed,
    p_payment_reference: input.paymentReference,
    p_agreed_price: input.agreedPrice,
  };
  const { data, error } = accessToken
    ? await userDb(accessToken).rpc('renew_owner_subscription', params)
    : await adminDb().rpc('service_renew_owner_subscription', params);

  if (error) mapPgError(error);
  const row = data as unknown as SubRow;
  const planMap = await fetchPlanMetaByVersionIds([row.plan_version_id]);
  return toSubscription(row, planMap.get(row.plan_version_id));
};

export const cancelOwnerSubscriptionRpc = async (
  accessToken: string,
  input: {
    subscriptionId: string;
    reason: string;
    cancelScheduledRenewals: boolean;
  },
): Promise<PlatformSubscription> => {
  const { data, error } = await userDb(accessToken).rpc('cancel_owner_subscription', {
    p_subscription_id: input.subscriptionId,
    p_reason: input.reason,
    p_cancel_scheduled_renewals: input.cancelScheduledRenewals,
  });

  if (error) mapPgError(error);
  const row = data as unknown as SubRow;
  const planMap = await fetchPlanMetaByVersionIds([row.plan_version_id]);
  return toSubscription(row, planMap.get(row.plan_version_id));
};

export const syncSubscriptionLifecyclesRpc = async (
  db: ReturnType<typeof userDb> | ReturnType<typeof adminDb>,
  ownerAuthId?: string,
): Promise<LifecycleSyncResult> => {
  const { data, error } = await db.rpc('sync_platform_subscription_lifecycles', {
    p_owner_auth_id: ownerAuthId,
  });

  if (error) mapPgError(error);
  return data as unknown as LifecycleSyncResult;
};

export const listSubscriptionOverridesForAdmin = async (
  accessToken: string,
  subscriptionId: string,
): Promise<PlatformSubscriptionOverride[] | null> => {
  const db = userDb(accessToken);
  const { data: sub, error: subErr } = await db
    .from('platform_subscriptions')
    .select('id')
    .eq('id', subscriptionId)
    .maybeSingle();

  if (subErr) throw subErr;
  if (!sub) return null;

  return fetchOverridesForSubscription(db, subscriptionId);
};

export const upsertSubscriptionOverrideRpc = async (
  accessToken: string,
  input: {
    subscriptionId: string;
    featureId: string;
    isEnabled: boolean;
    limitValue: number | null;
    reason: string;
  },
): Promise<PlatformSubscriptionOverride> => {
  const db = userDb(accessToken);
  const { data, error } = await db.rpc('upsert_subscription_override', {
    p_subscription_id: input.subscriptionId,
    p_feature_id: input.featureId,
    p_is_enabled: input.isEnabled,
    p_limit_value: input.limitValue as unknown as number,
    p_reason: input.reason,
  });

  if (error) mapPgError(error);
  const row = data as unknown as OverrideRow;

  const { data: feature } = await adminDb()
    .from('platform_features')
    .select(FEATURE_FIELDS)
    .eq('id', row.feature_id)
    .maybeSingle();

  return {
    ...row,
    ...(feature
      ? {
          feature_key: feature.key,
          feature_name: feature.name,
          feature_type: feature.feature_type as FeatureType,
          entitlement_scope: feature.entitlement_scope as EntitlementScope,
          unit: feature.unit,
        }
      : {}),
  };
};

export const deleteSubscriptionOverrideRpc = async (
  accessToken: string,
  input: {
    subscriptionId: string;
    featureId: string;
    reason: string;
  },
): Promise<void> => {
  const { error } = await userDb(accessToken).rpc('delete_subscription_override', {
    p_subscription_id: input.subscriptionId,
    p_feature_id: input.featureId,
    p_reason: input.reason,
  });

  if (error) mapPgError(error);
};
