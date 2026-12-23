import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { parse } from 'tldts';
import { env } from '../../config/env.js';

export class HostnameValidationError extends Error {}

export interface NormalizedHostname {
  hostname: string;
  registrableDomain: string;
  isRoot: boolean;
  isWww: boolean;
}

const normalizeConfigured = (value: string): string => {
  const ascii = domainToASCII(value.trim().replace(/\.$/, '').toLowerCase());
  if (!ascii || isIP(ascii)) throw new Error('Invalid configured domain');
  return ascii;
};

export const normalizeHostname = (input: unknown, options: { allowReserved?: boolean } = {}): NormalizedHostname => {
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
  const info = parse(hostname, { allowPrivateDomains: false, detectIp: true });
  if (info.isIp || info.isSpecialUse || !info.domain || !info.publicSuffix) throw new HostnameValidationError('Invalid hostname');
  const reserved = [normalizeConfigured(env.WEBSITE_BASE_DOMAIN), ...env.WEBSITE_RESERVED_DOMAINS.split(',').map((s) => s.trim()).filter(Boolean).map(normalizeConfigured)];
  if (!options.allowReserved && reserved.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) throw new HostnameValidationError('Reserved hostname');
  const isWww = hostname.startsWith('www.') && hostname.slice(4) === info.domain;
  const isRoot = hostname === info.domain;
  return { hostname, registrableDomain: info.domain, isRoot, isWww };
};

export const defaultWebsiteHostname = (slug: string): string => `${slug}.${normalizeConfigured(env.WEBSITE_BASE_DOMAIN)}`;

export const isRootWwwPair = (left: string, right: string): boolean =>
  left === `www.${right}` || right === `www.${left}`;
