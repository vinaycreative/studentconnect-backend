import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { logger } from '../../../shared/logger.js';
import type { Json } from '../../../types/supabase.js';
import { validateAndNormalizeAttachments } from '../announcements/announcements.service.js';
import { estimateSmsSegments } from '../deliveries/sms/segments.js';
import { isSimulatedProvidersAllowed, type ExternalChannel } from '../providers/registry.js';
import { resolveInstituteChannelProvider } from '../providers/resolver.service.js';
import { resolveSenderIdentity } from '../senders/resolver.service.js';
import type { Channel } from '../settings/policy.js';
import { renderTemplate } from '../templates/renderer.js';
import { resolveTemplate } from '../templates/resolver.service.js';
import { resolveCommunicationEntitlements, isCommunicationEntitled } from '../pricing/entitlements.service.js';
import { calculateGrossEstimateMicroPaise, resolveCommunicationPrice } from '../pricing/prices.service.js';
import { getReadOnlyAccountingEstimate, reserveManagedEmailDeliveries } from '../accounting/accounting.service.js';
import { deliveryRecipientKey, generateDeliveriesForRequest, type DeliveryRecipientRendering } from '../deliveries/delivery-generation.service.js';
import {
  computeRequestHash,
  sourceReferenceSchema,
  type communicationPreviewSchema,
  type listRecipientsQuerySchema,
  type listRequestsQuerySchema,
  type submitCommunicationRequestSchema,
} from './contracts.js';
import { resolveManualAudience, type ManualAudienceActor, type ResolvedManualRecipient } from './targeting.js';
import { assertTargetsRemainWithinContext, resolveContextualContext } from './contextual-context.service.js';

type PreviewInput = z.infer<typeof communicationPreviewSchema>;
type SubmitInput = z.infer<typeof submitCommunicationRequestSchema>;

export type AutomaticFeeReminderSource = {
  event_type: 'fees.installment_reminder_due';
  event_id: string;
  occurrence_key: string;
  reminder_category: 'fee_upcoming' | 'fee_overdue';
  resource_id: string;
  deadline_revision: string;
  interval_key: string;
};

const AUTHORITATIVE_VARS = new Set(['institute_name', 'student_name', 'guardian_name', 'enquiry_name', 'enquiry_source', 'followup_at', 'course_name', 'batch_name', 'outstanding_amount', 'due_date', 'installment_name', 'lecture_date', 'lecture_time', 'holiday_name', 'holiday_start_date', 'holiday_end_date', 'assignment_title', 'due_at', 'exam_name', 'exam_date']);
const REQUEST_COLUMNS =
  'id,institute_id,announcement_id,request_type,category,composition_mode,status,scheduled_at,schedule_revision,executed_at,deferred_until,title,subject,channels,attachments,template_id,template_key,template_language,template_version,recipient_count,student_count,member_count,guardian_count,eligible_in_app_count,deferred_count,suppressed_count,invalid_count,processed_count,failed_count,provider_summary,external_simulation_only,created_by_member_id,submitted_at,published_at,cancelled_at,cancelled_by_member_id,cancellation_reason,created_at,updated_at' as const;
const REQUEST_CONTEXT_COLUMNS = `${REQUEST_COLUMNS},audience_criteria` as const;
const RECIPIENT_COLUMNS =
  'id,request_id,recipient_type,student_id,member_id,guardian_slot,enquiry_id,destination_masked,in_app_eligible,eligibility_status,eligibility_reason,channel_summary,template_id,processing_status,processing_reason,processed_at,notification_id,created_at' as const;

const dbError = () => new AppError(500, 'COMMUNICATION_REQUEST_DB_ERROR', 'Unable to access communication requests');

async function persistEmailPreparation(instituteId: string, requestId: string, preparation: Record<string, unknown>) {
  const db = adminDb();
  const { data: requestRow, error: readError } = await db.from('communication_requests')
    .select('provider_summary').eq('institute_id', instituteId).eq('id', requestId).maybeSingle();
  if (readError || !requestRow) throw dbError();
  const summary = requestRow.provider_summary && typeof requestRow.provider_summary === 'object'
    ? requestRow.provider_summary as Record<string, unknown>
    : {};
  const email = summary.email && typeof summary.email === 'object' ? summary.email as Record<string, unknown> : {};
  const { error } = await db.from('communication_requests').update({
    provider_summary: { ...summary, email: { ...email, preparation } } as unknown as Exclude<Json, null>,
  }).eq('institute_id', instituteId).eq('id', requestId);
  if (error) throw dbError();
}

function sanitizeClientVariables(vars: Record<string, string | number>): Record<string, string | number> {
  const clean: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(vars)) {
    // Domain-authoritative identities must come from database records, never client overrides.
    if (!AUTHORITATIVE_VARS.has(k)) clean[k] = v;
  }
  return clean;
}

function addContextReference<T extends { audience_criteria?: unknown }>(row: T) {
  const criteria = row.audience_criteria && typeof row.audience_criteria === 'object'
    ? row.audience_criteria as Record<string, unknown>
    : {};
  const { audience_criteria: _criteria, ...safe } = row;
  return { ...safe, source_reference: criteria.source_reference ?? null };
}

function resolveRecipientCategories(input: PreviewInput, contextual: Awaited<ReturnType<typeof resolveContextualContext>> | undefined): PreviewInput['recipient_categories'] {
  if (input.recipient_categories.length) return input.recipient_categories;
  if (!contextual) throw new AppError(400, 'RECIPIENT_CATEGORIES_REQUIRED', 'Recipient categories are required without contextual communication');
  return contextual.targets.some((target) => target.audience_type === 'enquiry') ? ['enquiry'] : ['student'];
}

type ChannelStackResolution = {
  channel: Channel;
  provider?: Record<string, unknown>;
  providerConfig?: Record<string, unknown>;
  sender?: Record<string, unknown>;
  template?: Record<string, unknown>;
  renderedSample?: Record<string, unknown>;
  resolvedTemplate?: {
    id: string;
    key: string;
    language: string;
    version: number;
    subject: string | null;
    content: Record<string, unknown>;
    variableSchema: string[];
    providerCategory?: string | null;
    approvalId?: string | null;
  };
};

const canPrepareManagedResendEmail = (stack: ChannelStackResolution | undefined): boolean => {
  const provider = stack?.provider as { preparation_available?: boolean; provider?: string; ownership_model?: string } | undefined;
  const sender = stack?.sender as { preparation_available?: boolean } | undefined;
  return provider?.provider === 'resend' && provider.ownership_model === 'managed'
    && provider.preparation_available === true && sender?.preparation_available === true;
};

