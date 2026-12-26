import { msg91Client, msg91Config, type Msg91ClientOptions } from '../../../../config/msg91.js';
import type { ProviderDeliveryAdapter, ProviderSendOutcome, ProviderSendRequest } from '../adapter.js';
import { normalizeSmsPhone } from '../sms/phone.js';

export interface Msg91WhatsAppSendContext {
  integratedNumber?: string;
  templateName?: string;
  languageCode?: string;
  /** Provider component keys and values, built from the approved template mapping. */
  components?: Record<string, { type: 'text'; value: string }>;
}

type Msg91WhatsAppResponse = {
  status?: unknown;
  hasError?: unknown;
  request_id?: unknown;
  data?: unknown;
  errors?: unknown;
};

function safeJson(value: unknown): Msg91WhatsAppResponse {
  return value && typeof value === 'object' ? value as Msg91WhatsAppResponse : {};
}

/** MSG91 template API adapter. It never sends session/free-form WhatsApp messages. */
export class Msg91WhatsAppAdapter implements ProviderDeliveryAdapter {
  readonly adapterId = 'msg91-whatsapp-v1';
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
  private readonly endpoint?: string;

  constructor(options: Msg91ClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.endpoint = options.whatsappTemplateEndpoint;
  }

  async send(request: ProviderSendRequest, context: Msg91WhatsAppSendContext = {}): Promise<ProviderSendOutcome> {
    if (request.channel !== 'whatsapp' || request.provider !== 'msg91') {
      return { kind: 'config_failed', errorCode: 'PROVIDER_MISMATCH', errorMessage: 'MSG91 WhatsApp adapter supports whatsapp/msg91 only' };
    }
    const authKey = typeof request.credentials?.auth_key === 'string' ? request.credentials.auth_key.trim() : '';
    const integratedNumber = (context.integratedNumber?.trim() ?? '').replace(/^\+/, '');
    const templateName = context.templateName?.trim() ?? '';
    const languageCode = context.languageCode?.trim() ?? '';
    if (!authKey || !/^\+?[0-9]{8,15}$/.test(integratedNumber)) {
      return { kind: 'config_failed', errorCode: 'MSG91_WHATSAPP_CONFIG_INVALID', errorMessage: 'MSG91 credentials or integrated sender number are missing' };
    }
    if (!templateName || !/^[a-z0-9_ -]{1,512}$/i.test(templateName) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(languageCode)) {
      return { kind: 'config_failed', errorCode: 'MSG91_TEMPLATE_SCOPE_MISSING', errorMessage: 'Approved MSG91 template name and language are required' };
    }
    const destination = normalizeSmsPhone(request.destination, { allowInternational: true });
    if (!destination.ok) {
      return { kind: 'permanent_failed', errorCode: 'INVALID_DESTINATION', errorMessage: 'WhatsApp destination must be a valid international phone number' };
    }
    if (context.components && Object.entries(context.components).some(([key, value]) => !/^(header|body|button)_\d{1,2}$/.test(key) || value.type !== 'text' || /\{\{|\}\}/.test(value.value))) {
      return { kind: 'permanent_failed', errorCode: 'MSG91_COMPONENT_UNSUPPORTED', errorMessage: 'MSG91 template component parameters are invalid or unresolved' };
    }
    if (request.content.free_form === true) {
      return { kind: 'permanent_failed', errorCode: 'WHATSAPP_TEMPLATE_REQUIRED', errorMessage: 'Outbound WhatsApp delivery requires an approved template' };
    }
    const payload: Record<string, unknown> = {
      integrated_number: integratedNumber,
      content_type: 'template',
      payload: {
        messaging_product: 'whatsapp',
        type: 'template',
        template: {
          name: templateName,
          language: { code: languageCode, policy: 'deterministic' },
          to_and_components: [{
            to: [destination.providerNumber],
            components: context.components ?? {},
          }],
        },
      },
    };
    try {
      const response = await msg91Client(authKey, {
        fetchImpl: this.fetchImpl,
        ...(this.endpoint ? { whatsappTemplateEndpoint: this.endpoint } : {}),
      }).sendWhatsAppTemplate(payload, { timeoutMs: request.timeoutMs });
      const parsed = safeJson(await response.json().catch(() => null));
      const status = typeof parsed.status === 'string' ? parsed.status.toLowerCase() : '';
      if (response.status === 401 || response.status === 403) {
        return { kind: 'config_failed', errorCode: 'MSG91_AUTH_OR_PERMISSION_FAILED', errorMessage: 'MSG91 rejected authentication or WhatsApp authorization' };
      }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        return { kind: 'rate_limited', errorCode: 'MSG91_RATE_LIMITED', errorMessage: 'MSG91 rate limit reached', ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterSeconds: Math.min(seconds, 86_400) } : {}) };
      }
      if (response.status >= 500) {
        return { kind: 'uncertain', errorCode: 'MSG91_SERVER_OUTCOME_UNKNOWN', errorMessage: 'MSG91 server response did not establish message acceptance' };
      }
      if (!response.ok || parsed.hasError === true || status !== 'success') {
        return { kind: 'permanent_failed', errorCode: 'MSG91_WHATSAPP_REQUEST_REJECTED', errorMessage: 'MSG91 rejected the WhatsApp template request' };
      }
      const requestId = typeof parsed.request_id === 'string' ? parsed.request_id : '';
      if (!requestId) {
        return { kind: 'uncertain', errorCode: 'MSG91_REQUEST_ID_MISSING', errorMessage: 'MSG91 response did not include a request identifier' };
      }
      return {
        kind: 'accepted',
        providerMessageId: requestId,
        safeMeta: { provider: 'msg91', provider_request_id: requestId, id_scope: 'request' },
      };
    } catch {
      return { kind: 'uncertain', errorCode: 'MSG91_TIMEOUT_UNKNOWN', errorMessage: 'MSG91 request outcome is unknown' };
    }
  }
}

export const MSG91_WHATSAPP_TEMPLATE_ENDPOINT = msg91Config.whatsappTemplateEndpoint;
