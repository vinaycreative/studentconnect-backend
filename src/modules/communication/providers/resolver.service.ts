import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { loadSettings } from '../settings/settings.service.js';
import {
  isSimulatedProvidersAllowed,
  lookupProvider,
  type ExternalChannel,
  type OwnershipModel,
  type ProviderId,
} from './registry.js';

export type ProviderResolutionReason =
  | 'CHANNEL_DISABLED'
  | 'PROVIDER_NOT_SELECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_INVALID'
  | 'PROVIDER_NOT_VERIFIED'
  | 'SIMULATED_ONLY'
  | 'INTEGRATION_NOT_IMPLEMENTED';

export type ResolvedProviderResult = {
  available: false;
  /** Provider is valid for durable email preparation only; it is not dispatch-ready. */
  preparation_available?: boolean;
  simulated_available: boolean;
  reason: ProviderResolutionReason;
  channel: ExternalChannel;
  provider_config_id?: string;
  provider?: ProviderId;
  ownership_model?: OwnershipModel;
  status?: string;
  verification_mode?: string | null;
  is_simulated?: boolean;
  supports_callbacks?: boolean;
  supports_templates?: boolean;
  config?: Record<string, unknown>;
};

export function canPrepareManagedResendEmailProvider(input: {
  channel: ExternalChannel;
  provider: ProviderId;
  ownershipModel: OwnershipModel;
  isSimulated: boolean;
  verificationMode: string | null;
  status: string;
  credentialsConfigured: boolean;
}): boolean {
  return input.channel === 'email' && input.provider === 'resend' && input.ownershipModel === 'managed'
    && !input.isSimulated && input.verificationMode === 'remote' && input.status === 'active'
    && input.credentialsConfigured;
}

/**
 * Reusable internal provider configuration resolver.
 * Never returns credentials, never sends messages, never reserves credits,
 * and never resolves sender identities (COM-BE-07).
 */
export async function resolveInstituteChannelProvider(
  instituteId: string,
  channel: ExternalChannel,
): Promise<ResolvedProviderResult> {
  const settings = await loadSettings(instituteId);
  if (!settings || settings.status !== 'active') {
    return { available: false, simulated_available: false, reason: 'PROVIDER_UNAVAILABLE', channel };
  }
  if (!settings.policy.channels[channel]) {
    return { available: false, simulated_available: false, reason: 'CHANNEL_DISABLED', channel };
  }

  const column = channel === 'email' ? 'email_provider_config_id'
    : channel === 'sms' ? 'sms_provider_config_id'
      : 'whatsapp_provider_config_id';
  const db = adminDb();
  const { data: selection, error: selErr } = await db
    .from('communication_settings')
    .select(column)
    .eq('institute_id', instituteId)
    .maybeSingle();
  if (selErr) throw new AppError(500, 'PROVIDER_DATABASE_ERROR', 'Unable to resolve provider selection');

  const configId = selection?.[column as keyof typeof selection] as string | null | undefined;
  if (!configId) {
    return { available: false, simulated_available: false, reason: 'PROVIDER_NOT_SELECTED', channel };
  }

  const { data: cfg, error: cfgErr } = await db
    .from('communication_provider_configs')
    .select('id,ownership_model,institute_id,channel,provider,is_simulated,status,config,credentials_configured,verification_mode')
    .eq('id', configId)
    .maybeSingle();
  if (cfgErr) throw new AppError(500, 'PROVIDER_DATABASE_ERROR', 'Unable to load provider configuration');
  if (
    !cfg
    || cfg.channel !== channel
    || (cfg.ownership_model === 'institute' && cfg.institute_id !== instituteId)
    || (cfg.ownership_model === 'managed' && cfg.institute_id !== null)
    || cfg.status === 'disabled'
  ) {
    return {
      available: false,
      simulated_available: false,
      reason: 'PROVIDER_UNAVAILABLE',
      channel,
      provider_config_id: cfg?.id,
      status: cfg?.status,
    };
  }

  const entry = lookupProvider(channel, cfg.provider as ProviderId);
  const base = {
    channel,
    provider_config_id: cfg.id,
    provider: cfg.provider as ProviderId,
    ownership_model: cfg.ownership_model as OwnershipModel,
    status: cfg.status,
    verification_mode: cfg.verification_mode,
    is_simulated: cfg.is_simulated,
    supports_callbacks: entry?.supportsCallbacks ?? false,
    supports_templates: entry?.supportsTemplates ?? false,
    config: (cfg.config && typeof cfg.config === 'object' ? cfg.config : {}) as Record<string, unknown>,
    preparation_available: canPrepareManagedResendEmailProvider({
      channel,
      provider: cfg.provider as ProviderId,
      ownershipModel: cfg.ownership_model as OwnershipModel,
      isSimulated: cfg.is_simulated,
      verificationMode: cfg.verification_mode,
      status: cfg.status,
      credentialsConfigured: cfg.credentials_configured,
    }),
  };

  if (cfg.status === 'invalid' || !cfg.credentials_configured || !entry) {
    return { ...base, available: false, simulated_available: false, reason: 'PROVIDER_INVALID' };
  }
  if (cfg.is_simulated) {
    const allowed = isSimulatedProvidersAllowed() && ['verified', 'active'].includes(cfg.status);
    return {
      ...base,
      available: false,
      simulated_available: allowed,
      reason: allowed ? 'SIMULATED_ONLY' : 'PROVIDER_NOT_VERIFIED',
    };
  }
  if (cfg.verification_mode !== 'remote' || !['verified', 'active'].includes(cfg.status)) {
    return { ...base, available: false, simulated_available: false, reason: 'PROVIDER_NOT_VERIFIED' };
  }
  // Delivery adapters belong to COM-BE-12..14.
  return { ...base, available: false, simulated_available: false, reason: 'INTEGRATION_NOT_IMPLEMENTED' };
}
