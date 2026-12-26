import { env } from './env.js';

export const metaCloudConfig = {
  graphBaseUrl: 'https://graph.facebook.com',
  defaultApiVersion: 'v27.0',
  defaultTimeoutMs: 10_000,
  bootstrapAccessToken: env.META_WHATSAPP_ACCESS_TOKEN,
} as const;

export interface MetaCloudClientOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

export interface MetaCloudClient {
  sendTemplate(input: {
    apiVersion: string;
    phoneNumberId: string;
    accessToken: string;
    payload: Record<string, unknown>;
    timeoutMs?: number;
  }): Promise<Response>;
}

/** Creates a bounded Cloud API client bound to an explicit tenant-scoped token. */
export function metaCloudClient(options: MetaCloudClientOptions = {}): MetaCloudClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl ?? metaCloudConfig.graphBaseUrl;
  return {
    sendTemplate({ apiVersion, phoneNumberId, accessToken, payload, timeoutMs }) {
      const controller = new AbortController();
      const bounded = Math.min(Math.max(timeoutMs ?? metaCloudConfig.defaultTimeoutMs, 1000), 30_000);
      const timer = setTimeout(() => controller.abort(), bounded);
      const url = `${baseUrl}/${encodeURIComponent(apiVersion)}/${encodeURIComponent(phoneNumberId)}/messages`;
      return fetchImpl(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
    },
  };
}
