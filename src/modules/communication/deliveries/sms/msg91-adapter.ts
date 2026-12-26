import { createHash } from 'node:crypto';
import { msg91Config } from '../../../../config/msg91.js';
import type { ProviderDeliveryAdapter, ProviderSendOutcome, ProviderSendRequest } from '../adapter.js';
import { normalizeSmsPhone } from './phone.js';
import { estimateSmsSegments } from './segments.js';

// Verified against official MSG91 Flow API v5 documentation (https://docs.msg91.com/).
export const MSG91_FLOW_API_ENDPOINT = msg91Config.flowApiEndpoint;
// Verified MSG91 account info/balance endpoint (read-only operational check; never conflated with StudentConnect credits).
export const MSG91_ACCOUNT_BALANCE_ENDPOINT = msg91Config.accountBalanceEndpoint;

/**
 * Documented MSG91 SMS delivery report (DLR) webhook status mapping prepared for COM-BE-15.
 */
export const MSG91_DLR_STATUS_MAP: Record<string, 'provider_accepted' | 'delivered' | 'deferred' | 'failed' | 'suppressed' | 'ignored'> = {
  'under process': 'provider_accepted',
  submitted: 'provider_accepted',
  sent: 'delivered',
  delivered: 'delivered',
  'absent subscriber': 'deferred',
  failed: 'failed',
  undelivered: 'failed',
  expired: 'failed',
  'rejected by provider': 'failed',
  'blocked number': 'suppressed',
  dnd: 'suppressed',
  'ndnc error': 'suppressed',
};

const DLT_ENTITY_REGEX = /^\d{10,25}$/;
const DLT_TEMPLATE_REGEX = /^\d{10,25}$/;
const SMS_HEADER_REGEX = /^[A-Za-z0-9_-]{3,20}$/;

/** Structural DLT metadata validator (never asserts remote provider/TRAI approval). */
export function validateMsg91DltMetadata(meta: {
  principalEntityId?: string | null;
  dltTemplateId?: string | null;
  senderId?: string | null;
}): { ok: true } | { ok: false; code: string; message: string } {
  const entityId = (meta.principalEntityId ?? '').trim();
  const templateId = (meta.dltTemplateId ?? '').trim();
  const senderId = (meta.senderId ?? '').trim();
  if (!entityId || !DLT_ENTITY_REGEX.test(entityId)) {
    return { ok: false, code: 'INVALID_DLT_ENTITY_ID', message: 'Valid numeric DLT Principal Entity ID is required' };
  }
  if (!templateId || !DLT_TEMPLATE_REGEX.test(templateId)) {
    return { ok: false, code: 'INVALID_DLT_TEMPLATE_ID', message: 'Valid numeric DLT Content Template ID is required' };
  }
  if (!senderId || !SMS_HEADER_REGEX.test(senderId)) {
    return { ok: false, code: 'INVALID_SMS_SENDER_ID', message: 'Valid registered SMS sender header is required' };
  }
  return { ok: true };
}

/**
 * Safe parser for MSG91 v1 account balance response (operational visibility only).
 * Never treats MSG91 cash credits as StudentConnect institute communication credits.
 */
export function parseMsg91AccountBalance(payload: unknown): { ok: true; cashCredits: string | null; accountName: string | null } | { ok: false } {
  if (!payload || typeof payload !== 'object') return { ok: false };
  const record = payload as { cash_credits?: unknown; name?: unknown };
  const cashCredits = typeof record.cash_credits === 'string' || typeof record.cash_credits === 'number'
    ? String(record.cash_credits)
    : null;
  const accountName = typeof record.name === 'string' ? record.name.slice(0, 120) : null;
  return { ok: true, cashCredits, accountName };
}

export interface Msg91AdapterOptions {
  fetchImpl?: typeof fetch;
  endpoint?: string;
}

export interface Msg91SendContext {
  templateId?: string | null;
  senderId?: string | null;
  principalEntityId?: string | null;
  dltTemplateId?: string | null;
  variables?: Record<string, string | number>;
  shortUrl?: boolean;
  allowInternational?: boolean;
}

