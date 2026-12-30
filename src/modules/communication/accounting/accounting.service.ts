import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { isCommunicationEntitled, resolveCommunicationEntitlements } from '../pricing/entitlements.service.js';
import { resolveCommunicationPrice } from '../pricing/prices.service.js';

/* Supabase generated types are synchronized at the end of this task; service-only RPCs are kept local to this module meanwhile. */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Channel = 'email' | 'sms' | 'whatsapp';

export async function resolveCommunicationUsagePeriod(instituteId: string, channel: Channel, at = new Date(), isTest = false) {
  const db = adminDb() as any;
  const entitlements = await resolveCommunicationEntitlements(instituteId);
  const channelEntitlement = entitlements.channels.find((entry) => entry.channel === channel);
  // A missing/disabled allowance feature is zero; null means the approved unlimited representation.
  const limit = channelEntitlement?.included_monthly_allowance.configured
    ? channelEntitlement.included_monthly_allowance.limit
    : 0;
  const isTrialPeriod = channelEntitlement?.included_monthly_allowance.period === 'trial_period';
  const { data, error } = await db.rpc('service_resolve_communication_usage_period', {
    p_institute_id: instituteId,
    p_channel: channel,
    p_at: at.toISOString(),
    p_included_allowance_limit: limit,
    p_subscription_id: entitlements.subscription_id,
    p_plan_version_id: entitlements.plan_version_id,
    p_is_test: isTest,
    p_period_type: isTrialPeriod ? 'trial_period' : 'calendar_month',
    p_period_start: isTrialPeriod ? entitlements.subscription_starts_at : null,
    p_period_end: isTrialPeriod ? entitlements.subscription_ends_at : null,
  });
  if (error) {
    if (error.message?.includes('CHANGED_DURING_PERIOD')) {
      throw new AppError(409, 'COMMUNICATION_ALLOWANCE_POLICY_CHANGE_UNRESOLVED', 'The subscription allowance changed during this accounting period and requires an approved transition policy');
    }
    throw new AppError(500, 'COMMUNICATION_USAGE_PERIOD_FAILED', 'Communication usage period could not be resolved');
  }
  return data;
}

/** Reserve every delivery in one PostgreSQL transaction; any unaffordable item rolls the complete batch back. */
export async function reserveCommunicationDeliveries(input: {
  instituteId: string;
  isTest: boolean;
  deliveries: Array<{ deliveryId: string; channel: Channel; priceId: string; billableUnit: string; estimatedUnits: number }>;
}) {
  if (input.deliveries.length < 1 || input.deliveries.length > 500) {
    throw new AppError(400, 'COMMUNICATION_RESERVATION_BATCH_INVALID', 'Reservation batch must contain between 1 and 500 deliveries');
  }
  const entitlements = await resolveCommunicationEntitlements(input.instituteId);
  const periods = new Map<Channel, string>();
  for (const channel of new Set(input.deliveries.map((delivery) => delivery.channel))) {
    const period = await resolveCommunicationUsagePeriod(input.instituteId, channel, new Date(), input.isTest) as { id?: string } | null;
    if (!period?.id) throw new AppError(500, 'COMMUNICATION_USAGE_PERIOD_FAILED', 'Communication usage period could not be resolved');
    periods.set(channel, period.id);
  }
  const items = input.deliveries.map((delivery) => ({
    delivery_id: delivery.deliveryId,
    usage_period_id: periods.get(delivery.channel),
    price_id: delivery.priceId,
    billable_unit: delivery.billableUnit,
    estimated_units: delivery.estimatedUnits,
  }));
  const { data, error } = await (adminDb() as any).rpc('service_reserve_communication_usage_batch', {
    p_institute_id: input.instituteId,
    p_is_test: input.isTest,
    p_prepaid_credits_eligible: entitlements.prepaid_credits_eligible,
    p_items: items,
  });
  if (error) {
    const code = typeof error.message === 'string' ? error.message.match(/COMMUNICATION_[A-Z_]+/)?.[0] : undefined;
    if (code === 'COMMUNICATION_CREDITS_INSUFFICIENT') throw new AppError(409, code, 'Available communication allowance and prepaid credits do not cover the complete request');
    if (code === 'COMMUNICATION_ALLOWANCE_CHANGED_DURING_PERIOD' || code === 'COMMUNICATION_SUBSCRIPTION_CHANGED_DURING_PERIOD' || code === 'COMMUNICATION_USAGE_TIMEZONE_CHANGED_DURING_PERIOD') {
      throw new AppError(409, 'COMMUNICATION_ALLOWANCE_POLICY_CHANGE_UNRESOLVED', 'Accounting policy changed during the current period; no delivery reservation was created');
    }
    throw new AppError(409, code ?? 'COMMUNICATION_RESERVATION_REJECTED', 'Communication delivery reservation was rejected; no batch entries were committed');
  }
  return data;
}

