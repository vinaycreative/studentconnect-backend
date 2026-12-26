import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { isSimulatedProvidersAllowed, type ProviderId } from '../providers/registry.js';
import type { Channel } from '../settings/policy.js';
import { TEMPLATE_COLUMNS } from './templates.service.js';

export type TemplateResolutionReason =
  | 'RESOLVED'
  | 'SIMULATED_ONLY'
  | 'TEMPLATE_NOT_FOUND'
  | 'TEMPLATE_DISABLED'
  | 'TEMPLATE_NOT_AUTHORIZED'
  | 'CHANNEL_MISMATCH'
  | 'APPROVAL_NOT_FOUND'
  | 'APPROVAL_PENDING'
  | 'APPROVAL_REJECTED'
  | 'APPROVAL_PAUSED'
  | 'APPROVAL_REVOKED';

export interface ResolvedTemplateResult {
  available: boolean;
  simulated_available: boolean;
  reason: TemplateResolutionReason;
  language_fallback_used: boolean;
  template_id?: string;
  template_key?: string;
  ownership_model?: 'system' | 'institute';
  channel: Channel;
  language?: string;
  version_number?: number;
  subject?: string | null;
  content?: Record<string, unknown>;
  variable_schema?: string[];
  approval_id?: string;
  provider_template_ref?: string | null;
  provider_template_category?: string | null;
}

const requiresExternalTemplateApproval = (channel: Channel, provider?: ProviderId): boolean => {
  if (channel === 'in_app') return false;
  if (channel === 'email' && (provider === 'smtp' || provider === 'resend' || provider === 'ses')) return false;
  return channel === 'sms' || channel === 'whatsapp';
};

/**
 * Deterministic internal template resolver.
 * Precedence:
 *   1. Active institute-specific template in requested language
 *   2. Active system template in requested language
 *   3. Approved default language fallback ('en') when allowLanguageFallback !== false
 * Never bypasses missing provider approval, never returns credentials, never sends messages.
 */
