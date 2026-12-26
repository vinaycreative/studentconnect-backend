import { metaCloudClient, metaCloudConfig, type MetaCloudClientOptions } from '../../../../config/meta-cloud.js';
import type { ProviderDeliveryAdapter, ProviderSendOutcome, ProviderSendRequest } from '../adapter.js';
import { normalizeSmsPhone } from '../sms/phone.js';

export interface MetaCloudSendContext {
  apiVersion?: string;
  phoneNumberId?: string;
  templateName?: string;
  languageCode?: string;
  /** Already validated text-only provider template component parameters. */
  components?: Array<{
    type: 'header' | 'body' | 'button';
    sub_type?: 'url' | 'quick_reply';
    index?: string;
    parameters: Array<{ type: 'text'; text: string }>;
  }>;
}

type MetaResponse = {
  messages?: Array<{ id?: unknown; message_status?: unknown }>;
  error?: { code?: unknown; type?: unknown };
};

function safeJson(value: unknown): MetaResponse {
  return value && typeof value === 'object' ? value as MetaResponse : {};
}

function errorCode(payload: MetaResponse): string {
  const code = payload.error?.code;
  return typeof code === 'number' || typeof code === 'string' ? String(code).slice(0, 32) : 'UNKNOWN';
}

/** Meta WhatsApp Cloud API template sender. No free-form message support. */
export class MetaCloudWhatsAppAdapter implements ProviderDeliveryAdapter {
  readonly adapterId = 'meta-cloud-whatsapp-v1';
  readonly supportedChannels = ['whatsapp'] as const;
  readonly isSimulated = false;
  readonly capabilities = {
    supportsIdempotencyKey: false,
    supportsDeliveryReceipts: true,
    supportsStatusLookup: false,
    supportsTemplates: true,
    supportsRetryAfter: true,
  };

  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl?: string;

  constructor(options: MetaCloudClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = options.baseUrl;
  }

  async send(request: ProviderSendRequest, context: MetaCloudSendContext = {}): Promise<ProviderSendOutcome> {
    if (request.channel !== 'whatsapp' || request.provider !== 'meta_cloud') {
      return { kind: 'config_failed', errorCode: 'PROVIDER_MISMATCH', errorMessage: 'Meta Cloud adapter supports whatsapp/meta_cloud only' };
    }
    const credentials = request.credentials;
    const token = typeof credentials?.access_token === 'string' ? credentials.access_token.trim() : '';
    const phoneNumberId = context.phoneNumberId?.trim() ?? '';
    const apiVersion = context.apiVersion?.trim() ?? metaCloudConfig.defaultApiVersion;
    if (!token || !/^v\d{2}\.0$/.test(apiVersion) || !/^\d{5,32}$/.test(phoneNumberId)) {
      return { kind: 'config_failed', errorCode: 'META_CLOUD_CONFIG_INVALID', errorMessage: 'Meta Cloud access token, API version, or sender phone number ID is invalid' };
    }
    const templateName = context.templateName?.trim() ?? '';
    const languageCode = context.languageCode?.trim() ?? '';
    if (!templateName || !/^[a-z0-9_]{1,512}$/i.test(templateName) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(languageCode)) {
      return { kind: 'config_failed', errorCode: 'META_TEMPLATE_SCOPE_MISSING', errorMessage: 'Approved Meta template name and language are required' };
    }
    const destination = normalizeSmsPhone(request.destination, { allowInternational: true });
    if (!destination.ok) {
      return { kind: 'permanent_failed', errorCode: 'INVALID_DESTINATION', errorMessage: 'WhatsApp destination must be a valid international phone number' };
    }
    if (request.content.free_form === true) {
      return { kind: 'permanent_failed', errorCode: 'WHATSAPP_TEMPLATE_REQUIRED', errorMessage: 'Outbound WhatsApp delivery requires an approved template' };
    }
    if (context.components?.some((component) => component.parameters.some((parameter) => parameter.type !== 'text' || /\{\{|\}\}/.test(parameter.text)))) {
      return { kind: 'permanent_failed', errorCode: 'META_COMPONENT_UNSUPPORTED', errorMessage: 'Meta template component parameters are invalid or unresolved' };
    }
    const payload: Record<string, unknown> = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: destination.providerNumber,
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode, policy: 'deterministic' },
        ...(context.components?.length ? { components: context.components } : {}),
      },
    };

    try {
      const response = await metaCloudClient({ fetchImpl: this.fetchImpl, baseUrl: this.baseUrl }).sendTemplate({
        apiVersion,
        phoneNumberId,
        accessToken: token,
        payload,
        timeoutMs: request.timeoutMs,
      });
      const parsed = safeJson(await response.json().catch(() => null));
      if (response.ok) {
        const id = parsed.messages?.[0]?.id;
        if (typeof id !== 'string' || !id) {
          return { kind: 'uncertain', errorCode: 'META_ACCEPTANCE_UNCONFIRMED', errorMessage: 'Meta response did not include a message identifier' };
        }
        return {
          kind: 'accepted',
          providerMessageId: id,
          safeMeta: {
            id_scope: 'recipient_message',
            provider: 'meta_cloud',
            message_status: typeof parsed.messages?.[0]?.message_status === 'string' ? parsed.messages[0].message_status : 'accepted',
          },
        };
      }
      const code = errorCode(parsed);
      if (response.status === 401 || response.status === 403 || code === '190' || code === '200') {
        return {
          kind: 'config_failed',
          errorCode: code === '190' ? 'META_ACCESS_TOKEN_INVALID' : code === '200' ? 'META_PERMISSION_DENIED' : `META_AUTH_${response.status}`,
          errorMessage: 'Meta rejected provider authentication or permissions',
          safeMeta: { provider_error_code: code },
        };
      }
      if (response.status === 429 || code === '80008') {
        const seconds = Number(response.headers.get('retry-after'));
        return { kind: 'rate_limited', errorCode: 'META_RATE_LIMITED', errorMessage: 'Meta rate limit reached', ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterSeconds: Math.min(seconds, 86_400) } : {}), safeMeta: { provider_error_code: code } };
      }
      if (response.status >= 500) {
        return { kind: 'uncertain', errorCode: 'META_SERVER_OUTCOME_UNKNOWN', errorMessage: 'Meta server response did not establish message acceptance', safeMeta: { provider_error_code: code } };
      }
      return { kind: 'permanent_failed', errorCode: 'META_REQUEST_REJECTED', errorMessage: 'Meta rejected the WhatsApp template request', safeMeta: { provider_error_code: code } };
    } catch {
      return { kind: 'uncertain', errorCode: 'META_TIMEOUT_UNKNOWN', errorMessage: 'Meta request outcome is unknown' };
    }
  }
}
