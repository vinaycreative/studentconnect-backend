import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { logger } from '../../../shared/logger.js';
import type { Json } from '../../../types/supabase.js';
import { isSimulatedProvidersAllowed, type ExternalChannel } from '../providers/registry.js';
import type { Channel } from '../settings/policy.js';
import type {
  createApprovalSchema,
  createSystemTemplateSchema,
  createTemplateVersionSchema,
  customizeTemplateSchema,
  listTemplatesQuerySchema,
  simulatedApprovalOutcomeSchema,
  updateDraftTemplateSchema,
} from './contracts.js';
import { previewTemplateContent, validateTemplateContentAndVariables } from './renderer.js';

export const TEMPLATE_COLUMNS =
  'id,ownership_model,institute_id,template_key,event_type,category,channel,language,name,subject,content,variable_schema,mandatory_variables,version_number,status,allow_customization,system_template_id,revision,activated_at,archived_at,created_at,updated_at' as const;

export const APPROVAL_COLUMNS =
  'id,ownership_model,institute_id,template_id,provider_config_id,sender_identity_id,provider,channel,language,provider_template_ref,provider_template_category,approval_status,approval_mode,is_simulated,rejection_reason,submitted_at,decided_at,version,created_at,updated_at' as const;

const dbError = () => new AppError(500, 'TEMPLATE_DATABASE_ERROR', 'Unable to access communication templates');
const notFound = () => new AppError(404, 'NOT_FOUND', 'Template not found');
const conflict = (code = 'VERSION_CONFLICT', message = 'Template changed. Reload and retry.') =>
  new AppError(409, code, message);

type TemplateActor =
  | { ownershipModel: 'system'; platformAuthId: string }
  | { ownershipModel: 'institute'; instituteId: string; memberId: string };

function mapTemplateDbError(error: { code?: string; message?: string }): AppError {
  const msg = error.message ?? '';
  if (error.code === '23505') return conflict('DUPLICATE_TEMPLATE_OR_APPROVAL', 'A matching template version or approval already exists');
  if (error.code === '42501') {
    if (msg.includes('ENTITLEMENT_LIMIT_EXCEEDED')) {
      return new AppError(403, 'ENTITLEMENT_LIMIT_EXCEEDED', 'Purchased communication template limit reached for this institute');
    }
    if (msg.includes('ENTITLEMENT_DISABLED')) {
      return new AppError(403, 'ENTITLEMENT_DISABLED', 'Your active subscription does not include communication.templates.limit');
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      return new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active subscription is required to perform this business operation');
    }
    return new AppError(403, 'PERMISSION_DENIED', 'Template ownership access denied');
  }
  if (error.code === '23503') return new AppError(400, 'INVALID_REFERENCE', 'Referenced template, provider, or sender does not exist');
  if (error.code === '23514') {
    const msg = error.message ?? '';
    if (msg.includes('ACTIVATED_TEMPLATE_IMMUTABLE')) return conflict('ACTIVATED_TEMPLATE_IMMUTABLE', 'Activated template versions are immutable; create a new version instead');
    if (msg.includes('TEMPLATE_DELETE_FORBIDDEN')) return conflict('TEMPLATE_DELETE_FORBIDDEN', 'Only draft templates can be deleted');
    if (msg.includes('LANGUAGE_MISMATCH')) return new AppError(400, 'LANGUAGE_MISMATCH', 'Approval language must match template language');
    if (msg.includes('CHANNEL_MISMATCH')) return new AppError(400, 'CHANNEL_MISMATCH', 'Approval channel must match template and provider');
    if (msg.includes('SENDER_SCOPE_MISMATCH')) return new AppError(400, 'SENDER_SCOPE_MISMATCH', 'Sender identity does not match provider configuration');
    return new AppError(400, 'INVALID_TEMPLATE_CONFIGURATION', 'Template constraint violated');
  }
  return dbError();
}

const asStringArray = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];

async function nextVersionNumber(actor: TemplateActor, templateKey: string, channel: string, language: string): Promise<number> {
  let query = adminDb()
    .from('communication_templates')
    .select('version_number')
    .eq('ownership_model', actor.ownershipModel)
    .eq('template_key', templateKey)
    .eq('channel', channel)
    .eq('language', language)
    .order('version_number', { ascending: false })
    .limit(1);
  query = actor.ownershipModel === 'system'
    ? query.is('institute_id', null)
    : query.eq('institute_id', actor.instituteId);
  const { data, error } = await query.maybeSingle();
  if (error) throw dbError();
  return (data?.version_number ?? 0) + 1;
}

