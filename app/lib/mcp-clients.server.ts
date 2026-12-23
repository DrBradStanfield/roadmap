// Nothing here may log a URL. Log only allow-listed words and lengths.
import crypto from 'node:crypto';
import { sameBytes } from './crypto-compare.server';
import dns from 'node:dns';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { pipeline, type Transform } from 'node:stream';
import zlib from 'node:zlib';
import type { McpOAuthDetail } from '../../packages/health-core/src/product-events';
import { clientHmacKey } from './mcp-config.server';
import { GEMINI_CLIENT_ID, geminiEnabled, registerGemini } from './mcp-gemini.server';
export { registrationRefused } from './mcp-gemini.server';
import { b64url } from './mcp-seal.server';
import { readCapped } from './capped-body.server';
import { parseIpv6 } from './ip-groups.server';

// A DCR client's name is attacker-chosen text. Only pinned clients get counter labels.
export const MCP_CLIENT_LABELS = ['claude', 'claude_code', 'chatgpt', 'codex', 'gemini', 'other'] as const;

export type McpClientLabel = (typeof MCP_CLIENT_LABELS)[number];

export interface McpClient {
  clientId: string;
  name: string;
  readonly redirectUris: readonly string[];
}

interface KnownClient extends McpClient {
  label: McpClientLabel;
}

// Client metadata can claim any redirect. Only approved targets may receive a code.
// Loopback redirects grant no CORS access and still require the PKCE verifier to redeem the code.
export const ALLOWED_REDIRECTS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://chatgpt.com/backend-api/aip/connectors/links/oauth/callback',
];

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// Allow HTTP only on exact loopback hosts. `localhost.evil.test` is public.
// Userinfo and fragments can make one URL read as another.
function parseLoopback(uri: string): URL | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:') return null;
  if (url.username || url.password || url.hash) return null;
  return LOOPBACK_HOSTS.has(url.hostname) ? url : null;
}

export function isLoopbackRedirect(uri: string): boolean {
  return parseLoopback(uri) !== null;
}

// RFC 8252 §7.3 allows only the port to differ. The client cannot know it until it binds.
export function redirectMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  const a = parseLoopback(registered);
  const b = parseLoopback(requested);
  if (!a || !b) return false;
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

export function isAllowedRedirect(uri: string): boolean {
  return ALLOWED_REDIRECTS.includes(uri) || isLoopbackRedirect(uri);
}

export function redirectMiss(registered: readonly string[], requested: string): McpOAuthDetail<'redirect-uri'> {
  if (!requested) return 'missing';
  const host = (uri: string) => URL.canParse(uri) ? new URL(uri).hostname : null;
  const asked = host(requested);
  const sameHost = registered.filter((r) => host(r) === asked);
  if (!asked || !sameHost.length) return 'unknown-host';
  // A wrong scheme on a registered loopback host still counts as a loopback miss.
  return sameHost.some(isLoopbackRedirect) ? 'loopback-other-path' : 'known-host-other-path';
}

// Cloudflare challenges datacenter fetches of Claude and Claude Code metadata.
// A pinned vendor cannot use an allowed redirect omitted from its pin.
export const KNOWN_CLIENTS: ReadonlyMap<string, Readonly<KnownClient>> = new Map([
  [
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    {
      clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      name: 'Claude',
      label: 'claude',
      redirectUris: Object.freeze(['https://claude.ai/api/mcp/auth_callback']),
    },
  ],
  [
    'https://claude.ai/oauth/claude-code-client-metadata',
    {
      clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
      name: 'Claude Code',
      label: 'claude_code',
      redirectUris: Object.freeze(['http://localhost/callback', 'http://127.0.0.1/callback']),
    },
  ],
  [
    'https://chatgpt.com/oauth/client.json',
    {
      clientId: 'https://chatgpt.com/oauth/client.json',
      name: 'ChatGPT',
      label: 'chatgpt',
      // OpenAI publishes only the first callback. The Connectors links flow uses the second.
      redirectUris: Object.freeze([
        'https://chatgpt.com/connector_platform_oauth_redirect',
        'https://chatgpt.com/backend-api/aip/connectors/links/oauth/callback',
      ]),
    },
  ],
  [
    'https://chatgpt.com/oauth/codex/client.json',
    {
      clientId: 'https://chatgpt.com/oauth/codex/client.json',
      name: 'Codex',
      label: 'codex',
      redirectUris: Object.freeze(['http://127.0.0.1/callback', 'http://localhost/callback']),
    },
  ],
  // Gemini redirects are per user, checked by `isGeminiRedirect`.
  [GEMINI_CLIENT_ID, { clientId: GEMINI_CLIENT_ID, name: 'Gemini', label: 'gemini', redirectUris: Object.freeze([]) }],
]);

