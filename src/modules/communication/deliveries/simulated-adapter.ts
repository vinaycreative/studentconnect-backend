import { randomUUID } from 'node:crypto';
import type { ProviderDeliveryAdapter, ProviderSendOutcome, ProviderSendRequest } from './adapter.js';

export type SimulationScenario =
  | 'accept'
  | 'deliver'
  | 'temporary_failure'
  | 'permanent_failure'
  | 'invalid_destination'
  | 'invalid_auth'
  | 'invalid_sender'
  | 'missing_dlt_approval'
  | 'invalid_template_variables'
  | 'balance_exhausted'
  | 'config_failure'
  | 'rate_limited'
  | 'timeout_uncertain'
  | 'uncertain';

/**
 * Deterministic in-process simulated provider adapter.
 * Performs ZERO network calls, sends NO real messages, and creates NO financial side effects.
 */
export class SimulatedProviderAdapter implements ProviderDeliveryAdapter {
  readonly adapterId = 'simulated-provider-v1';
  readonly supportedChannels = ['email', 'sms', 'whatsapp'] as const;
  readonly isSimulated = true;
  readonly capabilities = {
    supportsIdempotencyKey: true,
    supportsDeliveryReceipts: true,
    supportsStatusLookup: true,
    supportsTemplates: true,
    supportsRetryAfter: true,
  };

  private readonly scenarioOverrides = new Map<string, SimulationScenario[]>();

  /** Queue deterministic outcome(s) for a specific delivery ID (useful in tests). */
  setScenarios(deliveryId: string, scenarios: SimulationScenario[]): void {
    this.scenarioOverrides.set(deliveryId, [...scenarios]);
  }

  private nextScenario(req: ProviderSendRequest): SimulationScenario {
    const queued = this.scenarioOverrides.get(req.deliveryId);
    if (queued && queued.length > 0) {
      const next = queued.shift()!;
      if (queued.length === 0) this.scenarioOverrides.delete(req.deliveryId);
      return next;
    }
    const configured = req.content.simulation_scenario;
    if (typeof configured === 'string') return configured as SimulationScenario;
    return 'accept';
  }

  async send(request: ProviderSendRequest): Promise<ProviderSendOutcome> {
    if (!request.isSimulated) {
      return {
        kind: 'config_failed',
        errorCode: 'SIMULATED_ADAPTER_ONLY',
        errorMessage: 'Simulated adapter cannot process real deliveries',
      };
    }

    const scenario = this.nextScenario(request);
    const msgId = `sim_msg_${request.channel}_${randomUUID().slice(0, 12)}`;
    const meta = { simulated: true, scenario, correlation_id: request.correlationId };

    switch (scenario) {
      case 'deliver':
        return { kind: 'delivered', providerMessageId: msgId, safeMeta: meta };
      case 'temporary_failure':
        return { kind: 'retryable_failed', errorCode: 'PROVIDER_TEMP_UNAVAILABLE', errorMessage: 'Simulated temporary failure', safeMeta: meta };
      case 'rate_limited':
        return { kind: 'rate_limited', errorCode: 'PROVIDER_RATE_LIMITED', errorMessage: 'Simulated rate limit', retryAfterSeconds: 2, safeMeta: meta };
      case 'invalid_destination':
        return { kind: 'permanent_failed', errorCode: 'INVALID_DESTINATION', errorMessage: 'Simulated invalid destination', safeMeta: meta };
      case 'invalid_auth':
        return { kind: 'config_failed', errorCode: 'PROVIDER_AUTH_FAILED', errorMessage: 'Simulated invalid provider authentication', safeMeta: meta };
      case 'invalid_sender':
        return { kind: 'config_failed', errorCode: 'SENDER_INVALID', errorMessage: 'Simulated unauthorized or invalid sender identity', safeMeta: meta };
      case 'missing_dlt_approval':
        return { kind: 'config_failed', errorCode: 'DLT_APPROVAL_MISSING', errorMessage: 'Simulated missing DLT template approval', safeMeta: meta };
      case 'invalid_template_variables':
        return { kind: 'permanent_failed', errorCode: 'TEMPLATE_VARIABLE_INVALID', errorMessage: 'Simulated invalid template variables', safeMeta: meta };
      case 'balance_exhausted':
        return { kind: 'config_failed', errorCode: 'PROVIDER_BALANCE_EXHAUSTED', errorMessage: 'Simulated provider balance exhaustion', safeMeta: meta };
      case 'permanent_failure':
        return { kind: 'permanent_failed', errorCode: 'PROVIDER_REJECTED', errorMessage: 'Simulated permanent rejection', safeMeta: meta };
      case 'config_failure':
        return { kind: 'config_failed', errorCode: 'PROVIDER_CONFIG_INVALID', errorMessage: 'Simulated invalid configuration', safeMeta: meta };
      case 'timeout_uncertain':
        return { kind: 'uncertain', errorCode: 'PROVIDER_TIMEOUT_UNKNOWN', errorMessage: 'Simulated timeout with unknown acceptance', safeMeta: meta };
      case 'uncertain':
        return { kind: 'uncertain', errorCode: 'UNKNOWN_PROVIDER_OUTCOME', errorMessage: 'Simulated uncertain provider acceptance', providerMessageId: msgId, safeMeta: meta };
      case 'accept':
      default:
        return { kind: 'accepted', providerMessageId: msgId, safeMeta: meta };
    }
  }
}
