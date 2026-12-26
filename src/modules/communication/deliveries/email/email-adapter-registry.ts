import type { ProviderId } from '../../providers/registry.js';
import type { ProviderDeliveryAdapter } from '../adapter.js';
import { ResendEmailAdapter, type ResendAdapterOptions } from './resend-adapter.js';
import { SmtpEmailAdapter, type SmtpAdapterOptions } from './smtp-adapter.js';

export type EmailAdapterLookupResult =
  | { ok: true; adapter: ProviderDeliveryAdapter }
  | { ok: false; code: 'PROVIDER_DEFERRED' | 'UNSUPPORTED_EMAIL_PROVIDER'; message: string };

/**
 * Focused email adapter registry.
 * - resend: initial StudentConnect-managed email provider (dispatch guarded by COM-BE-11)
 * - smtp: institute-owned email provider (TLS + SSRF guarded; dispatch guarded by COM-BE-11)
 * - ses: deferred per approved owner decision; historical DB identifiers retained
 */
export function resolveEmailAdapter(
  provider: ProviderId,
  options: { resend?: ResendAdapterOptions; smtp?: SmtpAdapterOptions } = {},
): EmailAdapterLookupResult {
  if (provider === 'resend') return { ok: true, adapter: new ResendEmailAdapter(options.resend) };
  if (provider === 'smtp') return { ok: true, adapter: new SmtpEmailAdapter(options.smtp) };
  if (provider === 'ses') {
    return {
      ok: false,
      code: 'PROVIDER_DEFERRED',
      message: 'Amazon SES is deferred; use Resend (managed) or SMTP (institute-owned) for email',
    };
  }
  return {
    ok: false,
    code: 'UNSUPPORTED_EMAIL_PROVIDER',
    message: `Provider '${provider}' does not support email delivery`,
  };
}
