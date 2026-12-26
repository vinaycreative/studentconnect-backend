import { env } from './env.js';

/**
 * Centralized MSG91 service configuration and client factory
 * (follows the `src/config/db.ts` pattern so modules call a shared helper).
 *
 * NOTE: Runtime multi-tenant SMS delivery ALWAYS passes decrypted `authKey` from
 * `communication_provider_configs` (COM-BE-06). `bootstrapAuthKey` is strictly a
 * platform provisioning reference for StudentConnect-managed setup and is never used
 * as an implicit fallback by `msg91Client()`.
 */
export const msg91Config = {
  flowApiEndpoint: 'https://control.msg91.com/api/v5/flow/',
  whatsappTemplateEndpoint: 'https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/',
  accountBalanceEndpoint: 'https://control.msg91.com/api/v1/account',
  defaultCountryCode: '91',
  defaultRegion: 'IN',
  defaultTimeoutMs: 10_000,
  bootstrapAuthKey: env.MSG91_AUTH_KEY,
} as const;

export interface Msg91ClientOptions {
  fetchImpl?: typeof fetch;
  flowEndpoint?: string;
  whatsappTemplateEndpoint?: string;
  balanceEndpoint?: string;
}

export interface Msg91Client {
  sendFlow(payload: Record<string, unknown>, opts?: { timeoutMs?: number }): Promise<Response>;
  sendWhatsAppTemplate(payload: Record<string, unknown>, opts?: { timeoutMs?: number }): Promise<Response>;
  getAccountBalance(opts?: { timeoutMs?: number }): Promise<Response>;
}

/** Creates a typed MSG91 HTTP client bound to an explicit auth key (no implicit env fallback). */
export function msg91Client(authKey: string, options: Msg91ClientOptions = {}): Msg91Client {
  const key = authKey.trim();
  if (!key) {
    throw new Error('MSG91 auth key must be provided');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const flowEndpoint = options.flowEndpoint ?? msg91Config.flowApiEndpoint;
  const whatsappTemplateEndpoint = options.whatsappTemplateEndpoint ?? msg91Config.whatsappTemplateEndpoint;
  const balanceEndpoint = options.balanceEndpoint ?? msg91Config.accountBalanceEndpoint;

  const request = async (
    url: string,
    init: RequestInit,
    timeoutMs: number = msg91Config.defaultTimeoutMs,
  ): Promise<Response> => {
    const controller = new AbortController();
    const bounded = Math.min(Math.max(timeoutMs, 1000), 30_000);
    const timer = setTimeout(() => controller.abort(), bounded);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    sendFlow(payload, opts) {
      return request(
        flowEndpoint,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            authkey: key,
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
        opts?.timeoutMs,
      );
    },
    sendWhatsAppTemplate(payload, opts) {
      return request(
        whatsappTemplateEndpoint,
        {
          method: 'POST',
          headers: {
            accept: 'application/json',
            authkey: key,
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
        opts?.timeoutMs,
      );
    },
    getAccountBalance(opts) {
      return request(
        balanceEndpoint,
        {
          method: 'GET',
          headers: {
            accept: 'application/json',
            authkey: key,
          },
        },
        opts?.timeoutMs,
      );
    },
  };
}
