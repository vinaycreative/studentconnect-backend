import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { logger } from '../../../shared/logger.js';
import type { Json } from '../../../types/supabase.js';
import { encryptCredentialEnvelope, loadCredentialKeyRing } from './crypto.js';
import {
  externalChannelSchema,
  isSimulatedProvidersAllowed,
  lookupProvider,
  providerIdSchema,
  providerStatusSchema,
  validateProviderConfig,
  validateProviderCredentials,
  type ExternalChannel,
  type OwnershipModel,
  type ProviderId,
} from './registry.js';

export const SAFE_PROVIDER_COLUMNS =
  'id,ownership_model,institute_id,channel,provider,account_label,provider_account_id,is_simulated,status,config,credentials_configured,credentials_updated_at,version,validated_at,verified_at,verification_mode,last_error_code,created_at,updated_at' as const;

const dbError = () => new AppError(500, 'PROVIDER_DATABASE_ERROR', 'Unable to access communication providers');
const notFound = () => new AppError(404, 'NOT_FOUND', 'Provider configuration not found');
const conflict = (code = 'VERSION_CONFLICT', message = 'Provider configuration changed. Reload and retry.') =>
  new AppError(409, code, message);

export const createProviderConfigSchema = z.strictObject({
  channel: externalChannelSchema,
  provider: providerIdSchema,
  account_label: z.string().trim().min(1).max(120),
  provider_account_id: z.string().trim().min(1).max(160),
  is_simulated: z.boolean().default(false),
  config: z.record(z.string(), z.unknown()).default({}),
  credentials: z.record(z.string(), z.unknown()).optional(),
});

export const updateProviderConfigSchema = z.strictObject({
  expected_version: z.number().int().positive(),
  account_label: z.string().trim().min(1).max(120).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
}).refine((v) => v.account_label !== undefined || v.config !== undefined, {
  message: 'At least one updatable field is required',
});

export const replaceCredentialsSchema = z.strictObject({
  expected_version: z.number().int().positive(),
  credentials: z.record(z.string(), z.unknown()),
});