interface ClientMetadata {
  client_name: string;
  redirect_uris: string[];
}

// Keep these fields in this order so the id is stable.
function canonicalMetadata(input: unknown): ClientMetadata | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const uris = Array.isArray(raw.redirect_uris) ? raw.redirect_uris : [];
  const redirect_uris = uris.filter((u): u is string => typeof u === 'string' && u.length <= 512).slice(0, 5);
  if (redirect_uris.length === 0) return null;
  if (!redirect_uris.every(isAllowedRedirect)) return null;
  const name = typeof raw.client_name === 'string' ? raw.client_name.slice(0, 120) : 'An AI assistant';
  return { client_name: name, redirect_uris };
}

export function registerClient(input: unknown): McpClient | null {
  const gemini = registerGemini(input);
  if (gemini) return gemini === 'refused' ? null : gemini;
  const metadata = canonicalMetadata(input);
  if (!metadata) return null;
  const body = Buffer.from(JSON.stringify(metadata), 'utf8');
  const tag = crypto.createHmac('sha256', clientHmacKey()).update(body).digest();
  return {
    clientId: `c.${b64url(body)}.${b64url(tag)}`,
    name: metadata.client_name,
    redirectUris: metadata.redirect_uris,
  };
}

function verifySelfContainedClient(clientId: string): McpClient | null {
  const [prefix, bodyPart, tagPart, ...rest] = clientId.split('.');
  if (prefix !== 'c' || !bodyPart || !tagPart || rest.length > 0) return null;
  let body: Buffer;
  let tag: Buffer;
  try {
    body = Buffer.from(bodyPart, 'base64url');
    tag = Buffer.from(tagPart, 'base64url');
  } catch {
    return null;
  }
  const expected = crypto.createHmac('sha256', clientHmacKey()).update(body).digest();
  if (!sameBytes(tag, expected)) return null;
  const metadata = canonicalMetadata(JSON.parse(body.toString('utf8')) as unknown);
  if (!metadata) return null;
  return { clientId, name: metadata.client_name, redirectUris: metadata.redirect_uris };
}


const cimdCache = new Map<string, { client: McpClient; until: number }>();
const CIMD_CACHE_MAX = 256;
const CIMD_MAX_TTL_MS = 60 * 60 * 1000;

// Caller-chosen URLs risk SSRF. Every address must be public at socket lookup.
// A second resolution would allow DNS rebinding. Node skips lookup for IP literals.
const lookupPublic: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, records) => {
    if (err) return callback(err, '');
    if (records.length === 0) return callback(new Error('unresolvable'), '');
    if (!records.every(({ address, family }) => isPublicAddress(address, family))) {
      return callback(new Error('non-public address'), '');
    }
    if (options.all) return callback(null, records);
    callback(null, records[0].address, records[0].family);
  });
};

// Node caches TLS sessions by server name. An attacker's ticket could reach an internal address.
// Disable session caching and keep-alive.
const CIMD_AGENT = new https.Agent({ maxCachedSessions: 0 });

// WHATWG fetch bad ports plus port 0.
const BAD_PORTS = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109,
  110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530,
  531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045,
  4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
].map(String));

// Allow only one coding. A Map keeps inherited keys from becoming decoders.
const DECODERS = new Map<string, (() => Transform) | null>([
  ['', null], ['identity', null], ['gzip', zlib.createGunzip], ['x-gzip', zlib.createGunzip],
  ['deflate', zlib.createInflate], ['br', zlib.createBrotliDecompress],
]);

export function isPublicAddress(address: string, family: number): boolean {
  // Reject spellings Node cannot parse as this family.
  if (isIP(address) !== family) return false;
  if (family === 4) {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false; // link-local, and Fly's metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF protocol assignments, TEST-NET-1
    if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay anycast
    if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
    if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
    if (a >= 224) return false; // multicast + reserved, 240.0.0.0/4 included
    return true;
  }
  if (family === 6) return isPublicIpv6(address);
  return false;
}

function isPublicIpv4(address: string): boolean {
  return isPublicAddress(address, 4);
}

function isPublicIpv6(address: string): boolean {
  const groups = parseIpv6(address);
  if (!groups) return false;
  const lastIpv4 = [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
  // Well-known NAT64 (64:ff9b::/96) carries IPv4. Refuse the rest of 64:ff9b::/32.
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
    return groups.slice(2, 6).every((group) => group === 0) && isPublicIpv4(lastIpv4);
  }
  // IPv4-mapped and IPv4-compatible addresses must pass the embedded IPv4 check.
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (mapped || groups.slice(0, 6).every((group) => group === 0)) return isPublicIpv4(lastIpv4);
  // Only global unicast (2000::/3) remains eligible, excluding special blocks inside it.
  if ((groups[0] & 0xe000) !== 0x2000) return false;
  if (groups[0] === 0x2001 && groups[1] < 0x0200) return false; // 2001::/23: Teredo, benchmarking, ORCHID
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return false; // documentation
  if (groups[0] === 0x2002) return false; // 6to4
  if (groups[0] === 0x3fff && groups[1] < 0x1000) return false; // documentation, 3fff::/20
  return true;
}

