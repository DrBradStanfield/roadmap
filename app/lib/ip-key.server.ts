// Never use a raw address as a limiter key.
import { isIP } from 'node:net';
import { parseIpv6 } from './ip-groups.server';
import { getClientIp } from './local-first-route.server';

declare const ipKeyBrand: unique symbol;
export type IpKey = string & { readonly [ipKeyBrand]: true };
export type PlainKey = string & { readonly [ipKeyBrand]?: never };

// Every spelling of one address must share a key. Unreadable addresses share one limited bucket.
// Never use new URL here. It rewrites dotted IPv4-mapped IPv6 to hex.
export function ipBucket(raw: string | undefined): IpKey {
  let ip = (raw ?? '').trim();
  if (ip.length > 64) return UNKNOWN_IP;
  const hostPort = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(ip) ?? /^(\d+\.\d+\.\d+\.\d+):(\d{1,5})$/.exec(ip);
  if (hostPort && Number(hostPort[2] ?? 0) > 65535) return UNKNOWN_IP;
  if (hostPort) ip = hostPort[1];
  const zone = ip.indexOf('%');
  if (zone >= 0 && isIP(ip.slice(0, zone)) === 6) ip = ip.slice(0, zone);
  const family = isIP(ip);
  if (family === 4) return (hostPort?.[0].startsWith('[') ? UNKNOWN_IP : ip) as IpKey;
  const g = family === 6 ? parseIpv6(ip) : null;
  if (!g) return UNKNOWN_IP;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.') as IpKey;
  }
  return (g.slice(0, 4).map((x) => x.toString(16)).join(':') + '::/64') as IpKey;
}

const UNKNOWN_IP = 'unknown' as IpKey;

export const clientKey = (request: Request, trust: 'fly' | 'shopify'): IpKey => ipBucket(getClientIp(request, trust));

// Use when a key must not sit in memory as an address.
// The hash must never end in /64. That suffix marks an IPv6 bucket.
export const hashedKey = (key: IpKey, hash: (value: string) => string): IpKey => {
  const kind = ipKeyKind(key);
  return kind === 'unknown' ? key : (hash(key) + (kind === 'v6-bucket' ? '/64' : '')) as IpKey;
};

export const scopedKey = (scope: string, key: IpKey): IpKey => `${scope}|${key}` as IpKey;

export type IpKeyKind = 'v4' | 'v6-bucket' | 'unknown';
export function ipKeyKind(key: IpKey): IpKeyKind {
  const bare = key.slice(key.lastIndexOf('|') + 1);
  return bare === UNKNOWN_IP ? 'unknown' : bare.endsWith('/64') ? 'v6-bucket' : 'v4';
}

// An IPv6 /64 can hold many unrelated people behind carrier or relay egress.
export const perKindLimit = (limits: Record<IpKeyKind, number>) => (key: IpKey): number => limits[ipKeyKind(key)];
