import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { isSimulatedProvidersAllowed, type ExternalChannel } from '../providers/registry.js';
import { resolveInstituteChannelProvider } from '../providers/resolver.service.js';

export type SenderResolutionReason =
  | 'SENDER_NOT_SELECTED'
  | 'SENDER_NOT_FOUND'
  | 'SENDER_NOT_AUTHORIZED'
  | 'SENDER_DISABLED'
  | 'SENDER_NOT_VERIFIED'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_MISMATCH'
  | 'CHANNEL_MISMATCH'
  | 'SIMULATED_ONLY'
  | 'INTEGRATION_UNAVAILABLE';

export type ResolvedSenderIdentityResult = {
  available: false;
  /** Sender is valid for durable email preparation only; it is not dispatch-ready. */
  preparation_available?: boolean;
  simulated_available: boolean;
  reason: SenderResolutionReason;
  channel: ExternalChannel;
  provider_config_id?: string;
  sender_identity_id?: string;
  display_name?: string;
  sender_value?: string;
  reply_to_email?: string | null;
  provider_identity_ref?: string | null;
  verification_status?: string;
  verification_mode?: string | null;
  activation_status?: string;
  is_simulated?: boolean;
};

export function canPrepareManagedResendEmailSender(input: {
  providerPreparationAvailable: boolean;
  channel: ExternalChannel;
  ownershipModel: string;
  isSimulated: boolean;
  verificationMode: string | null;
  verificationStatus: string;
  activationStatus: string;
}): boolean {
  return input.providerPreparationAvailable && input.channel === 'email' && input.ownershipModel === 'managed'
    && !input.isSimulated && input.verificationMode === 'remote'
    && input.verificationStatus === 'verified' && input.activationStatus === 'active';
}

/**
 * Reusable internal sender identity resolver.
 * Never exposes provider credentials, never sends messages, never falls back silently
 * to another sender, and never resolves message templates (COM-BE-08).
 */