const redactSecret = (text: string, secret: string): string =>
  secret ? text.replaceAll(secret, '[REDACTED]').slice(0, 200) : text.slice(0, 200);

function mapMsg91ErrorCode(code: string, safeMsg: string, safeMeta: Record<string, unknown>): ProviderSendOutcome {
  switch (code) {
    case '101':
    case '202':
      return { kind: 'permanent_failed', errorCode: 'INVALID_DESTINATION', errorMessage: safeMsg || 'Invalid recipient mobile number', safeMeta };
    case '102':
      return { kind: 'permanent_failed', errorCode: 'SMS_BODY_MISSING', errorMessage: safeMsg || 'SMS message content is missing', safeMeta };
    case '201':
    case '207':
      return { kind: 'config_failed', errorCode: 'MSG91_AUTH_FAILED', errorMessage: 'MSG91 authentication failed', safeMeta };
    case '208':
      return { kind: 'config_failed', errorCode: 'MSG91_IP_BLOCKED', errorMessage: 'Request IP is not authorized in MSG91', safeMeta };
    case '203':
    case '211':
      return { kind: 'config_failed', errorCode: 'MSG91_DLT_OR_SENDER_INVALID', errorMessage: safeMsg || 'Sender ID or DLT metadata missing/invalid', safeMeta };
    case '301':
      return { kind: 'config_failed', errorCode: 'PROVIDER_BALANCE_EXHAUSTED', errorMessage: 'MSG91 provider account balance exhausted', safeMeta };
    case '302':
    case '303':
      return { kind: 'config_failed', errorCode: 'MSG91_ACCOUNT_RESTRICTED', errorMessage: 'MSG91 account is expired or banned', safeMeta };
    case '306':
      return { kind: 'retryable_failed', errorCode: 'MSG91_ROUTE_TIME_RESTRICTED', errorMessage: safeMsg || 'MSG91 route temporarily unavailable', retryAfterSeconds: 300, safeMeta };
    case '310':
      return { kind: 'permanent_failed', errorCode: 'SMS_TOO_LONG', errorMessage: safeMsg || 'SMS message exceeded provider length limit', safeMeta };
    case '311':
      return { kind: 'retryable_failed', errorCode: 'MSG91_DUPLICATE_WINDOW', errorMessage: 'MSG91 duplicate-content window active', retryAfterSeconds: 15, safeMeta };
    case '400':
    case '401':
    case '403':
      return { kind: 'config_failed', errorCode: 'MSG91_TEMPLATE_INVALID_OR_UNAPPROVED', errorMessage: safeMsg || 'MSG91 template/flow missing, unapproved, or disabled', safeMeta };
    case '402':
      return { kind: 'permanent_failed', errorCode: 'MSG91_CONTENT_BLOCKED', errorMessage: safeMsg || 'Message rejected due to blocked content', safeMeta };
    default:
      return { kind: 'permanent_failed', errorCode: `MSG91_ERROR_${code || 'UNKNOWN'}`, errorMessage: safeMsg || 'MSG91 rejected the SMS request', safeMeta };
  }
}

/**
 * MSG91 Flow API v5 SMS adapter using Node native fetch (no extra SDK dependency).
 * Note: MSG91 Flow API v5 does NOT provide a Resend-style Idempotency-Key guarantee,
 * so timeouts and ambiguous 5xx outcomes are classified as `uncertain` to prevent blind duplicate SMS sends.
 * Does NOT bypass COM-BE-11's billing/dispatch execution guard.
 */
export class Msg91SmsAdapter implements ProviderDeliveryAdapter {
  readonly adapterId = 'msg91-sms-v1';
  readonly supportedChannels = ['sms'] as const;
  readonly isSimulated = false;
  readonly capabilities = {
    supportsIdempotencyKey: false,
    supportsDeliveryReceipts: true,
    supportsStatusLookup: false,
    supportsTemplates: true,
    supportsRetryAfter: true,
  };

  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;