export const listProvidersQuerySchema = z.strictObject({
  channel: externalChannelSchema.optional(),
  provider: providerIdSchema.optional(),
  status: providerStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const validateProviderActionSchema = z.strictObject({
  expected_version: z.number().int().positive().optional(),
  simulate_verification: z.boolean().optional(),
});

export const statusTransitionSchema = z.strictObject({
  expected_version: z.number().int().positive().optional(),
});

export const selectChannelProviderSchema = z.strictObject({
  expected_version: z.number().int().min(0).max(2_147_483_646),
  channel: externalChannelSchema,
  provider_config_id: z.uuid().nullable(),
});

type OwnerActor =
  | { ownershipModel: 'managed'; platformAuthId: string }
  | { ownershipModel: 'institute'; instituteId: string; memberId: string };

function mapProviderDbError(error: { code?: string; message?: string }): AppError {
  if (error.code === '23505') return conflict('DUPLICATE_PROVIDER_ACCOUNT', 'A provider configuration with this account ID already exists');
  if (error.code === '42501') return new AppError(403, 'PERMISSION_DENIED', 'Provider ownership access denied');
  if (error.code === '23514') {
    const msg = error.message ?? '';
    if (msg.includes('PROVIDER_CHANNEL_MISMATCH')) return new AppError(400, 'PROVIDER_CHANNEL_MISMATCH', 'Provider does not match the selected channel');
    if (msg.includes('PROVIDER_UNAVAILABLE')) return conflict('PROVIDER_UNAVAILABLE', 'Disabled or invalid provider cannot be selected');
    return new AppError(400, 'INVALID_PROVIDER_CONFIGURATION', 'Provider configuration constraint violated');
  }
  return dbError();
}

export async function createProviderConfig(
  actor: OwnerActor,
  input: z.infer<typeof createProviderConfigSchema>,
) {
  const entry = lookupProvider(input.channel, input.provider);
  if (!entry) {
    throw new AppError(400, 'UNSUPPORTED_PROVIDER_CHANNEL', `Provider '${input.provider}' is not supported for channel '${input.channel}'`);
  }
  if (!entry.supportedOwnershipModels.includes(actor.ownershipModel)) {
    throw new AppError(400, 'UNSUPPORTED_OWNERSHIP_MODEL', 'Ownership model is not supported for this provider');
  }
  if (input.is_simulated && !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_PROVIDERS_DISABLED', 'Simulated provider configurations are disabled in this environment');
  }

  const configCheck = validateProviderConfig(entry, input.config, { allowSimulatedHost: input.is_simulated });
  if (!configCheck.ok) {
    throw new AppError(400, 'INVALID_PROVIDER_CONFIG', 'Invalid provider non-secret configuration');
  }

  const configId = randomUUID();
  const instituteId = actor.ownershipModel === 'institute' ? actor.instituteId : null;
  let credentialFields: {
    credentials_configured: boolean;
    credential_envelope: NonNullable<Json> | null;
    encryption_key_version: string | null;
    credentials_updated_at: string | null;
  } = {
    credentials_configured: false,
    credential_envelope: null,
    encryption_key_version: null,
    credentials_updated_at: null,
  };

  if (input.credentials !== undefined) {
    const credCheck = validateProviderCredentials(entry, input.credentials);
    if (!credCheck.ok) {
      throw new AppError(400, 'INVALID_PROVIDER_CREDENTIALS', 'Invalid provider credential fields');
    }
    const keyRing = loadCredentialKeyRing();
    const encrypted = encryptCredentialEnvelope(
      { configId, ownershipModel: actor.ownershipModel, instituteId, channel: input.channel, provider: input.provider },
      credCheck.data,
      keyRing,
    );
    credentialFields = {
      credentials_configured: true,
      credential_envelope: encrypted.envelope as unknown as NonNullable<Json>,
      encryption_key_version: encrypted.keyVersion,
      credentials_updated_at: new Date().toISOString(),
    };
  }

  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .insert({
      id: configId,
      ownership_model: actor.ownershipModel,
      institute_id: instituteId,
      channel: input.channel,
      provider: input.provider,
      account_label: input.account_label,
      provider_account_id: input.provider_account_id,
      is_simulated: input.is_simulated,
      status: 'draft',
      config: configCheck.data as unknown as NonNullable<Json>,
      ...credentialFields,
      version: 1,
      created_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      created_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .select(SAFE_PROVIDER_COLUMNS)
    .single();
  if (error || !data) throw mapProviderDbError(error ?? {});

  logger.info({
    providerConfigId: data.id,
    provider: data.provider,
    channel: data.channel,
    instituteId: data.institute_id,
    ownershipModel: data.ownership_model,
    status: data.status,
    credentialsConfigured: data.credentials_configured,
  }, 'Communication provider configuration created');

  return data;
}

export async function listProviderConfigs(
  scope: { ownershipModel: 'managed' } | { ownershipModel: 'institute'; instituteId: string } | { ownershipModel: 'managed_active_for_institute' },
  filters: z.infer<typeof listProvidersQuerySchema>,
) {
  let query = adminDb()
    .from('communication_provider_configs')
    .select(SAFE_PROVIDER_COLUMNS, { count: 'exact' });

  if (scope.ownershipModel === 'managed') {
    query = query.eq('ownership_model', 'managed').is('institute_id', null);
  } else if (scope.ownershipModel === 'managed_active_for_institute') {
    query = query.eq('ownership_model', 'managed').is('institute_id', null).in('status', ['active', 'verified']);
  } else {
    query = query.eq('ownership_model', 'institute').eq('institute_id', scope.instituteId);
  }

  if (filters.channel) query = query.eq('channel', filters.channel);
  if (filters.provider) query = query.eq('provider', filters.provider);
  if (filters.status && scope.ownershipModel !== 'managed_active_for_institute') {
    query = query.eq('status', filters.status);
  }

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);
  if (error) throw dbError();
  return {
    providers: data ?? [],
    pagination: {
      limit: filters.limit,
      offset: filters.offset,
      total: count ?? 0,
      has_more: filters.offset + (data?.length ?? 0) < (count ?? 0),
    },
  };
}

async function fetchOwnedRow(actor: OwnerActor, configId: string) {
  let query = adminDb()
    .from('communication_provider_configs')
    .select(SAFE_PROVIDER_COLUMNS)
    .eq('id', configId)
    .eq('ownership_model', actor.ownershipModel);
  query = actor.ownershipModel === 'managed'
    ? query.is('institute_id', null)
    : query.eq('institute_id', actor.instituteId);
  const { data, error } = await query.maybeSingle();
  if (error) throw dbError();
  return data;
}

export async function getProviderConfigSafe(actor: OwnerActor, configId: string) {
  const row = await fetchOwnedRow(actor, configId);
  if (!row) throw notFound();
  return row;
}

/** Platform administrators may inspect institute provider metadata, but cannot mutate it here. */
export async function getInstituteProviderConfigSafeForPlatform(instituteId: string, configId: string) {
  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .select(SAFE_PROVIDER_COLUMNS)
    .eq('id', configId)
    .eq('ownership_model', 'institute')
    .eq('institute_id', instituteId)
    .maybeSingle();
  if (error) throw dbError();
  if (!data) throw notFound();
  return data;
}

export async function updateProviderConfig(
  actor: OwnerActor,
  configId: string,
  input: z.infer<typeof updateProviderConfigSchema>,
) {
  const current = await fetchOwnedRow(actor, configId);
  if (!current) throw notFound();
  if (current.version !== input.expected_version) throw conflict();

  const patch: {
    version: number;
    account_label?: string;
    config?: NonNullable<Json>;
    updated_by_platform_auth_id?: string | null;
    updated_by_member_id?: string | null;
    status?: string;
    verified_at?: string | null;
    verification_mode?: string | null;
    validated_at?: string | null;
  } = {
    version: current.version + 1,
    updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
    updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
  };
  if (input.account_label !== undefined) patch.account_label = input.account_label;
  if (input.config !== undefined) {
    const entry = lookupProvider(current.channel as ExternalChannel, current.provider as ProviderId);
    if (!entry) throw new AppError(400, 'UNSUPPORTED_PROVIDER_CHANNEL', 'Unsupported provider/channel combination');
    const check = validateProviderConfig(entry, input.config, { allowSimulatedHost: current.is_simulated });
    if (!check.ok) {
      throw new AppError(400, 'INVALID_PROVIDER_CONFIG', 'Invalid provider non-secret configuration');
    }
    patch.config = check.data as unknown as NonNullable<Json>;
    // Non-secret config change invalidates prior remote verification.
    if (['verified', 'active'].includes(current.status)) {
      patch.status = 'draft';
      patch.verified_at = null;
      patch.verification_mode = null;
      patch.validated_at = null;
    }
  }

  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .update(patch)
    .eq('id', configId)
    .eq('version', input.expected_version)
    .select(SAFE_PROVIDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapProviderDbError(error);
  if (!data) throw conflict();
  return data;
}

export async function replaceProviderCredentials(
  actor: OwnerActor,
  configId: string,
  input: z.infer<typeof replaceCredentialsSchema>,
) {
  const current = await fetchOwnedRow(actor, configId);
  if (!current) throw notFound();
  if (current.version !== input.expected_version) throw conflict();

  const entry = lookupProvider(current.channel as ExternalChannel, current.provider as ProviderId);
  if (!entry) throw new AppError(400, 'UNSUPPORTED_PROVIDER_CHANNEL', 'Unsupported provider/channel combination');
  const check = validateProviderCredentials(entry, input.credentials);
  if (!check.ok) {
    throw new AppError(400, 'INVALID_PROVIDER_CREDENTIALS', 'Invalid provider credential fields');
  }

  const keyRing = loadCredentialKeyRing();
  const encrypted = encryptCredentialEnvelope(
    {
      configId: current.id,
      ownershipModel: current.ownership_model as OwnershipModel,
      instituteId: current.institute_id,
      channel: current.channel as ExternalChannel,
      provider: current.provider as ProviderId,
    },
    check.data,
    keyRing,
  );

  // Replacing credentials invalidates prior verification so stale status is never kept.
  const nextStatus = current.status === 'disabled' ? 'disabled' : 'draft';
  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .update({
      credentials_configured: true,
      credential_envelope: encrypted.envelope as unknown as NonNullable<Json>,
      encryption_key_version: encrypted.keyVersion,
      credentials_updated_at: new Date().toISOString(),
      status: nextStatus,
      verified_at: null,
      verification_mode: null,
      validated_at: null,
      last_error_code: null,
      version: current.version + 1,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .eq('id', configId)
    .eq('version', input.expected_version)
    .select(SAFE_PROVIDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapProviderDbError(error);
  if (!data) throw conflict();

  logger.info({
    providerConfigId: data.id,
    provider: data.provider,
    channel: data.channel,
    instituteId: data.institute_id,
    ownershipModel: data.ownership_model,
    status: data.status,
    keyVersion: encrypted.keyVersion,
  }, 'Communication provider credentials replaced');

  return data;
}

/**
 * Performs local structural validation ONLY (never calls real provider APIs).
 * Simulated verification is allowed exclusively when is_simulated=true outside production.
 */
export async function validateProviderConfigState(
  actor: OwnerActor,
  configId: string,
  input: z.infer<typeof validateProviderActionSchema>,
) {
  const current = await fetchOwnedRow(actor, configId);
  if (!current) throw notFound();
  if (input.expected_version !== undefined && current.version !== input.expected_version) throw conflict();
  if (current.status === 'disabled') throw conflict('PROVIDER_DISABLED', 'Disabled provider cannot be validated');

  const entry = lookupProvider(current.channel as ExternalChannel, current.provider as ProviderId);
  if (!entry) throw new AppError(400, 'UNSUPPORTED_PROVIDER_CHANNEL', 'Unsupported provider/channel combination');
  const configCheck = validateProviderConfig(entry, current.config, { allowSimulatedHost: current.is_simulated });
  const now = new Date().toISOString();

  if (!configCheck.ok || !current.credentials_configured) {
    const errorCode = !configCheck.ok ? 'INVALID_PROVIDER_CONFIG' : 'CREDENTIALS_NOT_CONFIGURED';
    const { data, error } = await adminDb()
      .from('communication_provider_configs')
      .update({
        status: 'invalid',
        last_error_code: errorCode,
        verified_at: null,
        verification_mode: null,
        version: current.version + 1,
        updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
        updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
      })
      .eq('id', configId)
      .eq('version', current.version)
      .select(SAFE_PROVIDER_COLUMNS)
      .maybeSingle();
    if (error) throw mapProviderDbError(error);
    if (!data) throw conflict();
    return {
      provider: data,
      validation_outcome: 'invalid' as const,
      remote_verified: false,
      issues: !configCheck.ok ? configCheck.issues : [{ path: 'credentials', message: 'Credentials must be configured' }],
    };
  }

  const simulatedVerify = Boolean(input.simulate_verification && current.is_simulated && isSimulatedProvidersAllowed());
  const nextStatus = simulatedVerify ? 'verified' : 'validated';
  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .update({
      status: nextStatus,
      validated_at: now,
      verified_at: simulatedVerify ? now : null,
      verification_mode: simulatedVerify ? 'simulated' : null,
      last_error_code: null,
      version: current.version + 1,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .eq('id', configId)
    .eq('version', current.version)
    .select(SAFE_PROVIDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapProviderDbError(error);
  if (!data) throw conflict();

  logger.info({
    providerConfigId: data.id,
    provider: data.provider,
    channel: data.channel,
    instituteId: data.institute_id,
    ownershipModel: data.ownership_model,
    status: data.status,
    validationOutcome: nextStatus,
  }, 'Communication provider configuration validated');

  return {
    provider: data,
    validation_outcome: nextStatus,
    remote_verified: false,
    note: simulatedVerify
      ? 'Simulated local verification only; not verified against a live provider.'
      : 'Structural validation only; remote provider verification is not yet implemented.',
  };
}

export async function activateProviderConfig(
  actor: OwnerActor,
  configId: string,
  expectedVersion?: number,
) {
  const current = await fetchOwnedRow(actor, configId);
  if (!current) throw notFound();
  if (expectedVersion !== undefined && current.version !== expectedVersion) throw conflict();
  if (!current.credentials_configured) {
    throw conflict('CREDENTIALS_NOT_CONFIGURED', 'Configure credentials before activating this provider');
  }
  if (current.status === 'invalid') {
    throw conflict('PROVIDER_INVALID', 'Invalid provider configuration cannot be activated');
  }
  if (current.status === 'disabled') {
    throw conflict('PROVIDER_DISABLED', 'Disabled provider must be re-validated before activation');
  }
  // Real (non-simulated) providers must be remotely verified before production activation.
  if (!current.is_simulated && current.verification_mode !== 'remote') {
    throw conflict('PROVIDER_NOT_VERIFIED', 'Real provider must be remotely verified before activation');
  }
  if (current.is_simulated && !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_PROVIDERS_DISABLED', 'Simulated providers cannot be activated in this environment');
  }
  if (current.status === 'active') return current;

  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .update({
      status: 'active',
      version: current.version + 1,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .eq('id', configId)
    .eq('version', current.version)
    .select(SAFE_PROVIDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapProviderDbError(error);
  if (!data) throw conflict();
  return data;
}

export async function disableProviderConfig(
  actor: OwnerActor,
  configId: string,
  expectedVersion?: number,
) {
  const current = await fetchOwnedRow(actor, configId);
  if (!current) throw notFound();
  if (expectedVersion !== undefined && current.version !== expectedVersion) throw conflict();
  if (current.status === 'disabled') return current;

  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .update({
      status: 'disabled',
      version: current.version + 1,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .eq('id', configId)
    .eq('version', current.version)
    .select(SAFE_PROVIDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapProviderDbError(error);
  if (!data) throw conflict();
  return data;
}

export async function selectInstituteChannelProvider(
  instituteId: string,
  memberId: string,
  input: z.infer<typeof selectChannelProviderSchema>,
) {
  const db = adminDb();
  if (input.provider_config_id !== null) {
    const { data: cfg, error: cfgErr } = await db
      .from('communication_provider_configs')
      .select('id,ownership_model,institute_id,channel,status')
      .eq('id', input.provider_config_id)
      .maybeSingle();
    if (cfgErr) throw dbError();
    if (!cfg) throw notFound();
    if (cfg.ownership_model === 'institute' && cfg.institute_id !== instituteId) {
      throw new AppError(404, 'NOT_FOUND', 'Provider configuration not found');
    }
    if (cfg.channel !== input.channel) {
      throw new AppError(400, 'PROVIDER_CHANNEL_MISMATCH', 'Selected provider does not support this channel');
    }
    if (cfg.status === 'disabled' || cfg.status === 'invalid') {
      throw conflict('PROVIDER_UNAVAILABLE', 'Disabled or invalid provider cannot be selected');
    }
  }

  const { data: existing, error: existingErr } = await db
    .from('communication_settings')
    .select('version')
    .eq('institute_id', instituteId)
    .maybeSingle();
  if (existingErr) throw dbError();
  const currentVersion = existing?.version ?? 0;
  if (currentVersion !== input.expected_version) throw conflict();

  const selectionPatch = input.channel === 'email'
    ? { email_provider_config_id: input.provider_config_id }
    : input.channel === 'sms'
      ? { sms_provider_config_id: input.provider_config_id }
      : { whatsapp_provider_config_id: input.provider_config_id };

  if (currentVersion === 0) {
    const { data, error } = await db
      .from('communication_settings')
      .insert({
        institute_id: instituteId,
        version: 1,
        channels: { in_app: true, email: false, sms: false, whatsapp: false },
        categories: {
          announcement: true, enquiry: true, student: true, fees: true,
          attendance: true, academic: true, exam: true, website: true, communication: true,
        },
        events: {},
        reminders: {},
        guardians: { enabled: false, targeting: 'primary' },
        quiet_hours: { enabled: true, start: '21:00', end: '08:00' },
        ...selectionPatch,
        updated_by_member_id: memberId,
      })
      .select('version,email_provider_config_id,sms_provider_config_id,whatsapp_provider_config_id,updated_at')
      .maybeSingle();
    if (error?.code === '23505') throw conflict();
    if (error) throw mapProviderDbError(error);
    if (!data) throw conflict();
    return data;
  }

  const { data, error } = await db
    .from('communication_settings')
    .update({
      ...selectionPatch,
      version: currentVersion + 1,
      updated_by_member_id: memberId,
    })
    .eq('institute_id', instituteId)
    .eq('version', input.expected_version)
    .select('version,email_provider_config_id,sms_provider_config_id,whatsapp_provider_config_id,updated_at')
    .maybeSingle();
  if (error) throw mapProviderDbError(error);
  if (!data) throw conflict();
  return data;
}