export async function resolveSenderIdentity(input: {
  instituteId: string;
  channel: ExternalChannel;
  providerConfigId?: string;
  senderIdentityId?: string;
}): Promise<ResolvedSenderIdentityResult> {
  const db = adminDb();
  let providerConfigId = input.providerConfigId;
  let providerSimulated = false;
  let managedResendProvider = false;

  if (!providerConfigId) {
    const provider = await resolveInstituteChannelProvider(input.instituteId, input.channel);
    if (!provider.provider_config_id || provider.reason === 'CHANNEL_DISABLED' || provider.reason === 'PROVIDER_NOT_SELECTED' || provider.reason === 'PROVIDER_UNAVAILABLE' || provider.reason === 'PROVIDER_INVALID' || provider.reason === 'PROVIDER_NOT_VERIFIED') {
      return {
        available: false,
        simulated_available: false,
        reason: 'PROVIDER_UNAVAILABLE',
        channel: input.channel,
        provider_config_id: provider.provider_config_id,
      };
    }
    providerConfigId = provider.provider_config_id;
    providerSimulated = Boolean(provider.is_simulated);
    managedResendProvider = provider.preparation_available === true;
  } else {
    const { data: cfg, error: cfgErr } = await db
      .from('communication_provider_configs')
      .select('id,ownership_model,institute_id,channel,provider,status,is_simulated,verification_mode')
      .eq('id', providerConfigId)
      .maybeSingle();
    if (cfgErr) throw new AppError(500, 'SENDER_DATABASE_ERROR', 'Unable to validate provider configuration');
    if (
      !cfg
      || cfg.status === 'disabled'
      || cfg.status === 'invalid'
      || (cfg.ownership_model === 'institute' && cfg.institute_id !== input.instituteId)
      || (cfg.ownership_model === 'managed' && cfg.institute_id !== null)
    ) {
      return { available: false, simulated_available: false, reason: 'PROVIDER_UNAVAILABLE', channel: input.channel, provider_config_id: providerConfigId };
    }
    if (cfg.channel !== input.channel) {
      return { available: false, simulated_available: false, reason: 'CHANNEL_MISMATCH', channel: input.channel, provider_config_id: providerConfigId };
    }
    providerSimulated = cfg.is_simulated;
    managedResendProvider = input.channel === 'email' && cfg.provider === 'resend'
      && cfg.ownership_model === 'managed' && !cfg.is_simulated
      && cfg.verification_mode === 'remote' && cfg.status === 'active';
  }

  let senderId = input.senderIdentityId;
  if (!senderId) {
    const { data: def, error: defErr } = await db
      .from('communication_sender_defaults')
      .select('sender_identity_id')
      .eq('institute_id', input.instituteId)
      .eq('channel', input.channel)
      .eq('provider_config_id', providerConfigId)
      .maybeSingle();
    if (defErr) throw new AppError(500, 'SENDER_DATABASE_ERROR', 'Unable to resolve default sender');
    senderId = def?.sender_identity_id;
  }
  if (!senderId) {
    return { available: false, simulated_available: false, reason: 'SENDER_NOT_SELECTED', channel: input.channel, provider_config_id: providerConfigId };
  }

  const { data: sender, error: senderErr } = await db
    .from('communication_sender_identities')
    .select('id,ownership_model,institute_id,provider_config_id,channel,display_name,sender_value,reply_to_email,provider_identity_ref,is_simulated,verification_status,verification_mode,activation_status')
    .eq('id', senderId)
    .maybeSingle();
  if (senderErr) throw new AppError(500, 'SENDER_DATABASE_ERROR', 'Unable to load sender identity');
  if (!sender) {
    return { available: false, simulated_available: false, reason: 'SENDER_NOT_FOUND', channel: input.channel, provider_config_id: providerConfigId };
  }
  if (sender.ownership_model === 'institute' && sender.institute_id !== input.instituteId) {
    return { available: false, simulated_available: false, reason: 'SENDER_NOT_AUTHORIZED', channel: input.channel, provider_config_id: providerConfigId };
  }
  if (sender.ownership_model === 'managed') {
    const { data: assigned, error: assignErr } = await db
      .from('communication_sender_assignments')
      .select('sender_identity_id')
      .eq('institute_id', input.instituteId)
      .eq('sender_identity_id', sender.id)
      .maybeSingle();
    if (assignErr) throw new AppError(500, 'SENDER_DATABASE_ERROR', 'Unable to verify sender assignment');
    if (!assigned) {
      return { available: false, simulated_available: false, reason: 'SENDER_NOT_AUTHORIZED', channel: input.channel, provider_config_id: providerConfigId };
    }
  }
  if (sender.channel !== input.channel) {
    return { available: false, simulated_available: false, reason: 'CHANNEL_MISMATCH', channel: input.channel, provider_config_id: providerConfigId, sender_identity_id: sender.id };
  }
  if (sender.provider_config_id !== providerConfigId) {
    return { available: false, simulated_available: false, reason: 'PROVIDER_MISMATCH', channel: input.channel, provider_config_id: providerConfigId, sender_identity_id: sender.id };
  }

  const base = {
    channel: input.channel,
    provider_config_id: providerConfigId,
    sender_identity_id: sender.id,
    display_name: sender.display_name,
    sender_value: sender.sender_value,
    reply_to_email: sender.reply_to_email,
    provider_identity_ref: sender.provider_identity_ref,
    verification_status: sender.verification_status,
    verification_mode: sender.verification_mode,
    activation_status: sender.activation_status,
    is_simulated: sender.is_simulated,
  };

  if (sender.activation_status === 'disabled') {
    return { ...base, available: false, simulated_available: false, reason: 'SENDER_DISABLED' };
  }
  if (sender.verification_status !== 'verified' || sender.activation_status !== 'active') {
    return { ...base, available: false, simulated_available: false, reason: 'SENDER_NOT_VERIFIED' };
  }
  if (sender.is_simulated || providerSimulated) {
    const allowed = isSimulatedProvidersAllowed() && sender.verification_mode === 'simulated';
    return {
      ...base,
      available: false,
      simulated_available: allowed,
      reason: allowed ? 'SIMULATED_ONLY' : 'SENDER_NOT_VERIFIED',
    };
  }
  if (sender.verification_mode !== 'remote') {
    return { ...base, available: false, simulated_available: false, reason: 'SENDER_NOT_VERIFIED' };
  }
  const preparationAvailable = canPrepareManagedResendEmailSender({
    providerPreparationAvailable: managedResendProvider,
    channel: input.channel,
    ownershipModel: sender.ownership_model,
    isSimulated: sender.is_simulated,
    verificationMode: sender.verification_mode,
    verificationStatus: sender.verification_status,
    activationStatus: sender.activation_status,
  });
  return { ...base, available: false, simulated_available: false, preparation_available: preparationAvailable, reason: 'INTEGRATION_UNAVAILABLE' };
}