  constructor(options: Msg91AdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.endpoint = options.endpoint ?? MSG91_FLOW_API_ENDPOINT;
  }

  async send(request: ProviderSendRequest, context?: Msg91SendContext): Promise<ProviderSendOutcome> {
    if (request.channel !== 'sms' || request.provider !== 'msg91') {
      return { kind: 'config_failed', errorCode: 'PROVIDER_MISMATCH', errorMessage: 'MSG91 SMS adapter supports sms/msg91 only' };
    }

    const authKey = typeof request.credentials?.auth_key === 'string' ? request.credentials.auth_key.trim() : '';
    if (!authKey) {
      return { kind: 'config_failed', errorCode: 'MSG91_AUTH_KEY_MISSING', errorMessage: 'MSG91 auth key is missing' };
    }

    const flowTemplateId = (context?.templateId ?? '').trim();
    if (!flowTemplateId) {
      return { kind: 'config_failed', errorCode: 'MSG91_TEMPLATE_ID_MISSING', errorMessage: 'Registered MSG91 template/flow ID is required' };
    }

    if (context?.principalEntityId || context?.dltTemplateId || context?.senderId) {
      const dltCheck = validateMsg91DltMetadata({
        principalEntityId: context.principalEntityId,
        dltTemplateId: context.dltTemplateId,
        senderId: context.senderId,
      });
      if (!dltCheck.ok) {
        return { kind: 'config_failed', errorCode: dltCheck.code, errorMessage: dltCheck.message };
      }
    }

    const normalized = normalizeSmsPhone(request.destination, { allowInternational: context?.allowInternational });
    if (!normalized.ok) {
      return { kind: 'permanent_failed', errorCode: normalized.code, errorMessage: normalized.message };
    }

    const bodyText = typeof request.content.body === 'string' ? request.content.body : '';
    if (/\{\{|\}\}/.test(bodyText)) {
      return { kind: 'permanent_failed', errorCode: 'TEMPLATE_VARIABLE_UNRESOLVED', errorMessage: 'SMS content contains unresolved template placeholders' };
    }

    const estimate = bodyText.length > 0 ? estimateSmsSegments(bodyText) : null;
    const recipientPayload: Record<string, string | number> = { mobiles: normalized.providerNumber };
    if (context?.variables) {
      for (const [k, v] of Object.entries(context.variables)) {
        if (!/^[A-Za-z0-9_]{1,40}$/.test(k)) {
          return { kind: 'config_failed', errorCode: 'INVALID_TEMPLATE_VARIABLE_KEY', errorMessage: 'Invalid MSG91 template variable name' };
        }
        const valueStr = String(v);
        if (/\{\{|\}\}/.test(valueStr)) {
          return { kind: 'permanent_failed', errorCode: 'TEMPLATE_VARIABLE_UNRESOLVED', errorMessage: 'Template variable contains unresolved placeholders' };
        }
        recipientPayload[k] = v;
      }
    }

    const payload: Record<string, unknown> = {
      template_id: flowTemplateId,
      short_url: context?.shortUrl ? '1' : '0',
      recipients: [recipientPayload],
      ...(context?.senderId ? { sender: context.senderId.trim().toUpperCase() } : {}),
      ...(estimate?.encoding === 'UNICODE' ? { unicode: '1' } : {}),
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(Math.max(request.timeoutMs, 1000), 30_000));

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authkey: authKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timer);
      return {
        kind: 'uncertain',
        errorCode: 'MSG91_TIMEOUT_UNKNOWN',
        errorMessage: 'MSG91 request interrupted or timed out; acceptance unknown (no provider idempotency key)',
        safeMeta: {
          provider: 'msg91',
          correlation_hash: createHash('sha256').update(request.correlationId).digest('hex').slice(0, 16),
          ...(estimate ? { encoding: estimate.encoding, estimated_segments: estimate.segments } : {}),
        },
      };
    }
    clearTimeout(timer);

    let body: { type?: unknown; message?: unknown; code?: unknown; request_id?: unknown } = {};
    try {
      body = (await response.json()) as { type?: unknown; message?: unknown; code?: unknown; request_id?: unknown };
    } catch {
      body = {};
    }

    const respType = typeof body.type === 'string' ? body.type.toLowerCase() : '';
    const respCode = typeof body.code === 'string' || typeof body.code === 'number' ? String(body.code).trim() : '';
    const rawMsg = typeof body.message === 'string' ? body.message : '';
    const safeMsg = redactSecret(rawMsg, authKey);
    const reqId = typeof body.request_id === 'string' && body.request_id.trim().length > 0
      ? body.request_id.trim()
      : (respType === 'success' && rawMsg.trim().length > 0 ? rawMsg.trim() : '');
    const retryAfterHeader = response.headers.get('retry-after');
    const retryAfterSeconds = retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())
      ? Number(retryAfterHeader.trim())
      : undefined;

    const baseMeta: Record<string, unknown> = {
      provider: 'msg91',
      status_code: response.status,
      correlation_id: request.correlationId,
      id_scope: 'request', // MSG91 returns request-level ID, not per-handset ID.
      ...(estimate ? { encoding: estimate.encoding, estimated_segments: estimate.segments } : {}),
      ...(respCode ? { provider_error_code: respCode } : {}),
    };

    // Inspect provider-level `type` even when HTTP status is 200.
    if (response.ok && respType === 'success' && reqId.length > 0) {
      return {
        kind: 'accepted',
        providerMessageId: reqId,
        safeMeta: { ...baseMeta, provider_request_id: reqId },
      };
    }

    if (response.status === 401) {
      return { kind: 'config_failed', errorCode: 'MSG91_AUTH_FAILED', errorMessage: 'MSG91 authentication failed', safeMeta: baseMeta };
    }
    if (response.status === 429) {
      return {
        kind: 'rate_limited',
        errorCode: 'PROVIDER_RATE_LIMITED',
        errorMessage: 'MSG91 rate limit exceeded',
        retryAfterSeconds: retryAfterSeconds ?? 2,
        safeMeta: baseMeta,
      };
    }

    if (respCode) {
      return mapMsg91ErrorCode(respCode, safeMsg, baseMeta);
    }

    // Provider-level error inside HTTP 200 without numeric code.
    if (respType === 'error' || response.status === 400 || response.status === 422) {
      const lower = safeMsg.toLowerCase();
      if (lower.includes('auth') || lower.includes('key')) return mapMsg91ErrorCode('207', safeMsg, baseMeta);
      if (lower.includes('balance') || lower.includes('insufficient')) return mapMsg91ErrorCode('301', safeMsg, baseMeta);
      if (lower.includes('template') || lower.includes('flow')) return mapMsg91ErrorCode('400', safeMsg, baseMeta);
      if (lower.includes('sender') || lower.includes('dlt') || lower.includes('entity')) return mapMsg91ErrorCode('203', safeMsg, baseMeta);
      if (lower.includes('mobile') || lower.includes('number')) return mapMsg91ErrorCode('202', safeMsg, baseMeta);
      return { kind: 'permanent_failed', errorCode: 'MSG91_REJECTED', errorMessage: safeMsg || 'MSG91 rejected the request', safeMeta: baseMeta };
    }

    // 5xx or ambiguous response without idempotency key -> uncertain (avoid blind SMS duplicates).
    if (response.status >= 500) {
      return {
        kind: 'uncertain',
        errorCode: 'MSG91_SERVER_OUTCOME_UNKNOWN',
        errorMessage: 'MSG91 returned a server error; acceptance unknown',
        safeMeta: baseMeta,
      };
    }

    return {
      kind: 'uncertain',
      errorCode: 'MSG91_UNKNOWN_RESPONSE',
      errorMessage: 'Unexpected MSG91 API response',
      safeMeta: baseMeta,
    };
  }
}
