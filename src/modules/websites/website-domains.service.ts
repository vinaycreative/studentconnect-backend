import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { parse } from 'tldts';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminDb } from '../../config/db.js';
import { env } from '../../config/env.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';

export class HostnameValidationError extends Error {}

export const reservedWebsiteSlugs = new Set(['www','api','crm','student','admin','app','auth','mail','support','web','status','staging','dev','assets','cdn','preview']);
export const websiteSlugSchema = z.string().trim().toLowerCase().min(3).max(63).regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/).refine((slug) => !reservedWebsiteSlugs.has(slug), 'Reserved website slug');

export interface NormalizedHostname {
  hostname: string;
  registrableDomain: string;
  isRoot: boolean;
  isWww: boolean;
}

export const defaultWebsiteDomainSuffix = (): string => {
  const domain = normalizeConfigured(env.WEBSITE_BASE_DOMAIN)
  return `${domain}${domain === 'localhost' && env.WEBSITE_PORT ? `:${env.WEBSITE_PORT}` : ''}`
}

export const defaultWebsiteUrl = (hostname: string): string => {
  const domain = normalizeConfigured(env.WEBSITE_BASE_DOMAIN)
  const isDefaultHostname = hostname.endsWith(`.${domain}`)
  const protocol = isDefaultHostname ? env.WEBSITE_PROTOCOL : 'https'
  const port = isDefaultHostname && env.WEBSITE_PORT ? `:${env.WEBSITE_PORT}` : ''
  return `${protocol}://${hostname}${port}`
}

const normalizeConfigured = (value: string): string => {
  const ascii = domainToASCII(value.trim().replace(/\.$/, '').toLowerCase());
  if (!ascii || isIP(ascii)) throw new Error('Invalid configured domain');
  return ascii;
};

export const normalizeHostname = (input: unknown, options: { allowReserved?: boolean; allowLocalDevelopmentHost?: boolean } = {}): NormalizedHostname => {
  if (typeof input !== 'string' || input.length > 300 || input.trim() !== input || !input) {
    throw new HostnameValidationError('Invalid hostname');
  }
  if (/[\s/@?#:*\\]/.test(input) || input.includes('://') || [...input].some((char)=>char.charCodeAt(0)<32||char.charCodeAt(0)===127)) {
    throw new HostnameValidationError('Invalid hostname');
  }
  const raw = input.endsWith('.') ? input.slice(0, -1) : input;
  const hostname = domainToASCII(raw.toLowerCase());
  if (!hostname || hostname.length > 253 || isIP(hostname)) throw new HostnameValidationError('Invalid hostname');
  const labels = hostname.split('.');
  if (labels.some((label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
    throw new HostnameValidationError('Invalid hostname');
  }
  const isLocalDevelopmentHost = env.NODE_ENV !== 'production' && env.WEBSITE_BASE_DOMAIN.toLowerCase() === 'localhost' && options.allowLocalDevelopmentHost === true && labels.length === 2 && labels[1] === 'localhost';
  if (labels.includes('localhost') && !isLocalDevelopmentHost) throw new HostnameValidationError('Invalid hostname');
  if (isLocalDevelopmentHost) {
    const slug = labels[0]!;
    if (!websiteSlugSchema.safeParse(slug).success) throw new HostnameValidationError('Invalid hostname');
    if (!options.allowReserved && reservedWebsiteSlugs.has(slug)) throw new HostnameValidationError('Reserved hostname');
    return { hostname, registrableDomain: 'localhost', isRoot: false, isWww: false };
  }
  const info = parse(hostname, { allowPrivateDomains: false, detectIp: true });
  if (info.isIp || info.isSpecialUse || !info.domain || !info.publicSuffix) throw new HostnameValidationError('Invalid hostname');
  const reserved = [normalizeConfigured(env.WEBSITE_BASE_DOMAIN), ...env.WEBSITE_RESERVED_DOMAINS.split(',').map((s) => s.trim()).filter(Boolean).map(normalizeConfigured)];
  if (!options.allowReserved && reserved.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) throw new HostnameValidationError('Reserved hostname');
  const isWww = hostname.startsWith('www.') && hostname.slice(4) === info.domain;
  const isRoot = hostname === info.domain;
  return { hostname, registrableDomain: info.domain, isRoot, isWww };
};

export const defaultWebsiteHostname = (slug: string): string => `${slug}.${normalizeConfigured(env.WEBSITE_BASE_DOMAIN)}`;

export async function resolveEffectivePrimaryHostname(input:{websiteId:string;instituteId:string;slug:string}):Promise<string>{
  const db=adminDb() as unknown as SupabaseClient;
  const [{data:domain,error},subscription]=await Promise.all([
    db.from('website_domains').select('hostname,status,ownership_verified_at,routing_verified_at,ssl_ready_at').eq('website_id',input.websiteId).eq('is_primary',true).maybeSingle(),
    subscriptionsService.resolveEffectiveForInstitute(input.instituteId),
  ]);
  if(error)throw error;
  const entitled=Boolean(subscription?.business_operations_enabled&&subscription.entitlements.some((item)=>item.feature_key==='website.enabled'&&item.is_enabled)&&subscription.entitlements.some((item)=>item.feature_key==='website.custom_domain'&&item.is_enabled));
  if(entitled&&domain?.status==='active'&&domain.ownership_verified_at&&domain.routing_verified_at&&domain.ssl_ready_at)return domain.hostname;
  return defaultWebsiteHostname(input.slug);
}

export const isRootWwwPair = (left: string, right: string): boolean =>
  left === `www.${right}` || right === `www.${left}`;