/** Resolve server-owned managed email pricing and reserve any unreserved prepared rows. */
export async function reserveManagedEmailDeliveries(input: {
  instituteId: string;
  deliveryIds: string[];
}) {
  if (input.deliveryIds.length < 1 || input.deliveryIds.length > 500) {
    throw new AppError(400, 'COMMUNICATION_RESERVATION_BATCH_INVALID', 'Reservation batch must contain between 1 and 500 deliveries');
  }
  const db = adminDb() as any;
  const { data: deliveries, error: deliveryError } = await db.from('institute_notification_deliveries')
    .select('id,channel,provider,provider_ownership_model,is_simulated,usage_reservation_id')
    .eq('institute_id', input.instituteId).in('id', input.deliveryIds);
  if (deliveryError) throw new AppError(500, 'COMMUNICATION_RESERVATION_READ_FAILED', 'Prepared deliveries could not be verified');
  if (!Array.isArray(deliveries) || deliveries.length !== new Set(input.deliveryIds).size
    || deliveries.some((delivery: Record<string, unknown>) => delivery.channel !== 'email'
      || delivery.provider !== 'resend' || delivery.provider_ownership_model !== 'managed' || delivery.is_simulated !== false)) {
    throw new AppError(409, 'COMMUNICATION_DELIVERY_NOT_RESERVABLE', 'Only prepared StudentConnect-managed Resend email deliveries can be reserved');
  }

  const linkedReservationIds = deliveries.map((delivery: Record<string, unknown>) => delivery.usage_reservation_id).filter((id): id is string => typeof id === 'string');
  const reservations = linkedReservationIds.length
    ? await db.from('communication_usage_reservations').select('id,delivery_id,status,is_test')
      .eq('institute_id', input.instituteId).in('id', linkedReservationIds)
    : { data: [], error: null };
  if (reservations.error) throw new AppError(500, 'COMMUNICATION_RESERVATION_READ_FAILED', 'Existing delivery reservations could not be verified');
  const reservationById = new Map<string, Record<string, unknown>>((reservations.data ?? []).map((row: Record<string, unknown>) => [String(row.id), row]));
  const unreserved = deliveries.filter((delivery: Record<string, unknown>) => {
    if (typeof delivery.usage_reservation_id !== 'string') return true;
    const reservation = reservationById.get(delivery.usage_reservation_id);
    if (!reservation || reservation.delivery_id !== delivery.id || reservation.status !== 'reserved' || reservation.is_test !== false) {
      throw new AppError(409, 'COMMUNICATION_RESERVATION_NOT_ACTIVE', 'A prepared delivery has no active production-scope reservation');
    }
    return false;
  });
  if (!unreserved.length) return { reserved: 0, reused: deliveries.length };

  const entitlements = await resolveCommunicationEntitlements(input.instituteId);
  if (!isCommunicationEntitled(entitlements, 'email', 'managed')) {
    throw new AppError(403, 'EMAIL_ENTITLEMENT_DISABLED', 'Managed email preparation is not enabled for this institute');
  }
  const resolved = await resolveCommunicationPrice({
    channel: 'email', provider: 'resend', ownership: 'managed',
    category: 'standard', billableUnit: 'email_recipient',
  });
  if (!resolved.available || !resolved.price || resolved.price.selling_price_micro_paise === null) {
    throw new AppError(409, 'COMMUNICATION_PRICE_NOT_CONFIGURED', 'An effective managed Resend email price is unavailable');
  }
  const result = await reserveCommunicationDeliveries({
    instituteId: input.instituteId,
    isTest: false,
    deliveries: unreserved.map((delivery: Record<string, unknown>) => ({
      deliveryId: String(delivery.id), channel: 'email', priceId: resolved.price!.id,
      billableUnit: 'email_recipient', estimatedUnits: 1,
    })),
  });
  const newlyReserved = Array.isArray(result) ? result.filter((row: Record<string, unknown>) => row.already_reserved !== true).length : unreserved.length;
  return { reserved: newlyReserved, reused: deliveries.length - newlyReserved, priceId: resolved.price.id, priceVersion: resolved.price.version };
}

