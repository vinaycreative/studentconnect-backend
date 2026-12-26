import { env } from './env.js';

/**
 * Centralized Resend service configuration (per-service config convention under `src/config/`).
 *
 * NOTE: Runtime multi-tenant email delivery ALWAYS reads decrypted `api_key` from
 * `communication_provider_configs` (COM-BE-06). `bootstrap*` values are strictly
 * platform provisioning references for StudentConnect-managed setup.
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
