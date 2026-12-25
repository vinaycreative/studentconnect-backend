import { lookup, resolveTxt } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request } from 'node:https';

export const ownershipRecordName = (hostname: string): string => `_studentconnect-verification.${hostname}`;

export async function hasTxtRecordAt(name: string, token: string, resolver = resolveTxt): Promise<boolean> {
  let records: string[][];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    records = await Promise.race([resolver(name), new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('DNS_TIMEOUT')), 3_000); })]);
  } catch { return false; } finally { if (timeout) clearTimeout(timeout); }
  return records.some((segments) => segments.join('') === token);
}

export const hasOwnershipTxtRecord = (hostname: string, token: string, resolver = resolveTxt): Promise<boolean> => hasTxtRecordAt(ownershipRecordName(hostname), token, resolver);

export function isPublicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const octets = address.split('.').map(Number);
  const a = octets[0] ?? 0;
  const b = octets[1] ?? 0;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 88 || b === 168)) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0));
}

export function isPublicIpv6(address: string): boolean {
  const normalized=address.toLowerCase().split('%')[0]??'';
  if(isIP(normalized)!==6||normalized==='::'||normalized==='::1')return false;
  if(normalized.startsWith('::ffff:'))return isPublicIpv4(normalized.slice(7));
  const first=parseInt(normalized.split(':')[0]||'0',16);
  if(first<0x2000||first>0x3fff)return false;
  const second=parseInt(normalized.split(':')[1]||'0',16);
  if(normalized.startsWith('2001:db8:')||normalized.startsWith('2002:')||(first===0x2001&&second<0x0200))return false;
  return true;
}

export async function httpsReady(hostname: string, resolver = lookup): Promise<boolean> {
  let addresses: { address: string; family: number }[];
  try { addresses = await resolver(hostname, { all: true, verbatim: true }); } catch { return false; }
  const pinnedAddress = addresses.find((entry) => entry.family===4?isPublicIpv4(entry.address):isPublicIpv6(entry.address));
  if (!pinnedAddress) return false;

  return new Promise((resolve) => {
    const req = request({
      hostname,
      port: 443,
      method: 'HEAD',
      path: '/',
      timeout: 4_000,
      servername: hostname,
      rejectUnauthorized: true,
      lookup: (_hostname, _options, callback) => callback(null, pinnedAddress.address, pinnedAddress.family),
    }, (response) => {
      response.resume();
      resolve(response.statusCode !== undefined && (response.statusCode < 300 || response.statusCode >= 400));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end();
  });
}
