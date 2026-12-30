import { adminDb } from '../../../config/db.js';
import { subscriptionsService } from '../../platform/subscriptions/subscriptions.service.js';
import type { Channel } from '../settings/policy.js';
import type { OwnershipModel } from '../providers/registry.js';
import { resolveInstituteChannelProvider } from '../providers/resolver.service.js';

const channelKey = {
  email: 'communication.email',
  sms: 'communication.sms',
  whatsapp: 'communication.whatsapp',
} as const;

export async function resolveCommunicationEntitlements(instituteId: string) {
  const snapshot = await subscriptionsService.resolveEffectiveForInstitute(instituteId);
  const { data: version, error } = snapshot?.subscription
    ? await adminDb()
        .from('platform_subscriptions')
        .select('plan_version_id, starts_at, ends_at')
        .eq('id', snapshot.subscription.id)
        .maybeSingle()
    : { data: null, error: null };
  if (error) throw error;
  const byKey = new Map((snapshot?.entitlements ?? []).map((entitlement) => [entitlement.feature_key, entitlement]));
  const channels = await Promise.all((['email', 'sms', 'whatsapp'] as const).map(async (channel) => {
    const prefix = channelKey[channel];
    const enabled = byKey.get(`${prefix}.enabled`);
    const monthlyIncluded = byKey.get(`${prefix}.monthly_allowance`);
    const trialIncluded = channel === 'email' ? byKey.get('communication.email.trial_allowance') : undefined;
    const isTrialEmail =
      channel === 'email' &&
      trialIncluded?.is_enabled === true &&
      monthlyIncluded?.is_enabled !== true;
    const included = isTrialEmail ? trialIncluded : monthlyIncluded;
    const period = isTrialEmail ? ('trial_period' as const) : ('institute_calendar_month' as const);
    const managed = byKey.get(`${prefix}.managed_provider`);
    const institute = byKey.get(`${prefix}.institute_provider`);
    const allowed = snapshot?.business_operations_enabled === true && enabled?.is_enabled === true;
    const provider = await resolveInstituteChannelProvider(instituteId, channel);
    return {
      channel,
      enabled: allowed,
      ownership: {
        managed: allowed && managed?.is_enabled === true,
        institute: allowed && institute?.is_enabled === true,
      },
      included_monthly_allowance: {
        configured: allowed && included?.is_enabled === true,
        limit: allowed && included?.is_enabled === true ? included.limit_value : null,
        unlimited: allowed && included?.is_enabled === true && included.limit_value === null,
        remaining: null,
        source: allowed && included?.is_enabled ? included.source : 'default_disabled',
        period,
      },
      source: allowed && enabled ? enabled.source : 'default_disabled',
      provider_account: {
        available: provider.available,
        simulated_available: provider.simulated_available,
        provider: provider.provider ?? null,
        ownership_model: provider.ownership_model ?? null,
        reason: provider.reason,
      },
      unavailable_reason: !snapshot || !snapshot.business_operations_enabled
        ? 'SUBSCRIPTION_INACTIVE'
        : !enabled?.is_enabled ? 'CHANNEL_ENTITLEMENT_DISABLED' : null,
    };
  }));
  const prepaid = byKey.get('communication.prepaid_credits.enabled');
  return {
    institute_id: instituteId,
    subscription_status: snapshot?.subscription_status ?? 'unsubscribed',
    subscription_id: snapshot?.subscription?.id ?? null,
    plan_version_id: version?.plan_version_id ?? null,
    subscription_starts_at: version?.starts_at ?? null,
    subscription_ends_at: version?.ends_at ?? null,
    business_operations_enabled: snapshot?.business_operations_enabled ?? false,
    prepaid_credits_eligible: snapshot?.business_operations_enabled === true && prepaid?.is_enabled === true,
    prepaid_credits_source: prepaid?.is_enabled ? prepaid.source : 'default_disabled',
    channels,
    actual_allowance_remaining_available: false,
    credit_balance_available: false,
  };
}

export function isCommunicationEntitled(
  snapshot: Awaited<ReturnType<typeof resolveCommunicationEntitlements>>,
  channel: Exclude<Channel, 'in_app'>,
  ownership: OwnershipModel,
): boolean {
  const effective = snapshot.channels.find((entry) => entry.channel === channel);
  return effective?.enabled === true && effective.ownership[ownership] === true;
}