async function resolveChannelStack(
  instituteId: string,
  input: PreviewInput,
  timezone: string,
  contextualVariables: Record<string, string | number> = {},
  contextualTemplateKey?: string,
): Promise<Record<string, ChannelStackResolution>> {
  const out: Record<string, ChannelStackResolution> = {};
  const clientVars = input.composition.mode === 'template' ? sanitizeClientVariables(input.composition.variables) : {};

  for (const via of input.channels) {
    // Custom SMS/WhatsApp content is never allowed to bypass provider template approval.
    if (input.composition.mode === 'custom' && (via === 'sms' || via === 'whatsapp')) {
      throw new AppError(400, 'CUSTOM_CHANNEL_NOT_PERMITTED', `Custom content is not allowed for '${via}'; use an approved template`);
    }

    const entry: ChannelStackResolution = { channel: via };
    let providerId: import('../providers/registry.js').ProviderId | undefined;
    let providerConfigId: string | undefined;
    let senderIdentityId: string | null = null;

    if (via !== 'in_app') {
      const prov = await resolveInstituteChannelProvider(instituteId, via as ExternalChannel);
      entry.provider = {
        available: prov.available,
        preparation_available: prov.preparation_available ?? false,
        simulated_available: prov.simulated_available,
        reason: prov.reason,
        provider_config_id: prov.provider_config_id ?? null,
        provider: prov.provider ?? null,
        ownership_model: prov.ownership_model ?? null,
      };
      entry.providerConfig = prov.config ?? {};
      providerId = prov.provider;
      providerConfigId = prov.provider_config_id;

      const sender = await resolveSenderIdentity({
        instituteId,
        channel: via as ExternalChannel,
        providerConfigId: prov.provider_config_id,
      });
      entry.sender = {
        available: sender.available,
        preparation_available: sender.preparation_available ?? false,
        simulated_available: sender.simulated_available,
        reason: sender.reason,
        sender_identity_id: sender.sender_identity_id ?? null,
        display_name: sender.display_name ?? null,
      };
      senderIdentityId = sender.sender_identity_id ?? null;
    } else {
      entry.provider = { available: true, simulated_available: true, reason: 'BUILT_IN' };
    }

    if (input.composition.mode === 'template') {
      const templateKey = input.composition.template_key ?? contextualTemplateKey;
      if (!input.composition.template_id && !templateKey) {
        throw new AppError(400, 'TEMPLATE_REFERENCE_REQUIRED', 'template_id or template_key is required without a contextual system template');
      }
      const tpl = await resolveTemplate({
        instituteId,
        templateKey: templateKey ?? 'custom',
        templateIdOverride: input.composition.template_id,
        channel: via,
        language: input.composition.language,
        providerConfigId,
        provider: providerId,
        senderIdentityId,
      });
      entry.template = {
        available: tpl.available,
        simulated_available: tpl.simulated_available,
        reason: tpl.reason,
        template_id: tpl.template_id ?? null,
        template_key: tpl.template_key ?? null,
        language: tpl.language ?? null,
        version_number: tpl.version_number ?? null,
        language_fallback_used: tpl.language_fallback_used,
      };
      if (tpl.template_id && tpl.content) {
        entry.resolvedTemplate = {
          id: tpl.template_id,
          key: tpl.template_key ?? '',
          language: tpl.language ?? input.composition.language,
          version: tpl.version_number ?? 1,
          subject: tpl.subject ?? null,
          content: tpl.content,
          variableSchema: tpl.variable_schema ?? [],
          providerCategory: tpl.provider_template_category ?? null,
          approvalId: tpl.approval_id ?? null,
        };
        try {
          entry.renderedSample = renderTemplate({
            channel: via,
            content: tpl.content,
            variableSchema: tpl.variable_schema ?? [],
            variables: {
              institute_name: 'Your Institute',
              student_name: 'Sample Student',
              guardian_name: 'Sample Guardian',
              enquiry_name: 'Sample Enquiry',
              ...contextualVariables,
              ...clientVars,
            },
            timezone,
          });
        } catch {
          // Leave sample empty when recipient-specific variables are missing in preview.
        }
      }
    } else {
      entry.renderedSample = via === 'email'
        ? { subject: input.composition.subject ?? input.composition.title, text: input.composition.content }
        : { title: input.composition.title, message: input.composition.content };
    }

    out[via] = entry;
  }
  return out;
}