export async function getReadOnlyAccountingEstimate(instituteId: string, entitlements: Awaited<ReturnType<typeof resolveCommunicationEntitlements>>) {
  const db = adminDb() as any;
  const { data: institute, error: instituteError } = await db.from('institutes').select('timezone').eq('id', instituteId).maybeSingle();
  failDb(instituteError);
  if (!institute?.timezone) throw new AppError(409, 'INSTITUTE_TIMEZONE_UNAVAILABLE', 'Institute timezone is not configured');
  const { data: bounds, error: boundsError } = await db.rpc('service_communication_usage_period_bounds', { p_timezone: institute.timezone, p_at: new Date().toISOString() });
  failDb(boundsError);
  const currentBounds = bounds?.[0];
  if (!currentBounds?.period_start || !currentBounds?.period_end) throw new AppError(500, 'COMMUNICATION_USAGE_PERIOD_FAILED', 'Communication month boundaries could not be resolved');
  const { data: periods, error: periodsError } = await db.from('communication_usage_periods')
    .select('channel,period_type,included_allowance_limit,reserved_units,consumed_units,period_start,period_end,timezone_snapshot,subscription_id,plan_version_id')
    .eq('institute_id', instituteId).eq('is_test', false)
    .or(`and(period_type.eq.calendar_month,period_start.lt.${currentBounds.period_end},period_end.gt.${currentBounds.period_start})${entitlements.subscription_id ? `,and(period_type.eq.trial_period,subscription_id.eq.${entitlements.subscription_id})` : ''}`);
  failDb(periodsError);
  const { data: balance, error: balanceError } = await db.rpc('service_get_communication_accounting_reconciliation', { p_institute_id: instituteId, p_is_test: false });
  failDb(balanceError);
  const result: Record<string, { remaining: number | null; limit: number | null; configured: boolean; reserved: number; consumed: number; period_type: 'calendar_month' | 'trial_period'; period_start: string | null; period_end: string | null }> = {};
  for (const entry of entitlements.channels) {
    const isTrial = entry.included_monthly_allowance.period === 'trial_period';
    const expectedType = isTrial ? 'trial_period' : 'calendar_month';
    const period = (periods ?? []).find((row: Record<string, unknown>) => row.channel === entry.channel && (row.period_type ?? 'calendar_month') === expectedType);
    const configured = entry.included_monthly_allowance.configured;
    const limit = configured ? entry.included_monthly_allowance.limit : 0;
    if (period) {
      if (isTrial) {
        if (period.included_allowance_limit !== limit || period.plan_version_id !== entitlements.plan_version_id) {
          throw new AppError(409, 'COMMUNICATION_ALLOWANCE_POLICY_CHANGE_UNRESOLVED', 'The trial allowance changed during this period');
        }
      } else if (period.period_start !== currentBounds.period_start || period.period_end !== currentBounds.period_end
        || period.timezone_snapshot !== institute.timezone || period.included_allowance_limit !== limit
        || period.subscription_id !== entitlements.subscription_id || period.plan_version_id !== entitlements.plan_version_id) {
        throw new AppError(409, 'COMMUNICATION_ALLOWANCE_POLICY_CHANGE_UNRESOLVED', 'The subscription or institute timezone changed during this accounting period');
      }
    }
    const reserved = Number(period?.reserved_units ?? 0);
    const consumed = Number(period?.consumed_units ?? 0);
    result[entry.channel] = {
      limit,
      configured,
      reserved,
      consumed,
      remaining: limit === null ? null : Math.max(0, limit - reserved - consumed),
      period_type: expectedType,
      period_start: period?.period_start ?? (isTrial ? entitlements.subscription_starts_at : currentBounds.period_start),
      period_end: period?.period_end ?? (isTrial ? entitlements.subscription_ends_at : currentBounds.period_end),
    };
  }
  return { channels: result, available_credit_micro_paise: String((balance as Record<string, unknown> | null)?.available_balance_micro_paise ?? '0') };
}

