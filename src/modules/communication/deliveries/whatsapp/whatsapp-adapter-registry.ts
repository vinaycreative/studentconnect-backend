import type { ProviderId } from '../../providers/registry.js';
import type { ProviderDeliveryAdapter } from '../adapter.js';
import { MetaCloudWhatsAppAdapter } from './meta-cloud-adapter.js';
import { Msg91WhatsAppAdapter } from './msg91-adapter.js';

export type WhatsAppAdapterLookupResult =
  | { ok: true; adapter: ProviderDeliveryAdapter }
  | { ok: false; code: 'UNSUPPORTED_WHATSAPP_PROVIDER'; message: string };

/** WhatsApp adapters are available to internal execution only; delivery guard stays authoritative. */
export function resolveWhatsAppAdapter(provider: ProviderId): WhatsAppAdapterLookupResult {
  if (provider === 'meta_cloud') return { ok: true, adapter: new MetaCloudWhatsAppAdapter() };
  if (provider === 'msg91') return { ok: true, adapter: new Msg91WhatsAppAdapter() };
  return {
    ok: false,
    code: 'UNSUPPORTED_WHATSAPP_PROVIDER',
    message: `Provider '${provider}' does not support WhatsApp delivery`,
  };
}