/** Side-effect-free price estimate. It never reserves funds, creates deliveries, or sends provider traffic. */
export async function estimateCommunicationCost(actor: ManualAudienceActor, input: PreviewInput) {
  const contextual = input.source_reference
    ? await resolveContextualContext(actor, input.source_reference, input.targets)
    : undefined;
  if (contextual) assertTargetsRemainWithinContext(contextual, input.targets);
  if (contextual && contextual.category !== input.category) throw new AppError(400, 'CONTEXT_CATEGORY_MISMATCH', 'Communication category does not match the contextual resource');
  const effectiveTargets = input.targets.length ? input.targets : contextual?.targets ?? [];
  if (!effectiveTargets.length) throw new AppError(400, 'TARGETS_REQUIRED', 'Select an audience or provide a supported contextual resource');
  const effectiveRecipientCategories = resolveRecipientCategories(input, contextual);
  const { recipients, summary, timezone } = await resolveManualAudience({
    actor,
    requestType: input.request_type,
    targets: effectiveTargets,
    recipientCategories: effectiveRecipientCategories,
    channels: input.channels,
    category: input.category,
    personalizedForStudent: input.composition.mode === 'template',
  });
  if (contextual) for (const recipient of recipients) Object.assign(recipient.variables, contextual.variables);
  const stacks = await resolveChannelStack(actor.instituteId, input, timezone, contextual?.variables, contextual?.template_key);
  const entitlements = await resolveCommunicationEntitlements(actor.instituteId);
  const accounting = await getReadOnlyAccountingEstimate(actor.instituteId, entitlements);
  const channelEstimates: Record<string, unknown> = {};
  let totalMicroPaise = 0n;
  let totalAvailable = true;

  for (const channel of input.channels) {
    const eligibleRecipients = recipients.filter((recipient) => recipient.channel_summary[channel]?.status === 'eligible');
    if (channel === 'in_app') {
      channelEstimates[channel] = {
        intended_recipient_count: summary.recipient_count,
        eligible_recipient_count: eligibleRecipients.length,
        excluded_recipient_count: summary.recipient_count - eligibleRecipients.length,
        estimated_logical_deliveries: eligibleRecipients.length,
        estimated_billable_units: eligibleRecipients.length,
        billable_unit: 'in_app_notification',
        pricing_available: true,
        unit_price_micro_paise: '0',
        gross_estimated_cost_micro_paise: '0',
        currency: 'INR',
        provider_ownership_model: 'studentconnect',
        configured_allowance_limit: null,
        remaining_allowance: null,
        allowance_balance_available: false,
        estimate_is_final: false,
      };
      continue;
    }
    const stack = stacks[channel]!;
    const provider = stack.provider as { provider?: string; ownership_model?: 'managed' | 'institute'; available?: boolean; simulated_available?: boolean } | undefined;
    const ownership = provider?.ownership_model;
    const entitlement = entitlements.channels.find((item) => item.channel === channel);
    const entitled = ownership ? isCommunicationEntitled(entitlements, channel, ownership) : false;
    if (!provider?.provider || !ownership || !entitled) {
      totalAvailable = false;
      channelEstimates[channel] = {
        intended_recipient_count: summary.recipient_count,
        eligible_recipient_count: eligibleRecipients.length,
        excluded_recipient_count: summary.recipient_count - eligibleRecipients.length,
        estimated_logical_deliveries: eligibleRecipients.length,
        estimated_billable_units: null,
        pricing_available: false,
        unavailable_reason: !provider?.provider ? 'PROVIDER_NOT_AVAILABLE' : 'CHANNEL_ENTITLEMENT_DISABLED',
        provider_ownership_model: ownership ?? null,
        configured_allowance_limit: entitlement?.included_monthly_allowance.limit ?? null,
        remaining_allowance: null,
        allowance_balance_available: false,
        estimate_is_final: false,
      };
      continue;
    }

    let units = 0;
    if (channel === 'email') units = eligibleRecipients.length;
    else if (channel === 'sms') {
      if (!stack.resolvedTemplate) {
        totalAvailable = false;
        channelEstimates[channel] = {
          intended_recipient_count: summary.recipient_count,
          eligible_recipient_count: eligibleRecipients.length,
          excluded_recipient_count: summary.recipient_count - eligibleRecipients.length,
          estimated_logical_deliveries: eligibleRecipients.length,
          estimated_billable_units: null,
          billable_unit: 'sms_segment',
          pricing_available: false,
          unavailable_reason: 'SMS_TEMPLATE_UNAVAILABLE',
          provider_ownership_model: ownership,
          configured_allowance_limit: entitlement?.included_monthly_allowance.limit ?? null,
          remaining_allowance: null,
          allowance_balance_available: false,
          estimate_is_final: false,
        };
        continue;
      }
      for (const recipient of eligibleRecipients) {
        const body = renderTemplate({
          channel: 'sms', content: stack.resolvedTemplate.content, variableSchema: stack.resolvedTemplate.variableSchema,
          variables: { ...sanitizeClientVariables(input.composition.mode === 'template' ? input.composition.variables : {}), ...recipient.variables }, timezone,
        }).body;
        units += estimateSmsSegments(String(body ?? '')).segments;
      }
    } else units = eligibleRecipients.length;

    const unitName = channel === 'email' ? 'email_recipient' : channel === 'sms' ? 'sms_segment' : 'whatsapp_message';
    const providerCategory = channel === 'whatsapp' ? stack.resolvedTemplate?.providerCategory : null;
    const priceCategory = channel === 'whatsapp' ? providerCategory : channel === 'email' ? 'standard' : (typeof stack.providerConfig?.route === 'string' ? stack.providerConfig.route : 'transactional');
    if (!priceCategory) {
      totalAvailable = false;
      channelEstimates[channel] = {
        intended_recipient_count: summary.recipient_count, eligible_recipient_count: eligibleRecipients.length,
        excluded_recipient_count: summary.recipient_count - eligibleRecipients.length, estimated_logical_deliveries: eligibleRecipients.length,
        estimated_billable_units: units, pricing_available: false, unavailable_reason: 'WHATSAPP_TEMPLATE_CATEGORY_UNAVAILABLE',
        provider_ownership_model: ownership, configured_allowance_limit: entitlement?.included_monthly_allowance.limit ?? null,
        remaining_allowance: null, allowance_balance_available: false, estimate_is_final: false,
      };
      continue;
    }
    if (ownership === 'institute') {
      totalAvailable = false;
      channelEstimates[channel] = {
        intended_recipient_count: summary.recipient_count, eligible_recipient_count: eligibleRecipients.length,
        excluded_recipient_count: summary.recipient_count - eligibleRecipients.length, estimated_logical_deliveries: eligibleRecipients.length,
        estimated_billable_units: units, billable_unit: unitName, pricing_available: null, institute_selling_price: null,
        provider_ownership_model: ownership, external_billing_responsibility: 'institute', provider_cost_estimate: null,
        configured_allowance_limit: entitlement?.included_monthly_allowance.limit ?? null, remaining_allowance: null,
        allowance_balance_available: false, estimate_is_final: false,
      };
      continue;
    }
    const price = await resolveCommunicationPrice({
      channel, provider: provider.provider, ownership, category: priceCategory, billableUnit: unitName,
      destinationCountry: channel === 'sms' && typeof stack.providerConfig?.region === 'string' ? stack.providerConfig.region : undefined,
    });
    if (!price.available || !price.price || price.price.selling_price_micro_paise === null) {
      totalAvailable = false;
      channelEstimates[channel] = {
        intended_recipient_count: summary.recipient_count, eligible_recipient_count: eligibleRecipients.length,
        excluded_recipient_count: summary.recipient_count - eligibleRecipients.length, estimated_logical_deliveries: eligibleRecipients.length,
        estimated_billable_units: units, billable_unit: unitName, pricing_available: false, unavailable_reason: price.reason ?? 'PRICE_NOT_CONFIGURED',
        provider_ownership_model: ownership, configured_allowance_limit: entitlement?.included_monthly_allowance.limit ?? null,
        remaining_allowance: null, allowance_balance_available: false, estimate_is_final: false,
      };
      continue;
    }
    const gross = calculateGrossEstimateMicroPaise(price.price.selling_price_micro_paise, units);
    totalMicroPaise += BigInt(gross);
    channelEstimates[channel] = {
      intended_recipient_count: summary.recipient_count, eligible_recipient_count: eligibleRecipients.length,
      excluded_recipient_count: summary.recipient_count - eligibleRecipients.length, estimated_logical_deliveries: eligibleRecipients.length,
      estimated_billable_units: units, billable_unit: unitName, pricing_available: true,
      price_id: price.price.id, price_version: price.price.version, destination_scope: price.price.destination_scope,
      currency: price.price.currency, unit_price_micro_paise: String(price.price.selling_price_micro_paise),
      gross_estimated_cost_micro_paise: gross, provider_ownership_model: ownership,
      configured_allowance_limit: entitlement?.included_monthly_allowance.limit ?? null,
      remaining_allowance: null, allowance_balance_available: false, estimate_is_final: false,
    };
  }

  let totalAfterAllowance = 0n;
  for (const channel of input.channels) {
    const estimate = channelEstimates[channel] as Record<string, unknown> | undefined;
    const snapshot = accounting.channels[channel as keyof typeof accounting.channels];
    if (!estimate || !snapshot) continue;
    estimate.remaining_allowance = snapshot.remaining;
    estimate.allowance_units_reserved = snapshot.reserved;
    estimate.allowance_units_consumed = snapshot.consumed;
    estimate.allowance_balance_available = true;
    if (estimate.provider_ownership_model === 'managed' && estimate.pricing_available === true
      && typeof estimate.estimated_billable_units === 'number' && typeof estimate.unit_price_micro_paise === 'string') {
      const units = estimate.estimated_billable_units;
      const allowanceApplied = snapshot.remaining === null ? units : Math.min(units, snapshot.remaining);
      const paidUnits = units - allowanceApplied;
      const net = BigInt(estimate.unit_price_micro_paise) * BigInt(paidUnits);
      estimate.allowance_units_applied = allowanceApplied;
      estimate.estimated_paid_units = paidUnits;
      estimate.estimated_after_allowance_micro_paise = net.toString();
      totalAfterAllowance += net;
    }
  }
  return {
    estimate_at: new Date().toISOString(),
    request_type: input.request_type,
    context: contextual ? { source_reference: input.source_reference, category: contextual.category, variables: contextual.variables } : null,
    channels: input.channels,
    intended_recipient_count: summary.recipient_count,
    eligible_in_app_recipient_count: summary.eligible_in_app_count,
    excluded_recipient_count: summary.suppressed_count + summary.deferred_count + summary.invalid_count,
    channel_estimates: channelEstimates,
    gross_estimated_cost_micro_paise: totalAvailable ? String(totalMicroPaise) : null,
    estimated_cost_after_allowance_micro_paise: totalAvailable ? totalAfterAllowance.toString() : null,
    available_prepaid_credit_micro_paise: accounting.available_credit_micro_paise,
    estimated_credit_covered_micro_paise: totalAvailable ? (totalAfterAllowance < BigInt(accounting.available_credit_micro_paise) ? totalAfterAllowance : BigInt(accounting.available_credit_micro_paise)).toString() : null,
    estimated_unfunded_micro_paise: totalAvailable ? (totalAfterAllowance > BigInt(accounting.available_credit_micro_paise) ? totalAfterAllowance - BigInt(accounting.available_credit_micro_paise) : 0n).toString() : null,
    currency: 'INR',
    estimate_is_final: false,
    actual_allowance_remaining_available: true,
    prepaid_credit_balance_available: true,
    limitations: ['Estimate is read-only and does not reserve allowance or credits.', 'Estimate is not a guaranteed final charge. Provider billing evidence and settlement can differ.'],
    external_delivery_enabled: false,
  };
}

function isPersonalized(input: PreviewInput, stacks: Record<string, ChannelStackResolution>): boolean {
  if (input.composition.mode === 'template') {
    return Object.values(stacks).some((s) =>
      (s.resolvedTemplate?.variableSchema ?? []).some((v) => v === 'student_name' || v === 'guardian_name'));
  }
  return /\{\{\s*(student_name|guardian_name)\s*\}\}/.test(input.composition.content);
}