const failDb = (error: { code?: string; message: string } | null): void => {
  if (error) throw new AppError(500, 'COMMUNICATION_ACCOUNTING_READ_FAILED', 'Communication accounting could not be loaded');
};

export async function getCommunicationUsage(
  instituteId: string,
  input: { channel?: Channel; from?: string; to?: string; limit: number; offset: number },
) {
  const db = adminDb() as any;
  let query = db.from('communication_usage_periods')
    .select('id,channel,period_start,period_end,timezone_snapshot,subscription_id,plan_version_id,included_allowance_limit,reserved_units,consumed_units,is_test,created_at', { count: 'exact' })
    .eq('institute_id', instituteId).eq('is_test', false)
    .order('period_start', { ascending: false }).range(input.offset, input.offset + input.limit - 1);
  if (input.channel) query = query.eq('channel', input.channel);
  if (input.from) query = query.gte('period_start', input.from);
  if (input.to) query = query.lt('period_start', input.to);
  const { data, error, count } = await query;
  failDb(error);
  return { periods: data ?? [], pagination: { limit: input.limit, offset: input.offset, total: count ?? 0 } };
}

export async function getCommunicationCreditBalance(instituteId: string) {
  const { data, error } = await (adminDb() as any).rpc('service_get_communication_accounting_reconciliation', {
    p_institute_id: instituteId, p_is_test: false,
  });
  failDb(error);
  const result = (data ?? {}) as Record<string, unknown>;
  return {
    currency: 'INR',
    available_balance_micro_paise: String(result.available_balance_micro_paise ?? '0'),
    reserved_balance_micro_paise: String(result.reserved_balance_micro_paise ?? '0'),
    outstanding_reservation_micro_paise: String(result.outstanding_reservation_micro_paise ?? '0'),
    accounting_consistent: result.consistent === true,
    checked_at: result.checked_at ?? null,
  };
}

export async function getCommunicationCreditLedger(
  instituteId: string,
  input: { type?: string; from?: string; to?: string; limit: number; offset: number },
) {
  const db = adminDb() as any;
  let query = db.from('communication_credit_ledger')
    .select('id,transaction_type,currency,amount_micro_paise,available_balance_delta_micro_paise,reserved_balance_delta_micro_paise,reservation_id,delivery_id,request_id,related_entry_id,reason,evidence_reference,created_at', { count: 'exact' })
    .eq('institute_id', instituteId).eq('is_test', false)
    .order('created_at', { ascending: false }).range(input.offset, input.offset + input.limit - 1);
  if (input.type) query = query.eq('transaction_type', input.type);
  if (input.from) query = query.gte('created_at', input.from);
  if (input.to) query = query.lt('created_at', input.to);
  const { data, error, count } = await query;
  failDb(error);
  const entries = (data ?? []).map((row: Record<string, unknown>) => ({
    ...row,
    amount_micro_paise: String(row.amount_micro_paise),
    available_balance_delta_micro_paise: String(row.available_balance_delta_micro_paise),
    reserved_balance_delta_micro_paise: String(row.reserved_balance_delta_micro_paise),
  }));
  return { entries, pagination: { limit: input.limit, offset: input.offset, total: count ?? 0 } };
}

export async function inspectCommunicationAccounting(instituteId: string, isTest: boolean) {
  const [balanceResult, usageResult, ledgerResult] = await Promise.all([
    (adminDb() as any).rpc('service_get_communication_accounting_reconciliation', { p_institute_id: instituteId, p_is_test: isTest }),
    (adminDb() as any).from('communication_usage_periods').select('*').eq('institute_id', instituteId).eq('is_test', isTest).order('period_start', { ascending: false }).limit(100),
    (adminDb() as any).from('communication_credit_ledger').select('id,transaction_type,amount_micro_paise,available_balance_delta_micro_paise,reserved_balance_delta_micro_paise,reservation_id,delivery_id,request_id,reason,evidence_reference,created_at').eq('institute_id', instituteId).eq('is_test', isTest).order('created_at', { ascending: false }).limit(100),
  ]);
  failDb(balanceResult.error); failDb(usageResult.error); failDb(ledgerResult.error);
  return { reconciliation: balanceResult.data, periods: usageResult.data ?? [], recent_ledger_entries: ledgerResult.data ?? [], is_test: isTest };
}
