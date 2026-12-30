import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { logger } from '../../../shared/logger.js';
import type { Json } from '../../../types/supabase.js';
import { isSimulatedProvidersAllowed, type ExternalChannel, type ProviderId } from '../providers/registry.js';
import {
  normalizeAndValidateSenderValue,
  type createSenderIdentitySchema,
  type listSendersQuerySchema,
  type selectDefaultSenderSchema,
  type simulatedVerificationSchema,
  type updateSenderIdentitySchema,
} from './contracts.js';

export const SAFE_SENDER_COLUMNS =
  'id,ownership_model,institute_id,provider_config_id,channel,provider,identity_type,display_name,sender_value,reply_to_email,provider_identity_ref,metadata,is_simulated,verification_status,verification_mode,verified_at,activation_status,failure_reason,version,created_at,updated_at' as const;

const dbError = () => new AppError(500, 'SENDER_DATABASE_ERROR', 'Unable to access sender identities');
const notFound = () => new AppError(404, 'NOT_FOUND', 'Sender identity not found');
const conflict = (code = 'VERSION_CONFLICT', message = 'Sender identity changed. Reload and retry.') =>
  new AppError(409, code, message);

type SenderActor =
  | { ownershipModel: 'managed'; platformAuthId: string }
  | { ownershipModel: 'institute'; instituteId: string; memberId: string };

function mapSenderDbError(error: { code?: string; message?: string }): AppError {
  const msg = error.message ?? '';
  if (error.code === '23505') return conflict('DUPLICATE_SENDER_IDENTITY', 'A sender identity with this value already exists for the provider');
  if (error.code === '42501') {
    if (msg.includes('ENTITLEMENT_LIMIT_EXCEEDED')) {
      return new AppError(403, 'ENTITLEMENT_LIMIT_EXCEEDED', 'Purchased communication sender limit reached for this institute');
    }
    if (msg.includes('ENTITLEMENT_DISABLED')) {
      return new AppError(403, 'ENTITLEMENT_DISABLED', 'Your active subscription does not include communication.senders.limit');
    }
    if (msg.includes('SUBSCRIPTION_REQUIRED')) {
      return new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active subscription is required to perform this business operation');
    }
    return new AppError(403, 'PERMISSION_DENIED', 'Sender identity or provider ownership access denied');
  }
  if (error.code === '23503') return new AppError(400, 'INVALID_REFERENCE', 'Referenced provider, institute, or sender does not exist');
  if (error.code === '23514') {
    const msg = error.message ?? '';
    if (msg.includes('CHANNEL_MISMATCH')) return new AppError(400, 'CHANNEL_MISMATCH', 'Sender channel does not match provider');
    if (msg.includes('PROVIDER_MISMATCH')) return new AppError(400, 'PROVIDER_MISMATCH', 'Sender does not match provider configuration');
    if (msg.includes('SENDER_NOT_ACTIVE')) return conflict('SENDER_NOT_ACTIVE', 'Only verified and active sender identities can be selected as default');
    if (msg.includes('SIMULATED_PROVIDER_MISMATCH')) return new AppError(400, 'SIMULATED_PROVIDER_MISMATCH', 'Simulated providers require simulated sender identities');
    return new AppError(400, 'INVALID_SENDER_CONFIGURATION', 'Sender identity configuration constraint violated');
  }
  return dbError();
}

async function loadAuthorizedProvider(actor: SenderActor, providerConfigId: string) {
  const { data, error } = await adminDb()
    .from('communication_provider_configs')
    .select('id,ownership_model,institute_id,channel,provider,is_simulated,status')
    .eq('id', providerConfigId)
    .maybeSingle();
  if (error) throw dbError();
  if (!data) throw new AppError(400, 'PROVIDER_NOT_FOUND', 'Provider configuration not found');
  if (actor.ownershipModel === 'managed' && data.ownership_model !== 'managed') {
    throw new AppError(403, 'PROVIDER_OWNERSHIP_FORBIDDEN', 'Managed senders must reference managed providers');
  }
  if (
    actor.ownershipModel === 'institute'
    && data.ownership_model === 'institute'
    && data.institute_id !== actor.instituteId
  ) {
    throw new AppError(404, 'PROVIDER_NOT_FOUND', 'Provider configuration not found');
  }
  return data;
}

