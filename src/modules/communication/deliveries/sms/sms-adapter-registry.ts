import type { ProviderId } from '../../providers/registry.js';
import type { ProviderDeliveryAdapter } from '../adapter.js';
import { Msg91SmsAdapter, type Msg91AdapterOptions } from './msg91-adapter.js';

export type SmsAdapterLookupResult =
  | { ok: true; adapter: ProviderDeliveryAdapter }
  | { ok: false; code: 'UNSUPPORTED_SMS_PROVIDER'; message: string };

/**
 * Focused SMS adapter registry.
 * - msg91: initial SMS provider (managed & institute-owned; dispatch guarded by COM-BE-11)
 */
export function resolveSmsAdapter(
  provider: ProviderId,
  options: { msg91?: Msg91AdapterOptions } = {},
): SmsAdapterLookupResult {
  if (provider === 'msg91') return { ok: true, adapter: new Msg91SmsAdapter(options.msg91) };
  return {
    ok: false,
    code: 'UNSUPPORTED_SMS_PROVIDER',
    message: `Provider '${provider}' does not support SMS delivery`,
  };
}