/** Side-effect-free individual/bulk communication preview (no pricing, no credits, no notifications). */
export async function previewCommunication(actor: ManualAudienceActor, input: PreviewInput) {
  const contextual = input.source_reference
    ? await resolveContextualContext(actor, input.source_reference, input.targets)
    : undefined;
  if (contextual) assertTargetsRemainWithinContext(contextual, input.targets);
  if (contextual && contextual.category !== input.category) throw new AppError(400, 'CONTEXT_CATEGORY_MISMATCH', 'Communication category does not match the contextual resource');
  const effectiveTargets = input.targets.length ? input.targets : contextual?.targets ?? [];
  if (!effectiveTargets.length) throw new AppError(400, 'TARGETS_REQUIRED', 'Select an audience or provide a supported contextual resource');
  const effectiveRecipientCategories = resolveRecipientCategories(input, contextual);
  await validateAndNormalizeAttachments(actor.instituteId, input.attachments);
  const { recipients, summary, timezone } = await resolveManualAudience({
    actor,
    requestType: input.request_type,
    targets: effectiveTargets,
    recipientCategories: effectiveRecipientCategories,
    channels: input.channels,
    category: input.category,
    personalizedForStudent: input.composition.mode === 'template',
  });
  const stacks = await resolveChannelStack(actor.instituteId, input, timezone, contextual?.variables, contextual?.template_key);
  const entitlements = await resolveCommunicationEntitlements(actor.instituteId);

  return {
    request_type: input.request_type,
    category: input.category,
    channels: input.channels,
    composition_mode: input.composition.mode,
    context: contextual ? { source_reference: input.source_reference, category: contextual.category, variables: contextual.variables } : null,
    ...summary,
    channel_readiness: Object.fromEntries(Object.entries(stacks).map(([ch, st]) => [
      ch,
      {
        provider: st.provider ?? null,
        subscription_entitlement: ch === 'in_app'
          ? { enabled: true, provider_ownership_model: 'studentconnect', unavailable_reason: null }
          : (() => {
            const provider = st.provider as { ownership_model?: 'managed' | 'institute' } | undefined;
            const ownership = provider?.ownership_model;
            const allowed = ownership ? isCommunicationEntitled(entitlements, ch as 'email' | 'sms' | 'whatsapp', ownership) : false;
            return { enabled: allowed, provider_ownership_model: ownership ?? null, unavailable_reason: allowed ? null : 'CHANNEL_ENTITLEMENT_DISABLED' };
          })(),
        sender: st.sender ?? null,
        template: st.template ?? null,
        sample_rendered: st.renderedSample ?? null,
        ...(ch === 'sms' && st.renderedSample && typeof st.renderedSample.body === 'string'
          ? { sms_estimate: estimateSmsSegments(st.renderedSample.body) }
          : {}),
      },
    ])),
    sample_recipients: recipients.slice(0, 5).map((r) => ({
      recipient_type: r.recipient_type,
      destination_masked: r.destination_masked,
      eligibility_status: r.eligibility_status,
      eligibility_reason: r.eligibility_reason,
    })),
    informational_only: true,
    external_delivery_enabled: false,
  };
}