export async function createSenderIdentity(
  actor: SenderActor,
  input: z.infer<typeof createSenderIdentitySchema>,
) {
  const provider = await loadAuthorizedProvider(actor, input.provider_config_id);
  const isSimulated = input.is_simulated || provider.is_simulated;
  if (isSimulated && !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_SENDERS_DISABLED', 'Simulated sender identities are disabled in this environment');
  }

  const normalized = normalizeAndValidateSenderValue({
    channel: provider.channel as ExternalChannel,
    provider: provider.provider as ProviderId,
    identityType: input.identity_type,
    senderValue: input.sender_value,
    replyToEmail: input.reply_to_email ?? null,
  });
  if (!normalized.ok) {
    throw new AppError(400, normalized.code, normalized.message);
  }

  const { data, error } = await adminDb()
    .from('communication_sender_identities')
    .insert({
      ownership_model: actor.ownershipModel,
      institute_id: actor.ownershipModel === 'institute' ? actor.instituteId : null,
      provider_config_id: provider.id,
      channel: provider.channel,
      provider: provider.provider,
      identity_type: input.identity_type,
      display_name: input.display_name,
      sender_value: normalized.senderValue,
      reply_to_email: normalized.replyToEmail,
      provider_identity_ref: input.provider_identity_ref ?? null,
      metadata: input.metadata as unknown as NonNullable<Json>,
      is_simulated: isSimulated,
      verification_status: 'unverified',
      activation_status: 'inactive',
      version: 1,
      created_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      created_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .select(SAFE_SENDER_COLUMNS)
    .single();
  if (error || !data) throw mapSenderDbError(error ?? {});

  logger.info({
    senderIdentityId: data.id,
    providerConfigId: data.provider_config_id,
    channel: data.channel,
    provider: data.provider,
    ownershipModel: data.ownership_model,
    instituteId: data.institute_id,
    verificationStatus: data.verification_status,
  }, 'Sender identity created');

  return data;
}

export async function listSenderIdentities(
  scope: { ownershipModel: 'managed' } | { ownershipModel: 'institute'; instituteId: string } | { ownershipModel: 'available_for_institute'; instituteId: string },
  filters: z.infer<typeof listSendersQuerySchema>,
) {
  const db = adminDb();
  let query = db.from('communication_sender_identities').select(SAFE_SENDER_COLUMNS, { count: 'exact' });

  if (scope.ownershipModel === 'managed') {
    query = query.eq('ownership_model', 'managed').is('institute_id', null);
  } else if (scope.ownershipModel === 'institute') {
    query = query.eq('ownership_model', 'institute').eq('institute_id', scope.instituteId);
  } else {
    const { data: assignments, error: assignErr } = await db
      .from('communication_sender_assignments')
      .select('sender_identity_id')
      .eq('institute_id', scope.instituteId);
    if (assignErr) throw dbError();
    const assignedIds = (assignments ?? []).map((row) => row.sender_identity_id);
    if (assignedIds.length > 0) {
      query = query.or(`and(ownership_model.eq.institute,institute_id.eq.${scope.instituteId}),and(ownership_model.eq.managed,id.in.(${assignedIds.join(',')}))`);
    } else {
      query = query.eq('ownership_model', 'institute').eq('institute_id', scope.instituteId);
    }
  }

  if (filters.channel) query = query.eq('channel', filters.channel);
  if (filters.provider_config_id) query = query.eq('provider_config_id', filters.provider_config_id);
  if (filters.verification_status) query = query.eq('verification_status', filters.verification_status);
  if (filters.activation_status) query = query.eq('activation_status', filters.activation_status);

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(filters.offset, filters.offset + filters.limit - 1);
  if (error) throw dbError();
  return {
    sender_identities: data ?? [],
    pagination: {
      limit: filters.limit,
      offset: filters.offset,
      total: count ?? 0,
      has_more: filters.offset + (data?.length ?? 0) < (count ?? 0),
    },
  };
}

async function fetchOwnedSender(actor: SenderActor, senderId: string) {
  let query = adminDb()
    .from('communication_sender_identities')
    .select(SAFE_SENDER_COLUMNS)
    .eq('id', senderId)
    .eq('ownership_model', actor.ownershipModel);
  query = actor.ownershipModel === 'managed'
    ? query.is('institute_id', null)
    : query.eq('institute_id', actor.instituteId);
  const { data, error } = await query.maybeSingle();
  if (error) throw dbError();
  return data;
}

export async function getSenderIdentity(actor: SenderActor, senderId: string) {
  const own = await fetchOwnedSender(actor, senderId);
  if (own) return own;
  if (actor.ownershipModel === 'institute') {
    const { data: assigned, error: assignErr } = await adminDb()
      .from('communication_sender_assignments')
      .select('sender_identity_id')
      .eq('institute_id', actor.instituteId)
      .eq('sender_identity_id', senderId)
      .maybeSingle();
    if (assignErr) throw dbError();
    if (assigned) {
      const { data, error } = await adminDb()
        .from('communication_sender_identities')
        .select(SAFE_SENDER_COLUMNS)
        .eq('id', senderId)
        .eq('ownership_model', 'managed')
        .maybeSingle();
      if (error) throw dbError();
      if (data) return data;
    }
  }
  throw notFound();
}

export async function updateSenderIdentity(
  actor: SenderActor,
  senderId: string,
  input: z.infer<typeof updateSenderIdentitySchema>,
) {
  const current = await fetchOwnedSender(actor, senderId);
  if (!current) throw notFound();
  if (current.version !== input.expected_version) throw conflict();

  const nextProviderId = input.provider_config_id ?? current.provider_config_id;
  const provider = nextProviderId !== current.provider_config_id
    ? await loadAuthorizedProvider(actor, nextProviderId)
    : { id: current.provider_config_id, channel: current.channel, provider: current.provider, is_simulated: current.is_simulated };

  const normalized = normalizeAndValidateSenderValue({
    channel: provider.channel as ExternalChannel,
    provider: provider.provider as ProviderId,
    identityType: current.identity_type as 'email_address' | 'email_domain' | 'sms_sender_id' | 'whatsapp_phone',
    senderValue: input.sender_value ?? current.sender_value,
    replyToEmail: input.reply_to_email !== undefined ? input.reply_to_email : current.reply_to_email,
  });
  if (!normalized.ok) {
    throw new AppError(400, normalized.code, normalized.message);
  }

  const patch: {
    version: number;
    updated_by_platform_auth_id: string | null;
    updated_by_member_id: string | null;
    display_name?: string;
    sender_value?: string;
    provider_config_id?: string;
    channel?: string;
    provider?: string;
    reply_to_email?: string | null;
    provider_identity_ref?: string | null;
    metadata?: NonNullable<Json>;
  } = {
    version: current.version + 1,
    updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
    updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
  };
  if (input.display_name !== undefined) patch.display_name = input.display_name;
  if (input.sender_value !== undefined) patch.sender_value = normalized.senderValue;
  if (input.provider_config_id !== undefined) {
    patch.provider_config_id = provider.id;
    patch.channel = provider.channel;
    patch.provider = provider.provider;
  }
  if (input.reply_to_email !== undefined) patch.reply_to_email = normalized.replyToEmail;
  if (input.provider_identity_ref !== undefined) patch.provider_identity_ref = input.provider_identity_ref;
  if (input.metadata !== undefined) patch.metadata = input.metadata as unknown as NonNullable<Json>;

  const { data, error } = await adminDb()
    .from('communication_sender_identities')
    .update(patch)
    .eq('id', senderId)
    .eq('version', input.expected_version)
    .select(SAFE_SENDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapSenderDbError(error);
  if (!data) throw conflict();

  logger.info({
    senderIdentityId: data.id,
    channel: data.channel,
    verificationStatus: data.verification_status,
    activationStatus: data.activation_status,
    ownershipModel: data.ownership_model,
    instituteId: data.institute_id,
  }, 'Sender identity updated');

  return data;
}

export async function assignManagedSenderToInstitute(
  platformAuthId: string,
  senderId: string,
  instituteId: string,
) {
  const { error } = await adminDb()
    .from('communication_sender_assignments')
    .upsert({
      institute_id: instituteId,
      sender_identity_id: senderId,
      assigned_by_platform_auth_id: platformAuthId,
    }, { onConflict: 'institute_id,sender_identity_id', ignoreDuplicates: true });
  if (error) throw mapSenderDbError(error);
  return { sender_identity_id: senderId, institute_id: instituteId, assigned: true };
}

export async function unassignManagedSenderFromInstitute(senderId: string, instituteId: string) {
  const { error } = await adminDb()
    .from('communication_sender_assignments')
    .delete()
    .eq('sender_identity_id', senderId)
    .eq('institute_id', instituteId);
  if (error) throw dbError();
  return { sender_identity_id: senderId, institute_id: instituteId, assigned: false };
}

/**
 * Internal verification boundary — allows simulated outcomes ONLY for is_simulated senders
 * outside production. Real remote verification belongs to COM-BE-12..14.
 */
export async function applySenderVerificationOutcome(
  actor: SenderActor,
  senderId: string,
  input: z.infer<typeof simulatedVerificationSchema>,
  mode: 'simulated' | 'remote' = 'simulated',
) {
  const current = await fetchOwnedSender(actor, senderId);
  if (!current) throw notFound();
  if (current.version !== input.expected_version) throw conflict();
  if (mode === 'simulated' && (!current.is_simulated || !isSimulatedProvidersAllowed())) {
    throw new AppError(403, 'REMOTE_VERIFICATION_REQUIRED', 'Real sender identities cannot use simulated verification');
  }

  const { data: applied, error } = await adminDb().rpc('service_apply_sender_verification', {
    p_sender_id: senderId,
    p_expected_version: input.expected_version,
    p_verification_status: input.outcome,
    p_verification_mode: input.outcome === 'verified' ? mode : undefined,
    p_failure_reason: input.failure_reason,
  });
  if (error) throw mapSenderDbError(error);
  if (!applied) throw conflict();

  logger.info({
    senderIdentityId: senderId,
    outcome: input.outcome,
    verificationMode: input.outcome === 'verified' ? mode : null,
    ownershipModel: current.ownership_model,
    instituteId: current.institute_id,
  }, 'Sender verification status updated');

  return fetchOwnedSender(actor, senderId);
}

export async function activateSenderIdentity(
  actor: SenderActor,
  senderId: string,
  expectedVersion?: number,
) {
  const current = await fetchOwnedSender(actor, senderId);
  if (!current) throw notFound();
  if (expectedVersion !== undefined && current.version !== expectedVersion) throw conflict();
  if (current.verification_status !== 'verified') {
    throw conflict('SENDER_NOT_VERIFIED', 'Sender identity must be verified before activation');
  }
  if (current.is_simulated && !isSimulatedProvidersAllowed()) {
    throw new AppError(403, 'SIMULATED_SENDERS_DISABLED', 'Simulated senders cannot be activated in this environment');
  }
  if (!current.is_simulated && current.verification_mode !== 'remote') {
    throw conflict('SENDER_NOT_VERIFIED', 'Real sender identity must be remotely verified before activation');
  }

  const provider = await loadAuthorizedProvider(actor, current.provider_config_id);
  if (provider.status === 'disabled' || provider.status === 'invalid') {
    throw conflict('PROVIDER_UNAVAILABLE', 'Provider configuration is disabled or invalid');
  }
  if (current.activation_status === 'active') return current;

  const { data, error } = await adminDb()
    .from('communication_sender_identities')
    .update({
      activation_status: 'active',
      version: current.version + 1,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .eq('id', senderId)
    .eq('version', current.version)
    .select(SAFE_SENDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapSenderDbError(error);
  if (!data) throw conflict();
  return data;
}

export async function disableSenderIdentity(
  actor: SenderActor,
  senderId: string,
  expectedVersion?: number,
) {
  const current = await fetchOwnedSender(actor, senderId);
  if (!current) throw notFound();
  if (expectedVersion !== undefined && current.version !== expectedVersion) throw conflict();
  if (current.activation_status === 'disabled') return current;

  const { data, error } = await adminDb()
    .from('communication_sender_identities')
    .update({
      activation_status: 'disabled',
      version: current.version + 1,
      updated_by_platform_auth_id: actor.ownershipModel === 'managed' ? actor.platformAuthId : null,
      updated_by_member_id: actor.ownershipModel === 'institute' ? actor.memberId : null,
    })
    .eq('id', senderId)
    .eq('version', current.version)
    .select(SAFE_SENDER_COLUMNS)
    .maybeSingle();
  if (error) throw mapSenderDbError(error);
  if (!data) throw conflict();
  return data;
}

export async function setDefaultSenderIdentity(
  instituteId: string,
  memberId: string,
  input: z.infer<typeof selectDefaultSenderSchema>,
) {
  const { data, error } = await adminDb()
    .from('communication_sender_defaults')
    .upsert({
      institute_id: instituteId,
      channel: input.channel,
      provider_config_id: input.provider_config_id,
      sender_identity_id: input.sender_identity_id,
      updated_by_member_id: memberId,
    }, { onConflict: 'institute_id,channel,provider_config_id' })
    .select('institute_id,channel,provider_config_id,sender_identity_id,updated_at')
    .single();
  if (error || !data) throw mapSenderDbError(error ?? {});

  logger.info({
    instituteId,
    channel: input.channel,
    providerConfigId: input.provider_config_id,
    senderIdentityId: input.sender_identity_id,
  }, 'Default sender identity updated');

  return data;
}

export async function listDefaultSenderIdentities(instituteId: string) {
  const { data, error } = await adminDb()
    .from('communication_sender_defaults')
    .select('institute_id,channel,provider_config_id,sender_identity_id,updated_at')
    .eq('institute_id', instituteId)
    .order('channel', { ascending: true });
  if (error) throw dbError();
  return data ?? [];
}
