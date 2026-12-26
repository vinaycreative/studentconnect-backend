import type { ProviderSendOutcome } from './adapter.js';

export type ClassifiedDeliveryOutcome = {
  attemptStatus: 'accepted' | 'delivered' | 'retryable_failed' | 'permanent_failed' | 'rate_limited' | 'config_failed' | 'uncertain';
  deliveryStatus: 'provider_accepted' | 'delivered' | 'retry_scheduled' | 'failed' | 'uncertain';
  retryable: boolean;
  uncertain: boolean;
  nextRetryAt: Date | null;
  errorCode: string | null;
  errorMessage: string | null;
  providerMessageId: string | null;
  safeMeta: Record<string, unknown>;
};

export function computeRetryDelayMs(input: {
  attemptNumber: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryAfterSeconds?: number;
  random?: () => number;
}): number {
  if (input.retryAfterSeconds !== undefined && input.retryAfterSeconds > 0) {
    return Math.min(input.maxDelayMs, Math.round(input.retryAfterSeconds * 1000));
  }
  const rand = input.random ?? Math.random;
  const exp = Math.min(Math.max(input.attemptNumber - 1, 0), 20);
  const raw = Math.min(input.maxDelayMs, input.baseDelayMs * (2 ** exp));
  const jittered = Math.round(raw * (0.8 + rand() * 0.4));
  return Math.max(0, Math.min(input.maxDelayMs, jittered));
}

/**
 * Centralized retry classification turning normalized provider outcomes into
 * durable attempt & logical delivery state transitions. Unknown outcomes fail
 * closed into 'uncertain' (never blindly retried!).
 */
export function classifyDeliveryOutcome(input: {
  outcome: ProviderSendOutcome;
  attemptNumber: number;
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  now?: Date;
  random?: () => number;
}): ClassifiedDeliveryOutcome {
  const now = input.now ?? new Date();
  const o = input.outcome;

  if (o.kind === 'accepted') {
    return {
      attemptStatus: 'accepted', deliveryStatus: 'provider_accepted',
      retryable: false, uncertain: false, nextRetryAt: null,
      errorCode: null, errorMessage: null, providerMessageId: o.providerMessageId,
      safeMeta: o.safeMeta,
    };
  }
  if (o.kind === 'delivered') {
    return {
      attemptStatus: 'delivered', deliveryStatus: 'delivered',
      retryable: false, uncertain: false, nextRetryAt: null,
      errorCode: null, errorMessage: null, providerMessageId: o.providerMessageId,
      safeMeta: o.safeMeta,
    };
  }
  if (o.kind === 'uncertain') {
    return {
      attemptStatus: 'uncertain', deliveryStatus: 'uncertain',
      retryable: false, uncertain: true, nextRetryAt: null,
      errorCode: o.errorCode, errorMessage: o.errorMessage.slice(0, 500),
      providerMessageId: o.providerMessageId ?? null,
      safeMeta: o.safeMeta ?? {},
    };
  }
  if (o.kind === 'permanent_failed' || o.kind === 'config_failed') {
    return {
      attemptStatus: o.kind, deliveryStatus: 'failed',
      retryable: false, uncertain: false, nextRetryAt: null,
      errorCode: o.errorCode, errorMessage: o.errorMessage.slice(0, 500),
      providerMessageId: null, safeMeta: o.safeMeta ?? {},
    };
  }

  // Confirmed retryable failure or rate limiting.
  const canRetry = input.attemptNumber < input.maxAttempts;
  const delayMs = canRetry
    ? computeRetryDelayMs({
        attemptNumber: input.attemptNumber,
        baseDelayMs: input.baseDelayMs,
        maxDelayMs: input.maxDelayMs,
        retryAfterSeconds: o.retryAfterSeconds,
        random: input.random,
      })
    : 0;
  return {
    attemptStatus: o.kind,
    deliveryStatus: canRetry ? 'retry_scheduled' : 'failed',
    retryable: true,
    uncertain: false,
    nextRetryAt: canRetry ? new Date(now.getTime() + delayMs) : null,
    errorCode: canRetry ? o.errorCode : (input.attemptNumber >= input.maxAttempts ? 'RETRY_EXHAUSTED' : o.errorCode),
    errorMessage: o.errorMessage.slice(0, 500),
    providerMessageId: null,
    safeMeta: o.safeMeta ?? {},
  };
}
