import { createHash } from 'node:crypto';
import { resendConfig } from '../../../../config/resend.js';
import type { ProviderDeliveryAdapter, ProviderSendOutcome, ProviderSendRequest } from '../adapter.js';

export const RESEND_API_ENDPOINT = resendConfig.apiEndpoint;
// Verified against official Resend documentation (24-hour idempotency key retention window).
export const RESEND_IDEMPOTENCY_WINDOW_MS = resendConfig.idempotencyWindowMs;

/**
 * Documented Resend webhook event mapping contract prepared for COM-BE-15.
 * Note: 'email.opened' and 'email.clicked' are NOT delivery confirmation events.
 */
export const RESEND_WEBHOOK_EVENT_MAP: Record<string, 'provider_accepted' | 'delivered' | 'deferred' | 'failed' | 'suppressed' | 'ignored'> = {
  'email.sent': 'provider_accepted',
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'deferred',
  'email.bounced': 'failed',
  'email.complained': 'suppressed',
  'email.failed': 'failed',
  'email.suppressed': 'suppressed',
  'email.opened': 'ignored',
  'email.clicked': 'ignored',
};

export function buildResendIdempotencyKey(providerConfigId: string, deliveryId: string, logicalKey: string): string {
  const digest = createHash('sha256').update(`${providerConfigId}:${deliveryId}:${logicalKey}`).digest('hex').slice(0, 32);
  return `sc-email-${deliveryId}-${digest}`.slice(0, 256);
}

const sanitizeHeader = (value: string) => value.replace(/[\r\n\0]+/g, ' ').trim();

export interface ResendAdapterOptions {
  fetchImpl?: typeof fetch;
  endpoint?: string;
}

/**
 * Resend REST API email adapter using Node native fetch (no extra SDK dependency).
 * Does NOT bypass the COM-BE-11 billing/dispatch execution guard.
 */
export class ResendEmailAdapter implements ProviderDeliveryAdapter {
  readonly adapterId = 'resend-email-v1';
  readonly supportedChannels = ['email'] as const;
  readonly isSimulated = false;
  readonly capabilities = {
    supportsIdempotencyKey: true,
    supportsDeliveryReceipts: true,
    supportsStatusLookup: true,
    supportsTemplates: false,
    supportsRetryAfter: true,
  };

  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;

  constructor(options: ResendAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.endpoint = options.endpoint ?? RESEND_API_ENDPOINT;
  }