/** Idempotent individual or bulk request submission; request rows/outbox enqueue atomically, delivery preparation follows idempotently. */
export async function submitCommunicationRequest(actor: ManualAudienceActor, input: SubmitInput, automaticSource?: AutomaticFeeReminderSource) {
  const contextual = input.source_reference
    ? await resolveContextualContext(actor, input.source_reference, input.targets)
    : undefined;
  if (contextual) assertTargetsRemainWithinContext(contextual, input.targets);
  if (contextual && contextual.category !== input.category) throw new AppError(400, 'CONTEXT_CATEGORY_MISMATCH', 'Communication category does not match the contextual resource');
  const effectiveTargets = input.targets.length ? input.targets : contextual?.targets ?? [];
  if (!effectiveTargets.length) throw new AppError(400, 'TARGETS_REQUIRED', 'Select an audience or provide a supported contextual resource');
  const effectiveRecipientCategories = resolveRecipientCategories(input, contextual);
  const hasExternal = input.channels.some((c) => c !== 'in_app');
  const hasInApp = input.channels.includes('in_app');

  if (hasExternal && input.simulate_external && !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_DISABLED', 'Simulated external communication is disabled in production');
  }

  const normalizedAttachments = await validateAndNormalizeAttachments(actor.instituteId, input.attachments);
  const resolvedBase = await resolveManualAudience({
    actor,
    requestType: input.request_type,
    targets: effectiveTargets,
    recipientCategories: effectiveRecipientCategories,
    channels: input.channels,
    category: input.category,
    personalizedForStudent: input.composition.mode === 'template',
  });
  const stacks = await resolveChannelStack(actor.instituteId, input, resolvedBase.timezone, contextual?.variables, contextual?.template_key);

  const hasEmail = input.channels.includes('email');
  const requestType = automaticSource ? 'automated' : input.request_type;
  const emailEntitlements = hasEmail && !input.simulate_external
    ? await resolveCommunicationEntitlements(actor.instituteId)
    : undefined;
  const emailProviderReady = hasEmail && canPrepareManagedResendEmail(stacks.email)
    && Boolean(emailEntitlements && isCommunicationEntitled(emailEntitlements, 'email', 'managed'));
  const emailPreparationAvailable = emailProviderReady && !input.scheduled_at;
  const emailBlockedReason = hasEmail && !input.simulate_external
    ? Boolean(input.scheduled_at) && emailProviderReady
      ? 'SCHEDULED_EMAIL_PREPARATION_UNAVAILABLE'
      : !emailEntitlements || !isCommunicationEntitled(emailEntitlements, 'email', 'managed')
      ? 'EMAIL_ENTITLEMENT_DISABLED'
      : !emailProviderReady ? 'PROVIDER_OR_SENDER_UNAVAILABLE' : undefined
    : undefined;
  const unsupportedRealChannels = input.channels.filter((channel) => channel !== 'in_app' && channel !== 'email');
  const emailAvailableForSubmission = input.scheduled_at ? emailProviderReady : emailPreparationAvailable;
  const requestedExternalUnavailable = (hasEmail && !emailAvailableForSubmission) || unsupportedRealChannels.length > 0;
  if (hasExternal && !input.simulate_external && requestedExternalUnavailable && (!input.allow_partial_channels || !hasInApp)) {
    throw new AppError(
      422,
      'EXTERNAL_DELIVERY_UNAVAILABLE',
      'The selected external channel is not configured for safe delivery preparation. Managed Resend email preparation requires an active, remotely verified provider and assigned sender.',
    );
  }
  if (hasExternal && !input.simulate_external && !hasInApp && !emailAvailableForSubmission) {
    throw new AppError(422, 'NO_EXECUTABLE_CHANNEL', 'No external channel is available for preparation');
  }

  // Re-resolve when non-personalized so shared guardian destinations deduplicate accurately.
  const personalized = isPersonalized(input, stacks);
  const { recipients, summary, timezone } = personalized
    ? resolvedBase
    : await resolveManualAudience({
      actor,
      requestType: input.request_type,
      targets: effectiveTargets,
      recipientCategories: effectiveRecipientCategories,
      channels: input.channels,
      category: input.category,
      personalizedForStudent: false,
    });
  if (hasEmail && emailPreparationAvailable && !input.simulate_external && !input.allow_partial_channels
    && recipients.some((recipient) => recipient.channel_summary.email?.status !== 'eligible')) {
    throw new AppError(422, 'EMAIL_RECIPIENT_INELIGIBLE', 'Every selected recipient must have an eligible current email contact and consent');
  }
  if (hasExternal && hasInApp && !input.simulate_external && !input.allow_partial_channels
    && recipients.some((recipient) => input.channels.some((channel) => recipient.channel_summary[channel]?.status !== 'eligible'))) {
    throw new AppError(422, 'REQUEST_CHANNEL_INELIGIBLE', 'Every selected recipient must be eligible for every selected channel');
  }
  if (!hasInApp && hasEmail && emailPreparationAvailable && !input.simulate_external
    && !recipients.some((recipient) => recipient.channel_summary.email?.status === 'eligible')) {
    throw new AppError(422, 'NO_ELIGIBLE_EMAIL_RECIPIENTS', 'No selected recipient has an eligible current email contact and consent');
  }
  if (contextual) for (const recipient of recipients) Object.assign(recipient.variables, contextual.variables);

  if (recipients.length === 0) {
    throw new AppError(400, 'EMPTY_AUDIENCE', 'No recipients matched the selected criteria');
  }

  // Validate template resolution when template composition is requested.
  let primaryTemplate: ChannelStackResolution['resolvedTemplate'];
  if (input.composition.mode === 'template') {
    for (const via of input.channels) {
      const st = stacks[via]!;
      if (!st.resolvedTemplate) {
        throw new AppError(400, 'TEMPLATE_UNAVAILABLE', `No usable template resolved for channel '${via}'`);
      }
      if (via !== 'in_app' && !st.template?.available && !(input.simulate_external && st.template?.simulated_available)) {
        if (!input.allow_partial_channels) {
          throw new AppError(400, 'TEMPLATE_APPROVAL_REQUIRED', `Template for '${via}' is not approved (${String(st.template?.reason)})`);
        }
      }
      primaryTemplate ??= st.resolvedTemplate;
    }
  }

  const clientVars = input.composition.mode === 'template' ? sanitizeClientVariables(input.composition.variables) : {};
  const inAppStack = stacks.in_app;

  // Determine canonical title/subject/content and render per-recipient snapshots for in-app.
  let reqTitle = input.composition.mode === 'custom' ? input.composition.title : (primaryTemplate?.key ?? 'Notification');
  let reqSubject = input.composition.mode === 'custom' ? (input.composition.subject ?? null) : (primaryTemplate?.subject ?? null);
  let reqContent = input.composition.mode === 'custom' ? input.composition.content : '';

  if (input.composition.mode === 'template' && primaryTemplate) {
    reqContent = String(primaryTemplate.content.message ?? primaryTemplate.content.text ?? primaryTemplate.content.body ?? '');
    if (typeof primaryTemplate.content.title === 'string') reqTitle = primaryTemplate.content.title.slice(0, 200);
    if (typeof primaryTemplate.content.subject === 'string') reqSubject = primaryTemplate.content.subject.slice(0, 200);
  }

  const snapshotRecipients = recipients.map((r: ResolvedManualRecipient) => {
    let renderedTitle: string | null = null;
    let renderedMessage: string | null = null;
    if (r.in_app_eligible && hasInApp) {
      if (input.composition.mode === 'template' && inAppStack?.resolvedTemplate) {
        const rendered = renderTemplate({
          channel: 'in_app',
          content: inAppStack.resolvedTemplate.content,
          variableSchema: inAppStack.resolvedTemplate.variableSchema,
          variables: { ...clientVars, ...r.variables },
          timezone,
        });
        renderedTitle = String(rendered.title ?? reqTitle).slice(0, 200);
        renderedMessage = String(rendered.message ?? reqContent).slice(0, 2000);
      } else {
        renderedTitle = reqTitle.slice(0, 200);
        renderedMessage = reqContent.slice(0, 2000);
      }
    }

    let processingStatus = 'pending';
    let processingReason: string | null = null;
    if (r.in_app_eligible && hasInApp) {
      processingStatus = 'pending';
    } else if (hasExternal && input.simulate_external && r.recipient_type !== 'enquiry') {
      processingStatus = 'simulated';
      processingReason = 'SIMULATED_ONLY';
    } else if (hasEmail && emailPreparationAvailable && !input.simulate_external && r.channel_summary.email?.status === 'eligible') {
      processingStatus = hasInApp ? 'suppressed' : 'pending';
      processingReason = hasInApp ? 'IN_APP_UNAVAILABLE' : 'EXTERNAL_EMAIL_PREPARED';
    } else if (r.eligibility_status === 'invalid') {
      processingStatus = 'invalid';
      processingReason = r.eligibility_reason;
    } else if (r.eligibility_status === 'deferred') {
      processingStatus = 'deferred';
      processingReason = r.eligibility_reason;
    } else if (hasExternal && !hasInApp) {
      processingStatus = 'suppressed';
      processingReason = 'EXTERNAL_DELIVERY_DISABLED';
    } else {
      processingStatus = 'suppressed';
      processingReason = r.eligibility_reason;
    }

    return {
      recipient_type: r.recipient_type,
      student_id: r.student_id,
      member_id: r.member_id,
      guardian_slot: r.guardian_slot,
      enquiry_id: r.enquiry_id,
      destination_hash: r.destination_hash,
      destination_masked: r.destination_masked,
      in_app_eligible: r.in_app_eligible && hasInApp,
      eligibility_status: r.eligibility_status,
      eligibility_reason: r.eligibility_reason,
      channel_summary: r.channel_summary,
      template_id: primaryTemplate?.id ?? null,
      rendered_title: renderedTitle,
      rendered_message: renderedMessage,
      processing_status: processingStatus,
      processing_reason: processingReason,
    };
  });

  const isScheduled = Boolean(input.scheduled_at);
  if (isScheduled && new Date(input.scheduled_at!).getTime() <= Date.now()) {
    throw new AppError(400, 'INVALID_SCHEDULE', 'Scheduled execution time must be in the future');
  }

  const pendingInAppCount = snapshotRecipients.filter((r) => r.processing_status === 'pending' && r.in_app_eligible).length;
  const enqueueOutbox = !isScheduled && pendingInAppCount > 0;
  const externalSimulationOnly = hasExternal && input.simulate_external && pendingInAppCount === 0;
  const externalEmailPreparationRequested = !isScheduled && !input.simulate_external && emailPreparationAvailable;
  const initialStatus = automaticSource ? 'published' : isScheduled
    ? 'scheduled'
    : enqueueOutbox
      ? 'queued'
        : externalEmailPreparationRequested
          ? 'submitted'
      : externalSimulationOnly
        ? 'submitted'
        : 'failed';

  const requestHash = computeRequestHash({
    request_type: input.request_type,
    automatic_source: automaticSource ?? null,
    category: input.category,
    source_reference: input.source_reference ?? null,
    channels: [...input.channels].sort(),
    recipient_categories: [...effectiveRecipientCategories].sort(),
    targets: input.targets,
    composition: input.composition,
    attachments: input.attachments,
    scheduled_at: input.scheduled_at ?? null,
    simulate_external: input.simulate_external,
    allow_partial_channels: input.allow_partial_channels,
  });

  const providerSummary = Object.fromEntries(Object.entries(stacks).map(([ch, st]) => [
    ch,
    { provider: st.provider ?? null, sender: st.sender ?? null, template: st.template ?? null },
  ]));

  const { data, error } = await adminDb().rpc('service_submit_communication_request', {
    p_institute_id: actor.instituteId,
    p_actor_member_id: actor.memberId,
    p_enqueue_outbox: enqueueOutbox,
    p_request: {
      request_type: requestType,
      category: input.category,
      composition_mode: input.composition.mode,
      status: initialStatus,
      scheduled_at: input.scheduled_at ?? null,
      title: reqTitle.slice(0, 200),
      subject: reqSubject,
      content: reqContent || reqTitle,
      channels: input.channels,
      attachments: normalizedAttachments,
      template_id: primaryTemplate?.id ?? null,
      template_key: primaryTemplate?.key ?? null,
      template_language: primaryTemplate?.language ?? null,
      template_version: primaryTemplate?.version ?? null,
      audience_criteria: {
        targets: effectiveTargets,
        source_reference: input.source_reference ?? null,
        ...(automaticSource ? { automatic_source: automaticSource } : {}),
        recipient_categories: effectiveRecipientCategories,
        personalized: personalized,
        client_variables: clientVars,
      },
      idempotency_key: input.idempotency_key,
      request_hash: requestHash,
      recipient_count: isScheduled ? 0 : summary.recipient_count,
      student_count: isScheduled ? 0 : summary.student_count,
      member_count: isScheduled ? 0 : summary.member_count,
      guardian_count: isScheduled ? 0 : summary.guardian_count,
      eligible_in_app_count: isScheduled ? 0 : (hasInApp ? summary.eligible_in_app_count : 0),
      deferred_count: isScheduled ? 0 : summary.deferred_count,
      suppressed_count: isScheduled ? 0 : summary.suppressed_count,
      invalid_count: isScheduled ? 0 : summary.invalid_count,
      provider_summary: providerSummary,
      external_simulation_only: externalSimulationOnly,
    } as unknown as Json,
    // For scheduled requests, recipients are resolved at execution time (never prematurely frozen!).
    p_recipients: (isScheduled ? [] : snapshotRecipients) as unknown as Json,
  });

  if (error) {
    if (error.message.includes('IDEMPOTENCY_CONFLICT') || error.code === '23505') {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was already used with different request content');
    }
    if (error.message.includes('INVALID_SCHEDULE') || error.code === '22023') {
      throw new AppError(400, 'INVALID_SCHEDULE', 'Scheduled execution time must be in the future');
    }
    if (error.code === '42501') throw new AppError(403, 'PERMISSION_DENIED', 'Not authorized to submit communication request');
    throw dbError();
  }

  const result = data as { already_exists: boolean; request_id: string; status: string; recipient_count: number; outbox_event_id?: string };
  let externalPreparation: { status: 'not_requested' | 'prepared' | 'blocked'; channel: 'email' | null; generated: number; existing: number; skipped: number; reserved: number; reused_reservations: number; reason?: string } = {
    status: hasEmail && input.simulate_external ? 'not_requested' : hasEmail ? 'blocked' : 'not_requested',
    channel: hasEmail && !input.simulate_external ? 'email' : null,
    generated: 0,
    existing: 0,
    skipped: 0,
    reserved: 0,
    reused_reservations: 0,
    ...(!hasEmail || input.simulate_external ? {} : { reason: emailPreparationAvailable ? 'NO_ELIGIBLE_EMAIL_RECIPIENTS' : emailBlockedReason ?? 'PROVIDER_OR_SENDER_UNAVAILABLE' }),
  };
  if (externalEmailPreparationRequested) {
    const provider = stacks.email!.provider as { provider_config_id?: string; provider?: import('../providers/registry.js').ProviderId; ownership_model?: import('../providers/registry.js').OwnershipModel };
    const sender = stacks.email!.sender as { sender_identity_id?: string };
    const emailTemplate = stacks.email!.resolvedTemplate;
    const recipientRenderings: DeliveryRecipientRendering[] = recipients
      .filter((recipient) => recipient.channel_summary.email?.status === 'eligible')
      .map((recipient) => {
        const rendered = emailTemplate
          ? renderTemplate({
            channel: 'email',
            content: emailTemplate.content,
            variableSchema: emailTemplate.variableSchema,
            variables: { ...clientVars, ...recipient.variables },
            timezone,
          })
          : { subject: input.composition.mode === 'custom' ? input.composition.subject ?? input.composition.title : reqSubject ?? reqTitle, text: input.composition.mode === 'custom' ? input.composition.content : reqContent };
        return {
          recipient_type: recipient.recipient_type,
          student_id: recipient.student_id,
          member_id: recipient.member_id,
          guardian_slot: recipient.guardian_slot,
          enquiry_id: recipient.enquiry_id,
          subject: String(rendered.subject ?? reqSubject ?? reqTitle),
          text: String(rendered.text ?? rendered.body ?? reqContent),
          ...(typeof rendered.html === 'string' ? { html: rendered.html } : {}),
        };
      });
    // Ensure the same stable recipient identity is used on retries after the request RPC has committed.
    const recipientRenderingByKey = new Map(recipientRenderings.map((rendering) => [deliveryRecipientKey(rendering), rendering]));
    const generated = await generateDeliveriesForRequest({
      instituteId: actor.instituteId,
      requestId: result.request_id,
      channel: 'email',
      providerConfigId: provider.provider_config_id!,
      provider: provider.provider!,
      providerOwnershipModel: provider.ownership_model!,
      senderIdentityId: sender.sender_identity_id,
      templateId: stacks.email!.resolvedTemplate?.id ?? null,
      templateApprovalId: stacks.email!.resolvedTemplate?.approvalId ?? null,
      isSimulated: false,
      recipientRenderings: [...recipientRenderingByKey.values()],
    });
    if (generated.deliveryIds.length === 0) {
      externalPreparation = {
        status: 'blocked', channel: 'email', generated: generated.generated,
        existing: generated.existing, skipped: generated.skipped, reserved: 0, reused_reservations: 0,
        reason: 'NO_ELIGIBLE_EMAIL_RECIPIENTS',
      };
    } else {
      try {
        const reservation = await reserveManagedEmailDeliveries({ instituteId: actor.instituteId, deliveryIds: generated.deliveryIds });
        externalPreparation = {
          status: 'prepared', channel: 'email', generated: generated.generated,
          existing: generated.existing, skipped: generated.skipped,
          reserved: reservation.reserved, reused_reservations: reservation.reused,
        };
      } catch (error) {
        if (!(error instanceof AppError) || error.status >= 500) throw error;
        externalPreparation = {
          status: 'blocked', channel: 'email', generated: generated.generated,
          existing: generated.existing, skipped: generated.skipped, reserved: 0, reused_reservations: 0,
          reason: error.code,
        };
      }
    }
  }
  if (hasEmail && !input.simulate_external) {
    await persistEmailPreparation(actor.instituteId, result.request_id, {
      status: externalPreparation.status,
      generated: externalPreparation.generated,
      existing: externalPreparation.existing,
      skipped: externalPreparation.skipped,
      reserved: externalPreparation.reserved,
      reused_reservations: externalPreparation.reused_reservations,
      ...(externalPreparation.reason ? { reason: externalPreparation.reason } : {}),
      recorded_at: new Date().toISOString(),
    });
  }
  logger.info({
    instituteId: actor.instituteId,
    requestId: result.request_id,
    requestType,
    channels: input.channels,
    recipientCount: result.recipient_count,
    alreadyExists: result.already_exists,
    externalSimulationOnly,
  }, 'Communication request submitted');

  return {
    ...result,
    source_reference: input.source_reference ?? null,
    external_simulation_only: externalSimulationOnly,
    external_delivery_enabled: false,
    external_preparation: externalPreparation,
  };
}