export async function listTemplates(
  scope: { ownershipModel: 'system' } | { ownershipModel: 'available_for_institute'; instituteId: string },
  filters: z.infer<typeof listTemplatesQuerySchema>,
) {
  let query = adminDb().from('communication_templates').select(TEMPLATE_COLUMNS, { count: 'exact' });
  if (scope.ownershipModel === 'system') {
    query = query.eq('ownership_model', 'system').is('institute_id', null);
  } else {
    query = query.or(`ownership_model.eq.system,and(ownership_model.eq.institute,institute_id.eq.${scope.instituteId})`);
  }
  if (filters.template_key) query = query.eq('template_key', filters.template_key);
  if (filters.category) query = query.eq('category', filters.category);
  if (filters.channel) query = query.eq('channel', filters.channel);
  if (filters.language) query = query.eq('language', filters.language);
  if (filters.status) query = query.eq('status', filters.status);

  const { data, error, count } = await query
    .order('template_key', { ascending: true })
    .order('version_number', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);
  if (error) throw dbError();
  return {
    templates: data ?? [],
    pagination: {
      limit: filters.limit,
      offset: filters.offset,
      total: count ?? 0,
      has_more: filters.offset + (data?.length ?? 0) < (count ?? 0),
    },
  };
}

async function fetchVisibleTemplate(actor: TemplateActor, templateId: string) {
  const { data, error } = await adminDb()
    .from('communication_templates')
    .select(TEMPLATE_COLUMNS)
    .eq('id', templateId)
    .maybeSingle();
  if (error) throw dbError();
  if (!data) return null;
  if (actor.ownershipModel === 'system' && data.ownership_model !== 'system') return null;
  if (actor.ownershipModel === 'institute' && data.ownership_model === 'institute' && data.institute_id !== actor.instituteId) return null;
  return data;
}

async function fetchOwnedTemplate(actor: TemplateActor, templateId: string) {
  const tpl = await fetchVisibleTemplate(actor, templateId);
  if (!tpl) return null;
  if (actor.ownershipModel === 'institute' && tpl.ownership_model !== 'institute') {
    throw new AppError(403, 'SYSTEM_TEMPLATE_READ_ONLY', 'Global system templates cannot be modified directly');
  }
  return tpl;
}

export async function getTemplateById(actor: TemplateActor, templateId: string) {
  const tpl = await fetchVisibleTemplate(actor, templateId);
  if (!tpl) throw notFound();
  return tpl;
}

export async function createSystemTemplate(
  platformAuthId: string,
  input: z.infer<typeof createSystemTemplateSchema>,
) {
  const check = validateTemplateContentAndVariables({
    channel: input.channel,
    subject: input.subject ?? null,
    content: input.content,
    allowedVariables: input.variable_schema,
    mandatoryVariables: input.mandatory_variables,
  });
  if (!check.ok) throw new AppError(400, check.code, check.message);

  const actor: TemplateActor = { ownershipModel: 'system', platformAuthId };
  const versionNumber = await nextVersionNumber(actor, input.template_key, input.channel, input.language);

  const { data, error } = await adminDb()
    .from('communication_templates')
    .insert({
      ownership_model: 'system',
      institute_id: null,
      template_key: input.template_key,
      event_type: input.event_type ?? null,
      category: input.category,
      channel: input.channel,
      language: input.language,
      name: input.name,
      subject: input.subject ?? null,
      content: check.data as unknown as NonNullable<Json>,
      variable_schema: input.variable_schema,
      mandatory_variables: input.mandatory_variables,
      version_number: versionNumber,
      status: 'draft',
      allow_customization: input.allow_customization,
      created_by_platform_auth_id: platformAuthId,
      updated_by_platform_auth_id: platformAuthId,
    })
    .select(TEMPLATE_COLUMNS)
    .single();
  if (error || !data) throw mapTemplateDbError(error ?? {});
  return data;
}