  async send(
    request: ProviderSendRequest,
    context?: { fromAddress: string; fromName?: string; replyTo?: string; createdAt?: Date; priorUncertain?: boolean },
  ): Promise<ProviderSendOutcome> {
    if (request.channel !== 'email' || request.provider !== 'resend') {
      return { kind: 'config_failed', errorCode: 'PROVIDER_MISMATCH', errorMessage: 'Resend adapter supports email/resend only' };
    }

    const apiKey = typeof request.credentials?.api_key === 'string' ? request.credentials.api_key.trim() : '';
    if (!apiKey) {
      return { kind: 'config_failed', errorCode: 'RESEND_API_KEY_MISSING', errorMessage: 'Resend API key is missing' };
    }

    const fromAddress = sanitizeHeader(context?.fromAddress ?? '');
    if (!fromAddress) {
      return { kind: 'config_failed', errorCode: 'SENDER_MISSING', errorMessage: 'Authorized From email address is required' };
    }

    // Do not blindly resend after Resend's 24-hour idempotency retention window if prior outcome is uncertain.
    if (context?.priorUncertain && context.createdAt) {
      if (Date.now() - context.createdAt.getTime() >= RESEND_IDEMPOTENCY_WINDOW_MS) {
        return {
          kind: 'uncertain',
          errorCode: 'IDEMPOTENCY_WINDOW_EXPIRED',
          errorMessage: 'Resend 24h idempotency window expired; reconciliation required before retry',
        };
      }
    }

    const fromHeader = context?.fromName
      ? `${sanitizeHeader(context.fromName)} <${fromAddress}>`
      : fromAddress;
    const text = typeof request.content.text === 'string' ? request.content.text
      : typeof request.content.body === 'string' ? request.content.body : '';
    const html = typeof request.content.html === 'string' ? request.content.html : undefined;
    const idempotencyKey = buildResendIdempotencyKey(request.providerConfigId, request.deliveryId, request.idempotencyKey);

    const payload: Record<string, unknown> = {
      from: fromHeader,
      to: [request.destination],
      subject: sanitizeHeader(request.subject ?? 'Notification'),
      text,
      ...(html ? { html } : {}),
      ...(context?.replyTo ? { reply_to: sanitizeHeader(context.replyTo) } : {}),
      headers: {
        'X-StudentConnect-Delivery-Id': request.deliveryId,
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(Math.max(request.timeoutMs, 1000), 30_000));

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timer);
      return {
        kind: 'uncertain',
        errorCode: 'RESEND_TIMEOUT_UNKNOWN',
        errorMessage: 'Resend request interrupted or timed out; acceptance unknown',
        safeMeta: { idempotency_key_hash: createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 16) },
      };
    }
    clearTimeout(timer);

    let body: { id?: unknown; name?: unknown; message?: unknown } = {};
    try {
      body = (await response.json()) as { id?: unknown; name?: unknown; message?: unknown };
    } catch {
      body = {};
    }

    const errName = typeof body.name === 'string' ? body.name : '';
    const safeMsg = typeof body.message === 'string' ? body.message.replaceAll(apiKey, '[REDACTED]').slice(0, 200) : '';
    const retryAfterHeader = response.headers.get('retry-after');
    const retryAfterSeconds = retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())
      ? Number(retryAfterHeader.trim())
      : undefined;

    if (response.ok && typeof body.id === 'string' && body.id.length > 0) {
      // Provider acceptance only — confirmed delivery requires webhook event 'email.delivered' (COM-BE-15).
      return {
        kind: 'accepted',
        providerMessageId: body.id,
        safeMeta: {
          provider: 'resend',
          status_code: response.status,
          correlation_id: request.correlationId,
          idempotency_key_prefix: idempotencyKey.slice(0, 24),
        },
      };
    }

    if (response.status === 401) {
      return { kind: 'config_failed', errorCode: 'RESEND_AUTH_FAILED', errorMessage: 'Resend API authentication failed', safeMeta: { status_code: 401 } };
    }
    if (response.status === 403) {
      return { kind: 'config_failed', errorCode: 'RESEND_SENDER_FORBIDDEN', errorMessage: safeMsg || 'Sender domain or API key scope forbidden', safeMeta: { status_code: 403, error_name: errName } };
    }
    if (response.status === 429) {
      if (errName === 'daily_quota_exceeded') {
        return { kind: 'config_failed', errorCode: 'DAILY_QUOTA_EXCEEDED', errorMessage: 'Resend account daily sending quota exceeded', safeMeta: { status_code: 429, error_name: errName } };
      }
      if (errName === 'monthly_quota_exceeded') {
        return { kind: 'config_failed', errorCode: 'MONTHLY_QUOTA_EXCEEDED', errorMessage: 'Resend account monthly sending quota exceeded', safeMeta: { status_code: 429, error_name: errName } };
      }
      return {
        kind: 'rate_limited',
        errorCode: 'PROVIDER_RATE_LIMITED',
        errorMessage: 'Resend rate limit exceeded',
        retryAfterSeconds: retryAfterSeconds ?? 2,
        safeMeta: { status_code: 429, error_name: errName || 'rate_limit_exceeded' },
      };
    }
    if (response.status === 400 || response.status === 422) {
      return {
        kind: 'permanent_failed',
        errorCode: errName === 'invalid_to_address' ? 'INVALID_DESTINATION' : 'RESEND_VALIDATION_ERROR',
        errorMessage: safeMsg || 'Resend rejected the email payload',
        safeMeta: { status_code: response.status, error_name: errName },
      };
    }
    if (response.status >= 500) {
      return {
        kind: 'retryable_failed',
        errorCode: 'RESEND_SERVER_ERROR',
        errorMessage: 'Resend returned a temporary server error',
        retryAfterSeconds,
        safeMeta: { status_code: response.status },
      };
    }

    return {
      kind: 'uncertain',
      errorCode: 'RESEND_UNKNOWN_RESPONSE',
      errorMessage: 'Unexpected Resend API response',
      safeMeta: { status_code: response.status },
    };
  }
}