export async function listCommunicationRequests(
  instituteId: string,
  query: z.infer<typeof listRequestsQuerySchema>,
) {
  let req = adminDb().from('communication_requests').select(REQUEST_CONTEXT_COLUMNS, { count: 'exact' })
    .eq('institute_id', instituteId);
  if (query.request_type) req = req.eq('request_type', query.request_type);
  if (query.category) req = req.eq('category', query.category);
  if (query.status) req = req.eq('status', query.status);
  if (query.channel) req = req.contains('channels', [query.channel]);
  if (query.from) req = req.gte('created_at', query.from);
  if (query.to) req = req.lte('created_at', query.to);
  const { data, error, count } = await req
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(query.offset, query.offset + query.limit - 1);
  if (error) throw dbError();
  return { requests: (data ?? []).map((row) => addContextReference(row)), total: count ?? 0, limit: query.limit, offset: query.offset };
}

export async function getCommunicationRequestById(instituteId: string, requestId: string) {
  const { data, error } = await adminDb().from('communication_requests').select(REQUEST_CONTEXT_COLUMNS)
    .eq('institute_id', instituteId).eq('id', requestId).maybeSingle();
  if (error) throw dbError();
  if (!data) throw new AppError(404, 'NOT_FOUND', 'Communication request not found');
  return addContextReference(data);
}

export async function listRequestRecipients(
  instituteId: string,
  requestId: string,
  query: z.infer<typeof listRecipientsQuerySchema>,
) {
  // Confirm request belongs to tenant first.
  await getCommunicationRequestById(instituteId, requestId);
  let req = adminDb().from('communication_request_recipients').select(RECIPIENT_COLUMNS, { count: 'exact' })
    .eq('institute_id', instituteId).eq('request_id', requestId);
  if (query.recipient_type) req = req.eq('recipient_type', query.recipient_type);
  if (query.processing_status) req = req.eq('processing_status', query.processing_status);
  if (query.eligibility_status) req = req.eq('eligibility_status', query.eligibility_status);
  const { data, error, count } = await req
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(query.offset, query.offset + query.limit - 1);
  if (error) throw dbError();
  return { recipients: data ?? [], total: count ?? 0, limit: query.limit, offset: query.offset };
}

