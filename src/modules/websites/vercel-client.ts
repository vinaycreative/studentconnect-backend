import { z } from 'zod';
import { env } from '../../config/env.js';

const challengeSchema = z.object({ type: z.string().min(1).max(32), domain: z.string().min(1).max(253), value: z.string().min(1).max(2048), reason: z.string().max(500).optional() });
const projectDomainSchema = z.object({ name: z.string().min(1).max(253), projectId: z.string().min(1).max(128), verified: z.boolean(), verification: z.array(challengeSchema).max(10).optional().default([]) }).passthrough();
const dnsRecordSchema = z.object({ rank: z.number().int().min(1).optional(), value: z.union([z.string().max(253), z.array(z.string().max(253)).max(10)]) });
const configSchema = z.object({
  configuredBy: z.enum(['A','CNAME','http','dns-01']).nullable(),
  misconfigured: z.boolean(),
  recommendedCNAME: z.array(dnsRecordSchema).max(20),
  recommendedIPv4: z.array(dnsRecordSchema).max(20),
}).passthrough();

export type VercelProjectDomain = z.infer<typeof projectDomainSchema>;
export type VercelDomainConfig = z.infer<typeof configSchema>;
export class VercelProviderError extends Error {
  constructor(readonly code: string, readonly status: number | null, readonly retryAfterSeconds: number | null = null) { super(code); }
}

export class VercelClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  isConfigured(): boolean { return Boolean(env.VERCEL_API_TOKEN && env.VERCEL_TEAM_ID && env.VERCEL_WEBSITE_PROJECT_ID); }

  private ensureConfigured(): void {
    if (!this.isConfigured()) throw new VercelProviderError('VERCEL_INTEGRATION_UNAVAILABLE', null);
  }

  private url(path: string): URL {
    this.ensureConfigured();
    const url = new URL(`https://api.vercel.com${path}`);
    url.searchParams.set('teamId', env.VERCEL_TEAM_ID!);
    return url;
  }

  private async request(path: string, init: RequestInit = {}): Promise<{ status: number; body: unknown; retryAfter: number | null }> {
    this.ensureConfigured();
    let response: Response;
    try {
      response = await this.fetcher(this.url(path), {
        ...init,
        headers: { Authorization: `Bearer ${env.VERCEL_API_TOKEN!}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
        signal: AbortSignal.timeout(8_000),
      });
    } catch (error) {
      const code = error instanceof Error && error.name === 'TimeoutError' ? 'VERCEL_TIMEOUT' : 'VERCEL_UNAVAILABLE';
      throw new VercelProviderError(code, null);
    }
    const retryAfterRaw = response.headers.get('retry-after');
    const retryAfterSeconds = retryAfterRaw && /^\d{1,5}$/.test(retryAfterRaw) ? Number(retryAfterRaw) : null;
    if (response.status === 404) return { status: 404, body: null, retryAfter: retryAfterSeconds };
    if (response.status === 429) throw new VercelProviderError('VERCEL_RATE_LIMITED', 429, retryAfterSeconds);
    if (response.status === 401 || response.status === 403) throw new VercelProviderError('VERCEL_CONFIGURATION_ERROR', response.status);
    if (response.status >= 500) throw new VercelProviderError('VERCEL_UNAVAILABLE', response.status, retryAfterSeconds);
    let body: unknown = null;
    if(response.status!==204&&response.body){
      try{
        const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
        while(true){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>65_536){await reader.cancel();throw new VercelProviderError('VERCEL_INVALID_RESPONSE',response.status);}chunks.push(next.value);}
        const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}body=JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      }catch(error){if(error instanceof VercelProviderError)throw error;throw new VercelProviderError('VERCEL_INVALID_RESPONSE',response.status);}
    }
    if (!response.ok) {
      if (response.status === 409) throw new VercelProviderError('VERCEL_DOMAIN_CONFLICT', 409);
      throw new VercelProviderError('VERCEL_REQUEST_REJECTED', response.status);
    }
    return { status: response.status, body, retryAfter: retryAfterSeconds };
  }

  async getProjectDomain(hostname: string): Promise<VercelProjectDomain | null> {
    const result = await this.request(`/v9/projects/${encodeURIComponent(env.VERCEL_WEBSITE_PROJECT_ID!)}/domains/${encodeURIComponent(hostname)}`);
    if (result.status === 404) return null;
    const parsed = projectDomainSchema.safeParse(result.body);
    if (!parsed.success) throw new VercelProviderError('VERCEL_INVALID_RESPONSE', result.status);
    return parsed.data;
  }

  async addProjectDomain(hostname: string): Promise<VercelProjectDomain> {
    const result = await this.request(`/v10/projects/${encodeURIComponent(env.VERCEL_WEBSITE_PROJECT_ID!)}/domains`, { method: 'POST', body: JSON.stringify({ name: hostname }) });
    const parsed = projectDomainSchema.safeParse(result.body);
    if (!parsed.success) throw new VercelProviderError('VERCEL_INVALID_RESPONSE', result.status);
    return parsed.data;
  }

  async verifyProjectDomain(hostname: string): Promise<VercelProjectDomain> {
    const result = await this.request(`/v9/projects/${encodeURIComponent(env.VERCEL_WEBSITE_PROJECT_ID!)}/domains/${encodeURIComponent(hostname)}/verify`, { method: 'POST' });
    const parsed = projectDomainSchema.safeParse(result.body);
    if (!parsed.success) throw new VercelProviderError('VERCEL_INVALID_RESPONSE', result.status);
    return parsed.data;
  }

  async getDomainConfig(hostname: string): Promise<VercelDomainConfig> {
    const url = this.url(`/v6/domains/${encodeURIComponent(hostname)}/config`);
    url.searchParams.set('projectIdOrName', env.VERCEL_WEBSITE_PROJECT_ID!);
    url.searchParams.set('strict', 'true');
    const result = await this.request(url.pathname + url.search);
    const parsed = configSchema.safeParse(result.body);
    if (!parsed.success) throw new VercelProviderError('VERCEL_INVALID_RESPONSE', result.status);
    return parsed.data;
  }

  async removeProjectDomain(hostname: string): Promise<void> {
    await this.request(`/v9/projects/${encodeURIComponent(env.VERCEL_WEBSITE_PROJECT_ID!)}/domains/${encodeURIComponent(hostname)}`, { method: 'DELETE' });
  }
}

export const vercelClient = new VercelClient();