async function fetchClientMetadata(clientId: string, nowMs: number, miss: ClientMiss): Promise<McpClient | null> {
  const cached = cimdCache.get(clientId);
  if (cached && cached.until > nowMs) return cached.client;
  const refuse = (detail: ClientMiss['detail']) => {
    miss.detail = detail;
    return null;
  };

  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return refuse('cimd-refused-url');
  }
  // `node:https` would send userinfo as an Authorization header.
  if (url.protocol !== 'https:' || url.username || url.password || BAD_PORTS.has(url.port)) return refuse('cimd-refused-url');
  const literal = url.hostname.replace(/^\[(.*)\]$/, '$1');
  if (isIP(literal) && !isPublicAddress(literal, isIP(literal))) return refuse('cimd-refused-url');

  const fetched = await getCimdDocument(url).catch(() => null);
  if (!fetched) return refuse('cimd-fetch-failed');
  const { text, cacheControl } = fetched;
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return refuse('cimd-invalid');
  }
  // The document must claim the URL we fetched or a client could inherit someone else's identity.
  if (doc?.client_id !== clientId) return refuse('cimd-invalid');
  const metadata = canonicalMetadata(doc);
  if (!metadata) return refuse(Array.isArray(doc.redirect_uris) && doc.redirect_uris.length ? 'cimd-redirect-refused' : 'cimd-invalid');

  const client: McpClient = { clientId, name: metadata.client_name, redirectUris: metadata.redirect_uris };
  const ttl = Math.min(cacheTtlMs(cacheControl), CIMD_MAX_TTL_MS);
  if (cimdCache.size >= CIMD_CACHE_MAX) cimdCache.delete(cimdCache.keys().next().value as string);
  cimdCache.set(clientId, { client, until: nowMs + ttl });
  return client;
}

// Never follow redirects. The deadline must cover decoding too.
// Cap decoded bytes so a decompression bomb stops at 64 KB.
function getCimdDocument(url: URL): Promise<{ text: string; cacheControl: string | null } | null> {
  return new Promise((resolve) => {
    const settle = (result: { text: string; cacheControl: string | null } | null) => {
      clearTimeout(deadline);
      req.destroy();
      resolve(result);
    };
    const req = https.request(url, {
      agent: CIMD_AGENT,
      lookup: lookupPublic,
      headers: { Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate, br', 'User-Agent': 'node' },
    }, (res) => {
      const status = res.statusCode ?? 0;
      const type = (res.headers['content-type'] ?? '').toLowerCase();
      const decode = DECODERS.get((res.headers['content-encoding'] ?? '').trim().toLowerCase());
      if (status < 200 || status > 299 || !type.startsWith('application/json') || decode === undefined
        || Number(res.headers['content-length'] ?? 0) > 65536) {
        res.destroy();
        return settle(null);
      }
      const cacheControl = res.headers['cache-control'] ?? null;
      const body = decode ? pipeline(res, decode(), () => {}) : res;
      readCapped(body, 65536).then((text) => settle({ text, cacheControl }), () => settle(null));
    });
    const deadline = setTimeout(() => settle(null), 5000);
    req.on('error', () => settle(null));
    req.end();
  });
}

function cacheTtlMs(header: string | null): number {
  const match = /max-age=(\d+)/.exec(header ?? '');
  return match ? Number(match[1]) * 1000 : 5 * 60 * 1000;
}

export async function resolveClient(clientId: string, nowMs = Date.now(), miss: ClientMiss = {}): Promise<McpClient | null> {
  miss.detail = 'malformed';
  if (!clientId || clientId.length > 4096) return null;
  if (clientId.startsWith('c.')) {
    miss.detail = 'dcr-invalid';
    return verifySelfContainedClient(clientId);
  }
  // Only exact ids get the pin. Lookalikes must go through the fetch checks.
  const known = KNOWN_CLIENTS.get(clientId);
  if (known) return clientId === GEMINI_CLIENT_ID && !geminiEnabled() ? null : known;
  if (clientId.startsWith('https://')) return fetchClientMetadata(clientId, nowMs, miss);
  return null;
}

// Record only the counter's word, never the client id.
export interface ClientMiss {
  detail?: McpOAuthDetail<'unknown-client'>;
}

export function resetCimdCache(): void {
  cimdCache.clear();
}