export async function customizeSystemTemplate(
  instituteId: string,
  memberId: string,
  input: z.infer<typeof customizeTemplateSchema>,
) {
  const { data: sys, error: sysErr } = await adminDb()
    .from('communication_templates')
    .select(TEMPLATE_COLUMNS)
    .eq('id', input.system_template_id)
    .eq('ownership_model', 'system')
    .maybeSingle();
  if (sysErr) throw dbError();
  if (!sys) throw new AppError(404, 'SYSTEM_TEMPLATE_NOT_FOUND', 'Originating system template not found');
  if (!sys.allow_customization) {
    throw new AppError(403, 'CUSTOMIZATION_NOT_ALLOWED', 'This protected system template cannot be customized');
  }

  const allowed = asStringArray(sys.variable_schema);
  const mandatory = asStringArray(sys.mandatory_variables);
  const check = validateTemplateContentAndVariables({
    channel: sys.channel as Channel,
    subject: input.subject ?? sys.subject,
    content: input.content,
    allowedVariables: allowed,
    mandatoryVariables: mandatory,
  });
  if (!check.ok) throw new AppError(400, check.code, check.message);

  const language = input.language ?? sys.language;
  const actor: TemplateActor = { ownershipModel: 'institute', instituteId, memberId };
  const versionNumber = await nextVersionNumber(actor, sys.template_key, sys.channel, language);

  const { data, error } = await adminDb()
    .from('communication_templates')
    .insert({
      ownership_model: 'institute',
      institute_id: instituteId,
      template_key: sys.template_key,
      event_type: sys.event_type,
      category: sys.category,
      channel: sys.channel,
      language,
      name: input.name ?? sys.name,
      subject: input.subject !== undefined ? input.subject : sys.subject,
      content: check.data as unknown as NonNullable<Json>,
      variable_schema: allowed,
      mandatory_variables: mandatory,
      version_number: versionNumber,
      status: 'draft',
      allow_customization: true,
      system_template_id: sys.id,
      created_by_member_id: memberId,
      updated_by_member_id: memberId,
    })
    .select(TEMPLATE_COLUMNS)
    .single();
  if (error || !data) throw mapTemplateDbError(error ?? {});
  return data;
}