export async function resolveTemplate(input: {
  instituteId: string;
  templateKey: string;
  channel: Channel;
  language?: string;
  providerConfigId?: string;
  provider?: ProviderId;
  senderIdentityId?: string | null;
  templateIdOverride?: string;
  allowLanguageFallback?: boolean;
}): Promise<ResolvedTemplateResult> {
  const db = adminDb();
  const requestedLang = input.language || 'en';
  const allowFallback = input.allowLanguageFallback !== false && requestedLang !== 'en';
  let fallbackUsed = false;

  let template: {
    id: string;
    ownership_model: string;
    institute_id: string | null;
    template_key: string;
    channel: string;
    language: string;
    version_number: number;
    status: string;
    subject: string | null;
    content: unknown;
    variable_schema: unknown;
  } | null = null;

  if (input.templateIdOverride) {
    const { data, error } = await db
      .from('communication_templates')
      .select(TEMPLATE_COLUMNS)
      .eq('id', input.templateIdOverride)
      .maybeSingle();
    if (error) throw new AppError(500, 'TEMPLATE_DATABASE_ERROR', 'Unable to resolve template');
    if (!data) return { available: false, simulated_available: false, reason: 'TEMPLATE_NOT_FOUND', language_fallback_used: false, channel: input.channel };
    if (data.ownership_model === 'institute' && data.institute_id !== input.instituteId) {
      return { available: false, simulated_available: false, reason: 'TEMPLATE_NOT_AUTHORIZED', language_fallback_used: false, channel: input.channel };
    }
    if (data.channel !== input.channel) {
      return { available: false, simulated_available: false, reason: 'CHANNEL_MISMATCH', language_fallback_used: false, channel: input.channel };
    }
    if (data.status !== 'active') {
      return { available: false, simulated_available: false, reason: 'TEMPLATE_DISABLED', language_fallback_used: false, channel: input.channel, template_id: data.id };
    }
    template = data;
  } else {
    const findActive = async (lang: string) => {
      const { data: inst } = await db
        .from('communication_templates')
        .select(TEMPLATE_COLUMNS)
        .eq('ownership_model', 'institute')
        .eq('institute_id', input.instituteId)
        .eq('template_key', input.templateKey)
        .eq('channel', input.channel)
        .eq('language', lang)
        .eq('status', 'active')
        .maybeSingle();
      if (inst) return inst;
      const { data: sys } = await db
        .from('communication_templates')
        .select(TEMPLATE_COLUMNS)
        .eq('ownership_model', 'system')
        .is('institute_id', null)
        .eq('template_key', input.templateKey)
        .eq('channel', input.channel)
        .eq('language', lang)
        .eq('status', 'active')
        .maybeSingle();
      return sys;
    };
    template = await findActive(requestedLang);
    if (!template && allowFallback) {
      template = await findActive('en');
      fallbackUsed = Boolean(template);
    }
  }

  if (!template) {
    return { available: false, simulated_available: false, reason: 'TEMPLATE_NOT_FOUND', language_fallback_used: false, channel: input.channel };
  }

  const base = {
    channel: input.channel,
    language_fallback_used: fallbackUsed,
    template_id: template.id,
    template_key: template.template_key,
    ownership_model: template.ownership_model as 'system' | 'institute',
    language: template.language,
    version_number: template.version_number,
    subject: template.subject,
    content: (template.content ?? {}) as Record<string, unknown>,
    variable_schema: Array.isArray(template.variable_schema) ? (template.variable_schema as string[]) : [],
  };

  if (!requiresExternalTemplateApproval(input.channel, input.provider)) {
    return { ...base, available: true, simulated_available: true, reason: 'RESOLVED' };
  }

  if (!input.providerConfigId) {
    return { ...base, available: false, simulated_available: false, reason: 'APPROVAL_NOT_FOUND' };
  }

  // Approval must match exact template_id (version), provider_config_id, language, and optional sender_identity_id.
  let approvalQuery = db
    .from('communication_template_approvals')
    .select('id,approval_status,approval_mode,is_simulated,provider_template_ref,provider_template_category,ownership_model,institute_id')
    .eq('template_id', template.id)
    .eq('provider_config_id', input.providerConfigId)
    .eq('language', template.language);
  approvalQuery = input.senderIdentityId
    ? approvalQuery.eq('sender_identity_id', input.senderIdentityId)
    : approvalQuery.is('sender_identity_id', null);

  const { data: approvals, error: appErr } = await approvalQuery;
  if (appErr) throw new AppError(500, 'TEMPLATE_DATABASE_ERROR', 'Unable to verify template approval');
  const approval = (approvals ?? []).find((row) =>
    (row.ownership_model === 'institute' && row.institute_id === input.instituteId)
    || (row.ownership_model === 'managed' && row.institute_id === null));

  if (!approval) {
    return { ...base, available: false, simulated_available: false, reason: 'APPROVAL_NOT_FOUND' };
  }
  if (approval.approval_status === 'rejected') {
    return { ...base, available: false, simulated_available: false, reason: 'APPROVAL_REJECTED', approval_id: approval.id };
  }
  if (approval.approval_status === 'paused') {
    return { ...base, available: false, simulated_available: false, reason: 'APPROVAL_PAUSED', approval_id: approval.id };
  }
  if (approval.approval_status === 'revoked') {
    return { ...base, available: false, simulated_available: false, reason: 'APPROVAL_REVOKED', approval_id: approval.id };
  }
  if (approval.approval_status !== 'approved') {
    return { ...base, available: false, simulated_available: false, reason: 'APPROVAL_PENDING', approval_id: approval.id };
  }
  if (approval.is_simulated || approval.approval_mode === 'simulated') {
    const allowed = isSimulatedProvidersAllowed();
    return {
      ...base,
      available: false,
      simulated_available: allowed,
      reason: allowed ? 'SIMULATED_ONLY' : 'APPROVAL_PENDING',
      approval_id: approval.id,
      provider_template_ref: approval.provider_template_ref,
      provider_template_category: approval.provider_template_category,
    };
  }
  return {
    ...base,
    available: true,
    simulated_available: false,
    reason: 'RESOLVED',
    approval_id: approval.id,
    provider_template_ref: approval.provider_template_ref,
    provider_template_category: approval.provider_template_category,
  };
}
