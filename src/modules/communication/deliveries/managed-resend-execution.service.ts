import { adminDb } from '../../../config/db.js';
import { contacts, latestDecision, loadRecipient } from '../settings/consent.service.js';
import { loadSettings, readPreferences, type Subject } from '../settings/settings.service.js';
import { evaluateCommunicationEligibility, policyRestriction } from '../settings/eligibility.service.js';
import { resolveInstituteChannelProvider } from '../providers/resolver.service.js';
import { resolveSenderIdentity } from '../senders/resolver.service.js';
import { lookupProvider, validateProviderConfig, validateProviderCredentials } from '../providers/registry.js';
import { decryptStoredProviderCredentials } from '../providers/credentials.service.js';
import { isCommunicationEntitled, resolveCommunicationEntitlements } from '../pricing/entitlements.service.js';
import { category, type Recipient } from '../settings/policy.js';
import { emailSchema } from '../../../utils/validation.js';
import { loadAuthorizedResendAttachments, type ResendAttachment } from './email/attachments.js';

export type ManagedResendDeliveryContext = {
  id: string;
  institute_id: string;
  request_id: string | null;
  request_recipient_id: string | null;
  request_type: string | null;
  request_status: string | null;
  request_category: string | null;
  channel: string;
  provider: string;
  provider_config_id: string | null;
  provider_ownership_model: string;
  sender_identity_id: string | null;
  recipient_type: string;
  student_id: string | null;
  member_id: string | null;
  guardian_slot: number | null;
  destination_hash: string;
  destination_snapshot: string;
  usage_reservation_id: string | null;
  reservation_status: string | null;
  price_id: string | null;
  price_version: number | null;
  price_micro_paise: number | null;
  estimated_amount_micro_paise: number | null;
  currency: string | null;
  billable_unit: string | null;
  estimated_units: number | null;
  reserved_allowance_units: number | null;
  reserved_credit_micro_paise: number | null;
  is_simulated: boolean;
  attachment_refs?: unknown;
};

export type ManagedResendResolution =
  | { ok: true; credentials: Record<string, unknown>; sender: { fromAddress: string; fromName?: string; replyTo?: string }; attachments: ResendAttachment[] }
  | { ok: false; reason: string; status: 'suppressed' | 'failed' };

const blocked = (reason: string, status: 'suppressed' | 'failed' = 'suppressed'): ManagedResendResolution => ({ ok: false, reason, status });

async function validReservation(delivery: ManagedResendDeliveryContext): Promise<boolean> {
  if (!delivery.usage_reservation_id || !delivery.request_id || delivery.is_simulated
    || delivery.channel !== 'email' || delivery.provider !== 'resend'
    || delivery.provider_ownership_model !== 'managed' || delivery.reservation_status !== 'reserved'
    || !delivery.price_id || !delivery.price_version || delivery.price_micro_paise === null
    || delivery.estimated_amount_micro_paise === null || delivery.currency !== 'INR'
    || delivery.billable_unit !== 'email_recipient' || delivery.estimated_units !== 1) return false;

  const db = adminDb();
  const { data: reservation, error } = await db.from('communication_usage_reservations')
    .select('id,institute_id,request_id,delivery_id,price_id,price_version,channel,billable_unit,currency,price_micro_paise,estimated_units,reserved_allowance_units,reserved_credit_micro_paise,released_allowance_units,released_credit_micro_paise,status,is_test')
    .eq('institute_id', delivery.institute_id).eq('id', delivery.usage_reservation_id).maybeSingle();
  if (error || !reservation || reservation.status !== 'reserved' || reservation.is_test
    || reservation.delivery_id !== delivery.id || reservation.request_id !== delivery.request_id
    || reservation.price_id !== delivery.price_id || reservation.price_version !== delivery.price_version
    || reservation.channel !== 'email' || reservation.billable_unit !== 'email_recipient'
    || reservation.currency !== delivery.currency || reservation.price_micro_paise !== delivery.price_micro_paise
    || reservation.estimated_units !== delivery.estimated_units
    || reservation.reserved_allowance_units !== delivery.reserved_allowance_units
    || reservation.reserved_credit_micro_paise !== delivery.reserved_credit_micro_paise
    || reservation.released_allowance_units !== 0 || reservation.released_credit_micro_paise !== 0
    || reservation.reserved_allowance_units < 0 || reservation.reserved_allowance_units > reservation.estimated_units
    || reservation.reserved_credit_micro_paise !== (reservation.estimated_units - reservation.reserved_allowance_units) * reservation.price_micro_paise
    || delivery.estimated_amount_micro_paise !== delivery.estimated_units * delivery.price_micro_paise) return false;

  const { data: price, error: priceError } = await db.from('communication_prices')
    .select('id,version,channel,provider,provider_ownership_model,billable_unit,currency,selling_price_micro_paise')
    .eq('id', delivery.price_id).maybeSingle();
  return !priceError && Boolean(price && price.version === delivery.price_version
    && price.channel === 'email' && price.provider === 'resend'
    && price.provider_ownership_model === 'managed' && price.billable_unit === 'email_recipient'
    && price.currency === delivery.currency && price.selling_price_micro_paise === delivery.price_micro_paise);
}