export async function createNewTemplateVersion(
  actor: TemplateActor,
  baseTemplateId: string,
  input: z.infer<typeof createTemplateVersionSchema>,
) {
  const base = await fetchOwnedTemplate(actor, baseTemplateId);
  if (!base) throw notFound();
  const allowed = asStringArray(base.variable_schema);
  const mandatory = asStringArray(base.mandatory_variables);
  const check = validateTemplateContentAndVariables({
    channel: base.channel as Channel,
    subject: input.subject !== undefined ? input.subject : base.subject,
    content: input.content,
    allowedVariables: allowed,
    mandatoryVariables: mandatory,
  });
  if (!check.ok) throw new AppError(400, check.code, check.message);

  const versionNumber = await nextVersionNumber(actor, base.template_key, base.channel, base.language);
  const { data, error } = await adminDb()
    .from('communication_templates')
    .insert({
      ownership_model: actor.ownershipModel,
      institute_id: actor.ownershipModel === 'institute' ? actor.instituteId : null,
      template_key: base.template_key,
      event_type: base.event_type,
      category: base.category,
      channel: base.channel,
      language: base.language,
      name: input.name ?? base.name,
      subject: input.subject !== undefined ? input.subject : base.subject,
      content: check.data as unknown as NonNullable<Json>,
      variable_schema: allowed,
      mandatory_variables: mandatory,
      version_number: versionNumber,
      status: 'draft',
      allow_customization: base.allow_customization,
      system_template_id: base.system_template_id,
      created_by_platform_auth_id: actor.ownershipModel === 'system' ? actor.platformAuthId : null,
      updated_by_platform_auth_id: actor.ownershipModel === 'system' ? actor.platformAuthId : null,
      created_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .select(TEMPLATE_COLUMNS)
    .single();
  if (error || !data) throw mapTemplateDbError(error ?? {});
  return data;
}

export async function updateDraftTemplate(
  actor: TemplateActor,
  templateId: string,
  input: z.infer<typeof updateDraftTemplateSchema>,
) {
  const current = await fetchOwnedTemplate(actor, templateId);
  if (!current) throw notFound();
  if (current.status !== 'draft' || current.activated_at !== null) {
    throw conflict('ACTIVATED_TEMPLATE_IMMUTABLE', 'Only draft template versions can be edited; create a new version instead');
  }
  if (current.revision !== input.expected_revision) throw conflict();

  const patch: {
    revision: number;
    updated_by_platform_auth_id: string | null;
    updated_by_member_id: string | null;
    name?: string;
    subject?: string | null;
    content?: NonNullable<Json>;
    allow_customization?: boolean;
  } = {
    revision: current.revision + 1,
    updated_by_platform_auth_id: actor.ownershipModel === 'system' ? actor.platformAuthId : null,
    updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
  };
  if (input.name !== undefined) patch.name = input.name;
  if (input.subject !== undefined) patch.subject = input.subject;
  if (input.allow_customization !== undefined && actor.ownershipModel === 'system') {
    patch.allow_customization = input.allow_customization;
  }
  if (input.content !== undefined) {
    const check = validateTemplateContentAndVariables({
      channel: current.channel as Channel,
      subject: input.subject !== undefined ? input.subject : current.subject,
      content: input.content,
      allowedVariables: asStringArray(current.variable_schema),
      mandatoryVariables: asStringArray(current.mandatory_variables),
    });
    if (!check.ok) throw new AppError(400, check.code, check.message);
    patch.content = check.data as unknown as NonNullable<Json>;
  }

  const { data, error } = await adminDb()
    .from('communication_templates')
    .update(patch)
    .eq('id', templateId)
    .eq('revision', input.expected_revision)
    .select(TEMPLATE_COLUMNS)
    .maybeSingle();
  if (error) throw mapTemplateDbError(error);
  if (!data) throw conflict();
  return data;
}

export async function activateTemplateVersion(actor: TemplateActor, templateId: string, expectedRevision: number) {
  const current = await fetchOwnedTemplate(actor, templateId);
  if (!current) throw notFound();
  if (current.status === 'active') return current;
  if (current.status === 'archived') throw conflict('INVALID_LIFECYCLE_STATE', 'Archived template cannot be activated');

  const { data: activated, error } = await adminDb().rpc('service_activate_template_version', {
    p_template_id: templateId,
    p_expected_revision: expectedRevision,
  });
  if (error) throw mapTemplateDbError(error);
  if (!activated) throw conflict();
  return getTemplateById(actor, templateId);
}

export async function archiveTemplateVersion(actor: TemplateActor, templateId: string) {
  const current = await fetchOwnedTemplate(actor, templateId);
  if (!current) throw notFound();
  if (current.status === 'archived') return current;

  const { data, error } = await adminDb()
    .from('communication_templates')
    .update({
      status: 'archived',
      archived_at: new Date().toISOString(),
      revision: current.revision + 1,
      updated_by_platform_auth_id: actor.ownershipModel === 'system' ? actor.platformAuthId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .eq('id', templateId)
    .eq('revision', current.revision)
    .select(TEMPLATE_COLUMNS)
    .maybeSingle();
  if (error) throw mapTemplateDbError(error);
  if (!data) throw conflict();
  return data;
}

export async function restoreSystemDefaultTemplate(
  instituteId: string,
  memberId: string,
  input: { template_key: string; channel: Channel; language: string },
) {
  const { data, error } = await adminDb()
    .from('communication_templates')
    .update({
      status: 'disabled',
      updated_by_member_id: memberId,
    })
    .eq('ownership_model', 'institute')
    .eq('institute_id', instituteId)
    .eq('template_key', input.template_key)
    .eq('channel', input.channel)
    .eq('language', input.language)
    .eq('status', 'active')
    .select('id');
  if (error) throw dbError();
  return { restored: true, disabled_override_count: data?.length ?? 0 };
}

export async function previewTemplate(
  actor: TemplateActor,
  templateId: string,
  variables?: Record<string, string | number>,
  timezone?: string,
) {
  const tpl = await fetchVisibleTemplate(actor, templateId);
  if (!tpl) throw notFound();
  return {
    template_id: tpl.id,
    template_key: tpl.template_key,
    channel: tpl.channel,
    language: tpl.language,
    version_number: tpl.version_number,
    ...previewTemplateContent({
      channel: tpl.channel as Channel,
      content: (tpl.content ?? {}) as Record<string, unknown>,
      variableSchema: asStringArray(tpl.variable_schema),
      overrides: variables,
      timezone,
    }),
  };
}

export async function createTemplateApproval(
  actor: { ownershipModel: 'managed' } | { ownershipModel: 'institute'; instituteId: string },
  input: z.infer<typeof createApprovalSchema>,
) {
  const db = adminDb();
  const [{ data: tpl, error: tplErr }, { data: cfg, error: cfgErr }] = await Promise.all([
    db.from('communication_templates').select('id,ownership_model,institute_id,channel,language').eq('id', input.template_id).maybeSingle(),
    db.from('communication_provider_configs').select('id,ownership_model,institute_id,channel,provider,is_simulated').eq('id', input.provider_config_id).maybeSingle(),
  ]);
  if (tplErr || cfgErr) throw dbError();
  if (!tpl) throw notFound();
  if (!cfg) throw new AppError(400, 'PROVIDER_NOT_FOUND', 'Provider configuration not found');
  if (tpl.channel === 'in_app') throw new AppError(400, 'APPROVAL_NOT_APPLICABLE', 'In-app templates do not require provider approval');

  const isSimulated = input.is_simulated || cfg.is_simulated;
  if (isSimulated && !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_APPROVALS_DISABLED', 'Simulated approvals are disabled in this environment');
  }

  const { data, error } = await db
    .from('communication_template_approvals')
    .insert({
      ownership_model: actor.ownershipModel,
      institute_id: actor.ownershipModel === 'institute' ? actor.instituteId : null,
      template_id: tpl.id,
      provider_config_id: cfg.id,
      sender_identity_id: input.sender_identity_id ?? null,
      provider: cfg.provider as import('../providers/registry.js').ProviderId,
      channel: cfg.channel as ExternalChannel,
      language: tpl.language,
      provider_template_ref: input.provider_template_ref ?? null,
      provider_template_category: input.provider_template_category ?? null,
      approval_status: 'not_submitted',
      is_simulated: isSimulated,
      version: 1,
    })
    .select(APPROVAL_COLUMNS)
    .single();
  if (error || !data) throw mapTemplateDbError(error ?? {});
  return data;
}

export async function listTemplateApprovals(
  actor: { ownershipModel: 'managed' } | { ownershipModel: 'institute'; instituteId: string },
  templateId?: string,
) {
  let query = adminDb().from('communication_template_approvals').select(APPROVAL_COLUMNS);
  if (actor.ownershipModel === 'managed') {
    query = query.eq('ownership_model', 'managed').is('institute_id', null);
  } else {
    query = query.eq('ownership_model', 'institute').eq('institute_id', actor.instituteId);
  }
  if (templateId) query = query.eq('template_id', templateId);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw dbError();
  return data ?? [];
}

export async function applySimulatedTemplateApproval(
  actor: { ownershipModel: 'managed' } | { ownershipModel: 'institute'; instituteId: string },
  approvalId: string,
  input: z.infer<typeof simulatedApprovalOutcomeSchema>,
) {
  let query = adminDb()
    .from('communication_template_approvals')
    .select(APPROVAL_COLUMNS)
    .eq('id', approvalId)
    .eq('ownership_model', actor.ownershipModel);
  query = actor.ownershipModel === 'managed'
    ? query.is('institute_id', null)
    : query.eq('institute_id', actor.instituteId);
  const { data: current, error: loadErr } = await query.maybeSingle();
  if (loadErr) throw dbError();
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Template approval record not found');
  if (!current.is_simulated || !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'REMOTE_APPROVAL_REQUIRED', 'Real approvals cannot use simulated outcomes');
  }

  const { data: applied, error } = await adminDb().rpc('service_apply_template_approval', {
    p_approval_id: approvalId,
    p_expected_version: input.expected_version,
    p_approval_status: input.outcome,
    p_approval_mode: input.outcome === 'approved' ? 'simulated' : undefined,
    p_provider_template_ref: input.provider_template_ref,
    p_rejection_reason: input.rejection_reason,
  });
  if (error) throw mapTemplateDbError(error);
  if (!applied) throw conflict();

  logger.info({ approvalId, outcome: input.outcome, mode: 'simulated' }, 'Simulated template approval updated');
  const { data: updated } = await adminDb().from('communication_template_approvals').select(APPROVAL_COLUMNS).eq('id', approvalId).single();
  return updated;
}
