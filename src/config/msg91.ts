import { env } from './env.js';

/**
 * Centralized MSG91 service configuration (per-service config convention under `src/config/`).
 *
 * NOTE: Runtime multi-tenant SMS delivery ALWAYS reads decrypted `auth_key` from
 * `communication_provider_configs` (COM-BE-06). `bootstrapAuthKey` is strictly a
 * platform provisioning reference for StudentConnect-managed setup.
 */
export const msg91Config = {
  flowApiEndpoint: 'https://control.msg91.com/api/v5/flow/',
  accountBalanceEndpoint: 'https://control.msg91.com/api/v1/account',
  defaultCountryCode: '91',
  defaultRegion: 'IN',
  defaultTimeoutMs: 10_000,
  bootstrapAuthKey: env.MSG91_AUTH_KEY,
} as const;