/** Resolves current manual-request eligibility, exact provider/sender and encrypted credentials. */
export async function resolveManagedResendExecution(delivery: ManagedResendDeliveryContext): Promise<ManagedResendResolution> {
  try {
    if (delivery.channel !== 'email' || delivery.provider !== 'resend'
      || delivery.provider_ownership_model !== 'managed' || delivery.is_simulated
      || !delivery.provider_config_id || !delivery.sender_identity_id
      || !delivery.request_id || !delivery.request_recipient_id) return blocked('DELIVERY_SCOPE_INVALID');
    if (!await validReservation(delivery)) return blocked('ACCOUNTING_RESERVATION_INVALID');

    const db = adminDb();
    const { data: request, error: requestError } = await db.from('communication_requests')
      .select('request_type,status,scheduled_at,executed_at,category,channels,idempotency_key,audience_criteria')
      .eq('institute_id', delivery.institute_id).eq('id', delivery.request_id).maybeSingle();
    if (requestError) return blocked('REQUEST_CONTEXT_UNAVAILABLE', 'failed');
    const parsedCategory = category.safeParse(request?.category);
    const criteria = request?.audience_criteria && typeof request.audience_criteria === 'object'
      ? request.audience_criteria as Record<string, unknown> : {};
    const source = criteria.automatic_source && typeof criteria.automatic_source === 'object'
      ? criteria.automatic_source as Record<string, unknown> : null;
    const isAutomaticFeeReminder = request?.request_type === 'automated'
      && source?.event_type === 'fees.installment_reminder_due'
      && typeof source.event_id === 'string' && typeof source.occurrence_key === 'string'
      && typeof source.resource_id === 'string';
    const isManualRequest = Boolean(request && ['individual', 'bulk'].includes(request.request_type));
    const scheduledExecutionComplete = Boolean(request?.scheduled_at && request.executed_at);
    const requestStatusAllowsDelivery = Boolean(request && (
      ['published', 'processing', 'partially_completed', 'completed'].includes(request.status)
      || (request.status === 'queued' && request.executed_at)
    ));
    if (!request || (!isManualRequest && !isAutomaticFeeReminder)
      || !requestStatusAllowsDelivery || (request.scheduled_at && !scheduledExecutionComplete)
      || !Array.isArray(request.channels) || !request.channels.includes('email') || !parsedCategory.success) {
      return blocked('REQUEST_NOT_ELIGIBLE');
    }

    if (isAutomaticFeeReminder && source) {
      const sourceReference = criteria.source_reference && typeof criteria.source_reference === 'object'
        ? criteria.source_reference as Record<string, unknown> : {};
      if (sourceReference.resource_type !== 'fee_installment' || typeof source.event_id !== 'string'
        || typeof source.occurrence_key !== 'string' || typeof source.resource_id !== 'string'
        || source.resource_id !== sourceReference.resource_id || source.resource_id.length === 0
        || !['fee_upcoming', 'fee_overdue'].includes(String(source.reminder_category))
        || typeof source.deadline_revision !== 'string' || typeof source.interval_key !== 'string'
        || request.idempotency_key !== `auto:fees.installment_reminder_due:${source.occurrence_key}`) {
        return blocked('AUTOMATIC_EVENT_CONTEXT_INVALID');
      }
      const { data: eventRow, error: eventError } = await db.from('shared_outbox_events')
        .select('event_type,event_version,aggregate_type,aggregate_id,idempotency_key,institute_id')
        .eq('institute_id', delivery.institute_id).eq('id', source.event_id).maybeSingle();
      if (eventError) return blocked('AUTOMATIC_EVENT_CONTEXT_UNAVAILABLE', 'failed');
      if (!eventRow || eventRow.institute_id !== delivery.institute_id
        || eventRow.event_type !== 'fees.installment_reminder_due' || eventRow.event_version !== 1
        || eventRow.aggregate_type !== 'student_fee_installment' || eventRow.aggregate_id !== source.resource_id
        || eventRow.idempotency_key !== `fee_reminder:${source.occurrence_key}`) return blocked('AUTOMATIC_EVENT_CONTEXT_INVALID');

      const { data: occurrence, error: occurrenceError } = await db.from('communication_reminder_occurrences')
        .select('reminder_category,resource_id,deadline_revision,interval_key,status')
        .eq('institute_id', delivery.institute_id).eq('occurrence_key', source.occurrence_key).maybeSingle();
      if (occurrenceError) return blocked('REMINDER_CONTEXT_UNAVAILABLE', 'failed');
      if (!occurrence || !['queued', 'dispatched'].includes(occurrence.status)
        || occurrence.resource_id !== source.resource_id || occurrence.reminder_category !== source.reminder_category
        || occurrence.deadline_revision !== source.deadline_revision || occurrence.interval_key !== source.interval_key) {
        return blocked('REQUEST_NOT_ELIGIBLE');
      }
      const { data: revalidated, error: revalidationError } = await db.rpc('service_revalidate_fee_installment_reminder' as never, {
        p_institute_id: delivery.institute_id, p_installment_id: source.resource_id,
        p_category: source.reminder_category, p_deadline_revision: source.deadline_revision,
        p_interval_key: source.interval_key,
      } as never);
      if (revalidationError) return blocked('REMINDER_REVALIDATION_FAILED', 'failed');
      const relevance = revalidated as unknown as { relevant?: boolean; reason_code?: string | null } | null;
      // COM-BE-44's approved pre-execution release allowlist uses this terminal
      // request-level reason; no attempt has started, so the reservation is non-billable.
      if (!relevance?.relevant) return blocked('REQUEST_NOT_ELIGIBLE');
    }

    const { data: target, error: targetError } = await db.from('communication_request_recipients')
      .select('recipient_type,student_id,member_id,guardian_slot,destination_hash,channel_summary')
      .eq('institute_id', delivery.institute_id).eq('request_id', delivery.request_id)
      .eq('id', delivery.request_recipient_id).maybeSingle();
    if (targetError) return blocked('RECIPIENT_CONTEXT_UNAVAILABLE', 'failed');
    if (!target || target.recipient_type !== delivery.recipient_type
      || target.student_id !== delivery.student_id || target.member_id !== delivery.member_id
      || target.guardian_slot !== delivery.guardian_slot || target.destination_hash !== delivery.destination_hash
      || (target.channel_summary as Record<string, { status?: string }> | null)?.email?.status !== 'eligible') {
      return blocked('RECIPIENT_CONTEXT_CHANGED');
    }

    const kind = delivery.recipient_type as Recipient;
    if (!['student', 'member', 'guardian'].includes(kind)
      || (kind === 'student' && !delivery.student_id)
      || (kind === 'member' && !delivery.member_id)
      || (kind === 'guardian' && (!delivery.student_id || delivery.guardian_slot === null))) return blocked('RECIPIENT_CONTEXT_INVALID');
    const subject: Subject = {
      instituteId: delivery.institute_id,
      id: kind === 'member' ? delivery.member_id! : delivery.student_id!,
      kind: kind === 'member' ? 'member' : 'student',
    };
    const [settings, profile] = await Promise.all([loadSettings(delivery.institute_id), loadRecipient(subject)]);
    if (!settings || settings.status !== 'active' || !profile || profile.status !== 'active') return blocked('RECIPIENT_UNAVAILABLE');
    if (isAutomaticFeeReminder) {
      const eventEligibility = await evaluateCommunicationEligibility({
        institute_id: delivery.institute_id, recipient_id: subject.id,
        recipient_type: kind, channel: 'email', purpose: { event: 'fees.installment_reminder_due' },
      });
      if (eventEligibility.status !== 'eligible') return blocked(eventEligibility.reason);
    } else {
      const purpose = { category: parsedCategory.data };
      const policyReason = policyRestriction({
        institute_id: delivery.institute_id, recipient_id: subject.id,
        recipient_type: kind, channel: 'email', purpose,
      }, settings.policy, readPreferences(profile.notification_preferences));
      if (policyReason) return blocked(policyReason);
    }
    if (kind === 'guardian' && !settings.policy.guardians.enabled) return blocked('GUARDIAN_DISABLED');

    const targetContact = contacts(subject, profile, 'email').find((contact) =>
      contact.kind === kind && contact.hash === delivery.destination_hash
      && (kind !== 'guardian' || contact.slot === delivery.guardian_slot));
    if (!targetContact) return blocked('CONTACT_CHANGED');
    const guardianDetails = (profile as typeof profile & { guardian_details?: unknown }).guardian_details;
    const currentEmail = kind === 'guardian'
      ? (Array.isArray(guardianDetails)
        ? (guardianDetails[delivery.guardian_slot!] as { email?: unknown } | undefined)?.email
        : undefined)
      : profile.email;
    const normalizedEmail = emailSchema.safeParse(currentEmail);
    if (!normalizedEmail.success || normalizedEmail.data !== delivery.destination_snapshot) return blocked('CONTACT_CHANGED');
    if (kind === 'guardian' && settings.policy.guardians.targeting === 'primary' && !targetContact.primary) return blocked('GUARDIAN_DISABLED');
    if (targetContact.hash !== delivery.destination_hash) return blocked('CONTACT_CHANGED');
    const consent = await latestDecision(subject, targetContact, { category: parsedCategory.data, channel: 'email' });
    if (consent.state !== 'consent') return blocked(consent.state === 'revoke' ? 'CONSENT_REVOKED' : consent.state === 'opt_out' ? 'OPTED_OUT' : 'CONSENT_MISSING');

    const entitlements = await resolveCommunicationEntitlements(delivery.institute_id);
    if (!isCommunicationEntitled(entitlements, 'email', 'managed')) return blocked('EMAIL_ENTITLEMENT_DISABLED');
    const provider = await resolveInstituteChannelProvider(delivery.institute_id, 'email');
    if (!provider.preparation_available || provider.provider_config_id !== delivery.provider_config_id
      || provider.provider !== 'resend' || provider.ownership_model !== 'managed') return blocked('PROVIDER_UNAVAILABLE');
    const entry = lookupProvider('email', 'resend');
    if (!entry) return blocked('PROVIDER_UNAVAILABLE');
    const providerConfig = validateProviderConfig(entry, provider.config);
    if (!providerConfig.ok || typeof providerConfig.data.sending_domain !== 'string') return blocked('PROVIDER_CONFIG_INVALID');
    const sender = await resolveSenderIdentity({
      instituteId: delivery.institute_id, channel: 'email',
      providerConfigId: delivery.provider_config_id, senderIdentityId: delivery.sender_identity_id,
    });
    if (!sender.preparation_available || sender.sender_identity_id !== delivery.sender_identity_id
      || !sender.sender_value) return blocked('SENDER_UNAVAILABLE');
    const fromAddress = sender.sender_value.trim().toLowerCase();
    const fromDomain = fromAddress.split('@').at(-1);
    const sendingDomain = providerConfig.data.sending_domain.toLowerCase();
    if (!fromDomain || fromDomain !== sendingDomain) return blocked('SENDER_DOMAIN_MISMATCH');

    const attachments = await loadAuthorizedResendAttachments({
      instituteId: delivery.institute_id,
      requestId: delivery.request_id,
      attachmentRefs: delivery.attachment_refs ?? [],
    });
    // Credentials are decrypted only after provider, sender and private file scopes pass.
    const rawCredentials = await decryptStoredProviderCredentials(delivery.provider_config_id);
    const credentials = validateProviderCredentials(entry, rawCredentials);
    if (!credentials.ok) return blocked('PROVIDER_CREDENTIALS_INVALID', 'failed');
    return {
      ok: true,
      credentials: credentials.data,
      attachments,
      sender: {
        fromAddress,
        ...(sender.display_name ? { fromName: sender.display_name } : {}),
        ...(sender.reply_to_email ? { replyTo: sender.reply_to_email } : {}),
      },
    };
  } catch {
    // Provider/decryption failures are intentionally reduced to a credential-free code.
    return blocked('PROVIDER_RUNTIME_VALIDATION_FAILED', 'failed');
  }
}
