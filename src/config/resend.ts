import { env } from './env.js';

/**
 * Centralized Resend service configuration and client factory
 * (follows the `src/config/db.ts` pattern so modules call a shared helper).
 *
 * NOTE: Runtime multi-tenant email delivery ALWAYS passes decrypted `apiKey` from
 * `communication_provider_configs` (COM-BE-06). `bootstrap*` values are strictly
 * platform provisioning references for StudentConnect-managed setup and are never
 * used as an implicit fallback by `resendClient()`.
 */
export const resendConfig = {
  apiEndpoint: 'https://api.resend.com/emails',
  /** Verified against official Resend docs (24-hour idempotency key retention window). */
  idempotencyWindowMs: 24 * 60 * 60 * 1000,
  defaultTimeoutMs: 10_000,
  bootstrapApiKey: env.RESEND_API_KEY,
  bootstrapFromEmail: env.RESEND_FROM_EMAIL,
  bootstrapFromName: env.RESEND_FROM_NAME ?? 'StudentConnect',
} as const;

export interface ResendClientOptions {
  fetchImpl?: typeof fetch;
  endpoint?: string;
}

export interface ResendClient {
  sendEmail(
    payload: Record<string, unknown>,
    opts?: { idempotencyKey?: string; timeoutMs?: number },
  ): Promise<Response>;
}

/** Creates a typed Resend HTTP client bound to an explicit API key (no implicit env fallback). */
export function resendClient(apiKey: string, options: ResendClientOptions = {}): ResendClient {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Resend API key must be provided');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? resendConfig.apiEndpoint;

  return {
    async sendEmail(payload, opts) {
      const controller = new AbortController();
      const bounded = Math.min(Math.max(opts?.timeoutMs ?? resendConfig.defaultTimeoutMs, 1000), 30_000);
      const timer = setTimeout(() => controller.abort(), bounded);
      try {
        return await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            ...(opts?.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