export async function cancelCommunicationRequest(
  instituteId: string,
  memberId: string,
  requestId: string,
  reason?: string,
) {
  const { data, error } = await adminDb().rpc('service_cancel_communication_request', {
    p_institute_id: instituteId,
    p_request_id: requestId,
    p_actor_member_id: memberId,
    p_reason: reason ?? undefined,
  });
  if (error) {
    if (error.message.includes('REQUEST_NOT_FOUND') || error.code === 'P0002') {
      throw new AppError(404, 'NOT_FOUND', 'Communication request not found');
    }
    if (error.message.includes('USE_ANNOUNCEMENT_WITHDRAW')) {
      throw new AppError(409, 'USE_ANNOUNCEMENT_WITHDRAW', 'Use announcement withdrawal endpoint for announcements');
    }
    if (error.message.includes('REQUEST_NOT_CANCELLABLE') || error.code === '23514') {
      throw new AppError(409, 'REQUEST_NOT_CANCELLABLE', 'Request can no longer be cancelled');
    }
    if (error.code === '42501') throw new AppError(403, 'PERMISSION_DENIED', 'Not authorized to cancel request');
    throw dbError();
  }
  logger.info({ instituteId, requestId, memberId }, 'Communication request cancelled');
  return data;
}

export async function rescheduleCommunicationRequest(
  instituteId: string,
  memberId: string,
  requestId: string,
  scheduledAtIso: string,
  expectedScheduleRevision?: number,
) {
  if (new Date(scheduledAtIso).getTime() <= Date.now()) {
    throw new AppError(400, 'INVALID_SCHEDULE', 'Scheduled execution time must be in the future');
  }
  const { data, error } = await adminDb().rpc('service_reschedule_communication_request', {
    p_institute_id: instituteId,
    p_request_id: requestId,
    p_actor_member_id: memberId,
    p_expected_schedule_revision: expectedScheduleRevision ?? null,
    p_scheduled_at: scheduledAtIso,
  });
  if (error) {
    if (error.message.includes('REQUEST_NOT_FOUND') || error.code === 'P0002') {
      throw new AppError(404, 'NOT_FOUND', 'Communication request not found');
    }
    if (error.message.includes('VERSION_CONFLICT') || error.code === '40001') {
      throw new AppError(409, 'VERSION_CONFLICT', 'Schedule revision changed. Reload and retry.');
    }
    if (error.message.includes('INVALID_SCHEDULE') || error.code === '22023') {
      throw new AppError(400, 'INVALID_SCHEDULE', 'Scheduled execution time must be in the future');
    }
    if (error.message.includes('USE_ANNOUNCEMENT_SCHEDULE')) {
      throw new AppError(409, 'USE_ANNOUNCEMENT_SCHEDULE', 'Use announcement schedule endpoint for announcements');
    }
    if (error.message.includes('REQUEST_NOT_RESCHEDULABLE') || error.code === '23514') {
      throw new AppError(409, 'REQUEST_NOT_RESCHEDULABLE', 'Request can no longer be rescheduled');
    }
    if (error.code === '42501') throw new AppError(403, 'PERMISSION_DENIED', 'Not authorized to reschedule request');
    throw dbError();
  }
  logger.info({ instituteId, requestId, memberId }, 'Communication request rescheduled');
  return data;
}

export type RequestExecutionRow = {
  id: string;
  institute_id: string;
  request_type: 'individual' | 'bulk';
  category: PreviewInput['category'];
  composition_mode: 'custom' | 'template';
  title: string;
  subject: string | null;
  content: string;
  channels: Channel[];
  template_id: string | null;
  template_key: string | null;
  template_language: string | null;
  audience_criteria: Record<string, unknown>;
  external_simulation_only: boolean;
  attachments: Json;
  provider_summary: Json;
};

export async function loadRequestExecutionRow(instituteId: string, requestId: string): Promise<RequestExecutionRow | null> {
  const { data, error } = await adminDb()
    .from('communication_requests')
    .select('id,institute_id,request_type,category,composition_mode,title,subject,content,channels,template_id,template_key,template_language,audience_criteria,external_simulation_only,attachments,provider_summary')
    .eq('institute_id', instituteId)
    .eq('id', requestId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    ...data,
    request_type: data.request_type as 'individual' | 'bulk',
    category: data.category as PreviewInput['category'],
    composition_mode: data.composition_mode as 'custom' | 'template',
    channels: (Array.isArray(data.channels) ? data.channels : ['in_app']) as Channel[],
    audience_criteria: (data.audience_criteria && typeof data.audience_criteria === 'object' ? data.audience_criteria : {}) as Record<string, unknown>,
  };
}

