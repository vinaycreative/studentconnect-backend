import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class UnsafeSmtpTargetError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'UnsafeSmtpTargetError';
    this.code = code;
  }
}

export function isBlockedIpAddress(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1).
  if (ip.startsWith('::ffff:')) {
    const v4 = ip.slice('::ffff:'.length);
    if (isIP(v4) === 4) return isBlockedIpAddress(v4);
  }

  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    return (
      a === 0 // unspecified 0.0.0.0/8
      || a === 10 // RFC1918
      || a === 127 // loopback
      || (a === 100 && b >= 64 && b <= 127) // CGNAT
      || (a === 169 && b === 254) // link-local / cloud metadata
      || (a === 172 && b >= 16 && b <= 31) // RFC1918
      || (a === 192 && b === 168) // RFC1918
      || a >= 224 // multicast & reserved
    );
  }

  if (version === 6) {
    return (
      ip === '::'
      || ip === '::1'
      || ip.startsWith('fc')
      || ip.startsWith('fd')
      || ip.startsWith('fe8')
      || ip.startsWith('fe9')
      || ip.startsWith('fea')
      || ip.startsWith('feb')
      || ip.startsWith('ff') // multicast
    );
  }

  return true;
}

export type DnsResolverFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultResolver: DnsResolverFn = (hostname) => dnsLookup(hostname, { all: true });

/**
 * Validates an institute-supplied SMTP hostname and port at execution time.
 * Blocks loopback, RFC1918 private networks, CGNAT, link-local / cloud metadata,
 * IPv4-mapped IPv6, and DNS rebinding onto blocked addresses.
 */
export async function assertSafeSmtpTarget(
  host: string,
  port: number,
  options: { allowLocalTestHost?: boolean; resolver?: DnsResolverFn } = {},
): Promise<{ host: string; resolvedAddresses: string[] }> {
  const trimmed = host.trim().toLowerCase();
  if (!trimmed || /[\s/@:?#*]/.test(trimmed) || trimmed.length > 255) {
    throw new UnsafeSmtpTargetError('SMTP_INVALID_HOST', 'Invalid SMTP hostname');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new UnsafeSmtpTargetError('SMTP_INVALID_PORT', 'Invalid SMTP port');
  }

  if (options.allowLocalTestHost) {
    return { host: trimmed, resolvedAddresses: [] };
  }

  if (trimmed === 'localhost' || trimmed.endsWith('.localhost') || trimmed.endsWith('.local')) {
    throw new UnsafeSmtpTargetError('SMTP_BLOCKED_HOST', 'Local or loopback SMTP hosts are not allowed');
  }

  if (isIP(trimmed) !== 0) {
    if (isBlockedIpAddress(trimmed)) {
      throw new UnsafeSmtpTargetError('SMTP_BLOCKED_IP', 'Private, loopback, or metadata SMTP IP addresses are not allowed');
    }
    return { host: trimmed, resolvedAddresses: [trimmed] };
  }

  const resolve = options.resolver ?? defaultResolver;
  let records: Array<{ address: string; family: number }>;
  try {
    records = await resolve(trimmed);
  } catch {
    throw new UnsafeSmtpTargetError('SMTP_DNS_FAILED', 'Unable to resolve SMTP hostname');
  }
  if (!records || records.length === 0) {
    throw new UnsafeSmtpTargetError('SMTP_DNS_FAILED', 'SMTP hostname resolved to no addresses');
  }
  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new UnsafeSmtpTargetError('SMTP_BLOCKED_IP', 'SMTP hostname resolved to a disallowed internal address');
    }
  }
  return { host: trimmed, resolvedAddresses: records.map((r) => r.address) };
}
