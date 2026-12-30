import { isSimulatedProvidersAllowed, type ExternalChannel, type OwnershipModel, type ProviderId } from '../providers/registry.js';

export type ProviderAttachment = { filename: string; content: string; content_type: string };

export interface ProviderCapabilities {
  supportsIdempotencyKey: boolean;
  supportsDeliveryReceipts: boolean;
  supportsStatusLookup: boolean;
  supportsTemplates: boolean;
  supportsRetryAfter: boolean;
}

export interface ProviderSendRequest {
  deliveryId: string;
  instituteId: string;
  channel: ExternalChannel;
  provider: ProviderId;
  providerConfigId: string;
  ownershipModel: OwnershipModel;
  isSimulated: boolean;
  destination: string;
  subject: string | null;
  content: Record<string, unknown>;
  attachments?: ProviderAttachment[];
  senderIdentityId: string | null;
  templateId: string | null;
  templateApprovalId: string | null;
  correlationId: string;
  idempotencyKey: string;
  timeoutMs: number;
  // Optional credentials decrypted ONLY for authorized real adapters in COM-BE-12..14.
  credentials?: Record<string, unknown>;
}

export type ProviderSendOutcome =
  | {
      kind: 'accepted';
      providerMessageId: string;
      safeMeta: Record<string, unknown>;
    }
  | {
      kind: 'delivered';
      providerMessageId: string;
      safeMeta: Record<string, unknown>;
    }
  | {
      kind: 'retryable_failed';
      errorCode: string;
      errorMessage: string;
      retryAfterSeconds?: number;
      safeMeta?: Record<string, unknown>;
    }
  | {
      kind: 'rate_limited';
      errorCode: string;
      errorMessage: string;
      retryAfterSeconds?: number;
      safeMeta?: Record<string, unknown>;
    }
  | {
      kind: 'permanent_failed';
      errorCode: string;
      errorMessage: string;
      safeMeta?: Record<string, unknown>;
    }
  | {
      kind: 'config_failed';
      errorCode: string;
      errorMessage: string;
      safeMeta?: Record<string, unknown>;
    }
  | {
      kind: 'uncertain';
      errorCode: string;
      errorMessage: string;
      providerMessageId?: string;
      safeMeta?: Record<string, unknown>;
    };

export interface ProviderDeliveryAdapter {
  readonly adapterId: string;
  readonly supportedChannels: readonly ExternalChannel[];
  readonly isSimulated: boolean;
  readonly capabilities: ProviderCapabilities;
  send(request: ProviderSendRequest): Promise<ProviderSendOutcome>;
}

export type BillingGuardResult =
  | { allowed: true; mode: 'simulated' | 'managed_resend' }
  | { allowed: false; code: 'SIMULATED_DISABLED' | 'REAL_DELIVERY_DISABLED' | 'BILLING_ENFORCEMENT_NOT_READY' };

export type DeliveryAdapterSelection =
  | { allowed: true; adapter: 'simulated' | 'managed_resend' }
  | { allowed: false; code: 'SIMULATION_SCOPE_MISMATCH' | 'PROVIDER_OWNERSHIP_MISMATCH' | 'UNSUPPORTED_DELIVERY_PROVIDER' };

/** Select only an adapter whose provider and simulation scope match the durable delivery. */
export function selectDeliveryAdapter(input: {
  channel: string;
  provider: string;
  ownershipModel: string;
  isSimulated: boolean;
  providerIsSimulated?: boolean;
}): DeliveryAdapterSelection {
  if (input.providerIsSimulated !== undefined && input.providerIsSimulated !== input.isSimulated) {
    return { allowed: false, code: 'SIMULATION_SCOPE_MISMATCH' };
  }
  if (input.isSimulated) {
    return input.ownershipModel === 'managed' || input.ownershipModel === 'institute'
      ? { allowed: true, adapter: 'simulated' }
      : { allowed: false, code: 'PROVIDER_OWNERSHIP_MISMATCH' };
  }
  if (input.channel === 'email' && input.provider === 'resend' && input.ownershipModel === 'managed') {
    return { allowed: true, adapter: 'managed_resend' };
  }
  if (input.provider === 'resend' && input.ownershipModel !== 'managed') {
    return { allowed: false, code: 'PROVIDER_OWNERSHIP_MISMATCH' };
  }
  return { allowed: false, code: 'UNSUPPORTED_DELIVERY_PROVIDER' };
}

/** A managed Resend row can pass only with the explicit runtime gate and a verified reservation. */
export function evaluateExecutionBillingGuard(input: {
  isSimulated: boolean;
  ownershipModel: OwnershipModel;
  usageReservationId?: string | null;
  realDispatchEnabled?: boolean;
  channel?: string;
  provider?: string;
  reservationValid?: boolean;
}): BillingGuardResult {
  if (input.isSimulated) {
    if (!isSimulatedProvidersAllowed()) return { allowed: false, code: 'SIMULATED_DISABLED' };
    return { allowed: true, mode: 'simulated' };
  }
  if (input.ownershipModel === 'managed' && (!input.usageReservationId || input.reservationValid !== true)) {
    return { allowed: false, code: 'BILLING_ENFORCEMENT_NOT_READY' };
  }
  if (!input.realDispatchEnabled || input.channel !== 'email' || input.provider !== 'resend'
    || input.ownershipModel !== 'managed') return { allowed: false, code: 'REAL_DELIVERY_DISABLED' };
  return { allowed: true, mode: 'managed_resend' };
}