/** Re-resolves audience, eligibility, and pinned template rendering at scheduled execution time. */
export async function buildRequestSnapshotForExecution(
  actor: ManualAudienceActor,
  row: RequestExecutionRow,
  now: Date,
) {
  const criteria = row.audience_criteria;
  const targets = (Array.isArray(criteria.targets) ? criteria.targets : []) as PreviewInput['targets'];
  const recipientCategories = (Array.isArray(criteria.recipient_categories)
    ? criteria.recipient_categories
    : ['student']) as PreviewInput['recipient_categories'];
  const personalized = Boolean(criteria.personalized);
  const clientVars = (criteria.client_variables && typeof criteria.client_variables === 'object'
    ? criteria.client_variables
    : {}) as Record<string, string | number>;
  const parsedReference = sourceReferenceSchema.safeParse(criteria.source_reference);
  if (criteria.source_reference !== null && criteria.source_reference !== undefined && !parsedReference.success) {
    throw new AppError(409, 'CONTEXT_REFERENCE_INVALID', 'Scheduled communication context is invalid');
  }
  const contextual = parsedReference.success
    ? await resolveContextualContext(actor, parsedReference.data, targets)
    : undefined;
  if (contextual) assertTargetsRemainWithinContext(contextual, targets);
  if (contextual && contextual.category !== row.category) {
    throw new AppError(409, 'CONTEXT_CATEGORY_MISMATCH', 'Scheduled communication context no longer matches its category');
  }
  const effectiveTargets = targets.length ? targets : contextual?.targets ?? [];
  if (!effectiveTargets.length) throw new AppError(409, 'CONTEXT_TARGETS_UNAVAILABLE', 'Scheduled communication has no eligible contextual audience');
  const hasInApp = row.channels.includes('in_app');
  const hasEmail = row.channels.includes('email') && !row.external_simulation_only;

  const resolved = await resolveManualAudience({
    actor,
    requestType: row.request_type,
    targets: effectiveTargets,
    recipientCategories,
    channels: row.channels,
    category: row.category,
    personalizedForStudent: personalized,
    now,
  });
  if (contextual) for (const recipient of resolved.recipients) Object.assign(recipient.variables, contextual.variables);

  let emailDelivery: {
    providerConfigId: string;
    provider: import('../providers/registry.js').ProviderId;
    ownershipModel: import('../providers/registry.js').OwnershipModel;
    senderIdentityId: string;
    templateId: string | null;
    templateApprovalId: string | null;
    renderings: DeliveryRecipientRendering[];
  } | null = null;
  if (hasEmail) {
    const providerSummary = row.provider_summary && typeof row.provider_summary === 'object'
      ? row.provider_summary as Record<string, unknown> : {};
    const savedEmail = providerSummary.email && typeof providerSummary.email === 'object'
      ? providerSummary.email as Record<string, unknown> : {};
    const savedTemplate = savedEmail.template && typeof savedEmail.template === 'object'
      ? savedEmail.template as Record<string, unknown> : {};
    const savedProvider = savedEmail.provider && typeof savedEmail.provider === 'object'
      ? savedEmail.provider as Record<string, unknown> : {};
    const savedSender = savedEmail.sender && typeof savedEmail.sender === 'object'
      ? savedEmail.sender as Record<string, unknown> : {};
    const emailTemplateId = typeof savedTemplate.template_id === 'string' ? savedTemplate.template_id : undefined;
    const emailInput: PreviewInput = {
      request_type: row.request_type,
      category: row.category,
      channels: ['email'],
      recipient_categories: recipientCategories,
      targets,
      ...(parsedReference.success && parsedReference.data ? { source_reference: parsedReference.data } : {}),
      composition: row.composition_mode === 'custom'
        ? { mode: 'custom', title: row.title, subject: row.subject ?? undefined, content: row.content }
        : { mode: 'template', template_id: emailTemplateId, template_key: row.template_key ?? undefined,
          language: row.template_language ?? 'en', variables: clientVars },
      attachments: Array.isArray(row.attachments) ? row.attachments.filter((ref): ref is { file_id: string } =>
        Boolean(ref && typeof ref === 'object' && 'file_id' in ref && typeof ref.file_id === 'string')) : [],
    };
    const emailStack = (await resolveChannelStack(actor.instituteId, emailInput, resolved.timezone,
      contextual?.variables, contextual?.template_key)).email;
    const provider = emailStack?.provider as { preparation_available?: boolean; provider_config_id?: string; provider?: import('../providers/registry.js').ProviderId; ownership_model?: import('../providers/registry.js').OwnershipModel } | undefined;
    const sender = emailStack?.sender as { preparation_available?: boolean; sender_identity_id?: string } | undefined;
    const emailEntitlements = await resolveCommunicationEntitlements(actor.instituteId);
    if (emailStack && provider?.preparation_available && provider.provider_config_id
      && provider.provider === 'resend' && provider.ownership_model === 'managed'
      && sender?.preparation_available && sender.sender_identity_id
      && isCommunicationEntitled(emailEntitlements, 'email', 'managed')
      && provider.provider_config_id === savedProvider.provider_config_id
      && sender.sender_identity_id === savedSender.sender_identity_id
      && (row.composition_mode !== 'template' || emailStack.resolvedTemplate)) {
      const renderings = resolved.recipients
        .filter((recipient) => recipient.channel_summary.email?.status === 'eligible')
        .map((recipient) => {
          const rendered = emailStack.resolvedTemplate
            ? renderTemplate({ channel: 'email', content: emailStack.resolvedTemplate.content,
              variableSchema: emailStack.resolvedTemplate.variableSchema,
              variables: { ...clientVars, ...recipient.variables }, timezone: resolved.timezone })
            : { subject: row.subject ?? row.title, text: row.content };
          return {
            recipient_type: recipient.recipient_type, student_id: recipient.student_id,
            member_id: recipient.member_id, guardian_slot: recipient.guardian_slot,
            enquiry_id: recipient.enquiry_id,
            subject: String(rendered.subject ?? row.subject ?? row.title),
            text: String(rendered.text ?? rendered.body ?? row.content),
            ...(typeof rendered.html === 'string' ? { html: rendered.html } : {}),
          };
        });
      if (renderings.length > 0) {
        emailDelivery = { providerConfigId: provider.provider_config_id, provider: provider.provider,
          ownershipModel: provider.ownership_model, senderIdentityId: sender.sender_identity_id,
          templateId: emailStack.resolvedTemplate?.id ?? null,
          templateApprovalId: emailStack.resolvedTemplate?.approvalId ?? null, renderings };
      }
    }
  }

  // Preserve pinned template_id when template mode was scheduled (do not silently swap versions!).
  let pinnedTemplate: { content: Record<string, unknown>; variableSchema: string[]; id: string } | undefined;
  if (row.composition_mode === 'template' && row.template_id) {
    const tpl = await resolveTemplate({
      instituteId: actor.instituteId,
      templateKey: row.template_key ?? 'custom',
      templateIdOverride: row.template_id,
      channel: hasInApp ? 'in_app' : row.channels[0]!,
      language: row.template_language ?? 'en',
    });
    if (tpl.template_id && tpl.content) {
      pinnedTemplate = {
        id: tpl.template_id,
        content: tpl.content,
        variableSchema: tpl.variable_schema ?? [],
      };
    }
  }

  const snapshotRecipients = resolved.recipients.map((r) => {
    let renderedTitle: string | null = null;
    let renderedMessage: string | null = null;
    if (r.in_app_eligible && hasInApp) {
      if (pinnedTemplate) {
        const rendered = renderTemplate({
          channel: 'in_app',
          content: pinnedTemplate.content,
          variableSchema: pinnedTemplate.variableSchema,
          variables: { ...sanitizeClientVariables(clientVars), ...r.variables },
          timezone: resolved.timezone,
        });
        renderedTitle = String(rendered.title ?? row.title).slice(0, 200);
        renderedMessage = String(rendered.message ?? row.content).slice(0, 2000);
      } else {
        renderedTitle = row.title.slice(0, 200);
        renderedMessage = row.content.slice(0, 2000);
      }
    }

    const processingStatus = r.in_app_eligible && hasInApp
      ? 'pending'
      : row.external_simulation_only && r.recipient_type !== 'enquiry'
        ? 'simulated'
        : r.eligibility_status === 'invalid'
          ? 'invalid'
          : r.eligibility_status === 'deferred'
            ? 'deferred'
            : 'suppressed';

    const processingReason = processingStatus === 'pending'
      ? null
      : processingStatus === 'simulated'
        ? 'SIMULATED_ONLY'
        : r.eligibility_reason;

    return {
      recipient_type: r.recipient_type,
      student_id: r.student_id,
      member_id: r.member_id,
      guardian_slot: r.guardian_slot,
      enquiry_id: r.enquiry_id,
      destination_hash: r.destination_hash,
      destination_masked: r.destination_masked,
      in_app_eligible: r.in_app_eligible && hasInApp,
      eligibility_status: r.eligibility_status,
      eligibility_reason: r.eligibility_reason,
      channel_summary: r.channel_summary,
      template_id: pinnedTemplate?.id ?? row.template_id,
      rendered_title: renderedTitle,
      rendered_message: renderedMessage,
      processing_status: processingStatus,
      processing_reason: processingReason,
    };
  });

  return {
    snapshotRecipients,
    emailDelivery,
    counts: {
      recipient_count: resolved.summary.recipient_count,
      student_count: resolved.summary.student_count,
      member_count: resolved.summary.member_count,
      guardian_count: resolved.summary.guardian_count,
      eligible_in_app_count: hasInApp ? resolved.summary.eligible_in_app_count : 0,
      deferred_count: resolved.summary.deferred_count,
      suppressed_count: resolved.summary.suppressed_count,
      invalid_count: resolved.summary.invalid_count,
    },
  };
}

/** Idempotently materializes due scheduled managed email and reserves it before worker execution. */
export async function prepareScheduledManagedEmail(
  instituteId: string,
  requestId: string,
  emailDelivery: NonNullable<Awaited<ReturnType<typeof buildRequestSnapshotForExecution>>['emailDelivery']>,
) {
  const generated = await generateDeliveriesForRequest({
    instituteId,
    requestId,
    channel: 'email',
    providerConfigId: emailDelivery.providerConfigId,
    provider: emailDelivery.provider,
    providerOwnershipModel: emailDelivery.ownershipModel,
    senderIdentityId: emailDelivery.senderIdentityId,
    templateId: emailDelivery.templateId,
    templateApprovalId: emailDelivery.templateApprovalId,
    isSimulated: false,
    recipientRenderings: emailDelivery.renderings,
  });
  if (!generated.deliveryIds.length) return { prepared: false, reason: 'NO_ELIGIBLE_EMAIL_RECIPIENTS' as const, generated };
  const { data: deliveries, error } = await adminDb().from('institute_notification_deliveries')
    .select('id,status,reservation_status').eq('institute_id', instituteId).in('id', generated.deliveryIds);
  if (error) throw dbError();
  const reservable = (deliveries ?? []).filter((delivery) =>
    ['queued', 'deferred', 'retry_scheduled'].includes(delivery.status)
    && !['settled', 'released'].includes(delivery.reservation_status ?? ''));
  if (!reservable.length) return { prepared: true, generated, reservation: { reserved: 0, reused: 0 } };
  const reservation = await reserveManagedEmailDeliveries({
    instituteId, deliveryIds: reservable.map((delivery) => delivery.id),
  });
  return { prepared: true, generated, reservation };
}
