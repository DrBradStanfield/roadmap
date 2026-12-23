// Access and refresh blobs hold provider refresh tokens. Never log URLs or tokens.
// A leaked key opens even expired blobs sealed with it. Rotate without overlap.
import * as z from '../../packages/health-core/src/zod-classic';
import crypto from 'node:crypto';
import { resourceUrl, sealKeys } from './mcp-config.server';
import { isProvider, type McpProvider } from './mcp-providers.server';
import { GEMINI_CLIENT_ID, geminiEnabled } from './mcp-gemini.server';

export type BlobType = 'state' | 'code' | 'access' | 'refresh';

// Padding hides exact credential length, which can give away the provider.
const BUCKETS = [256, 512, 1024, 2048, 4096];

// Keep the blob type in the HKDF context. Header checks can mask a missing type.
export function typeKey(key: Buffer, typ: BlobType): Buffer {
  return deriveKey(key, `mcp/${typ}/v1`);
}

export function deriveKey(key: Buffer, info: string): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), info, 32));
}

export function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

export function sha256Hex(bytes: Uint8Array | string): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function hash(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

/** Public key id carried in the cleartext header. */
function fingerprint(key: Buffer): string {
  return crypto.createHash('sha256').update(key).digest('base64url').slice(0, 11);
}

// Public header fields are key fingerprint k, type t, client id hash c and resource hash r.
// Authenticate it as AAD to bind the blob to one client and audience.
interface SealHeader {
  k: string;
  t: BlobType;
  c: string;
  r: string;
}

function padToBucket(plaintext: Buffer): Buffer {
  const framed = Buffer.concat([Buffer.alloc(4), plaintext]);
  framed.writeUInt32BE(plaintext.length, 0);
  const size = BUCKETS.find((bucket) => bucket >= framed.length);
  if (!size) throw new Error('Sealed payload is too large');
  return Buffer.concat([framed, Buffer.alloc(size - framed.length)]);
}

function unpad(padded: Buffer): Buffer {
  const length = padded.readUInt32BE(0);
  if (length > padded.length - 4) throw new Error('Sealed payload is malformed');
  return padded.subarray(4, 4 + length);
}

export interface SealAudience {
  clientId: string;
  resource: string;
}

export function audienceFor(clientId: string): SealAudience {
  return { clientId, resource: resourceUrl() };
}

export function seal(typ: BlobType, payload: unknown, audience: SealAudience): string {
  const keys = sealKeys();
  if (keys.length === 0) throw new Error('MCP_SEAL_KEYS is not configured');
  const header: SealHeader = { k: fingerprint(keys[0]), t: typ, c: hash(audience.clientId), r: hash(audience.resource) };
  const aad = Buffer.from(JSON.stringify(header), 'utf8');
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', typeKey(keys[0], typ), nonce, { authTagLength: 16 });
  cipher.setAAD(aad);
  const body = Buffer.concat([
    cipher.update(padToBucket(Buffer.from(JSON.stringify(payload), 'utf8'))),
    cipher.final(),
  ]);
  return `${b64url(aad)}.${b64url(Buffer.concat([nonce, body, cipher.getAuthTag()]))}`;
}

// Return null without revealing which check failed.
// Rotation must also check expiry under the database lock.
export function unseal<T>(typ: BlobType, token: string, audience: SealAudience, nowMs = Date.now()): T | null {
  const [headerPart, bodyPart, ...rest] = token.split('.');
  if (!headerPart || !bodyPart || rest.length > 0) return null;
  let header: SealHeader | null;
  let aad: Buffer;
  try {
    aad = Buffer.from(headerPart, 'base64url');
    header = JSON.parse(aad.toString('utf8')) as SealHeader | null;
  } catch {
    return null;
  }
  if (header?.t !== typ) return null;
  if (header.c !== hash(audience.clientId) || header.r !== hash(audience.resource)) return null;
  const key = sealKeys().find((candidate) => fingerprint(candidate) === header.k);
  if (!key) return null;

  const raw = Buffer.from(bodyPart, 'base64url');
  if (raw.length < 12 + 16) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', typeKey(key, typ), raw.subarray(0, 12), {
      authTagLength: 16,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const padded = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
    const payload = JSON.parse(unpad(padded).toString('utf8')) as T & { exp?: number };
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= nowMs) return null;
    return payload;
  } catch {
    return null;
  }
}

// Dropbox echoes one opaque state and bearer tokens arrive alone, so carry the client id.
// Treat the prefix as untrusted. Compare any independent client_id. A stolen bearer still works.
export function packSealed(typ: BlobType, clientId: string, payload: unknown): string {
  const sealed = seal(typ, payload, audienceFor(clientId));
  return `${b64url(Buffer.from(clientId, 'utf8'))}~${sealed}`;
}

// Code ids are UUIDs, upgraded grants use a 64-hex HMAC, and legacy tokens omit chain and generation.
const chainId = z.union([z.string().uuid(), z.string().regex(/^[0-9a-f]{64}$/)]);
const legacy = z.object({ chain: z.undefined().optional(), generation: z.undefined().optional() });
const accessFields = legacy.extend({ chain: chainId.optional() });
const refreshFields = z.union([legacy, z.object({
  chain: chainId,
  generation: z.number().int().positive().lt(Number.MAX_SAFE_INTEGER),
  exp: z.number().int().positive(),
})]);

export function unpackSealed<T extends { clientId: string }>(
  typ: BlobType,
  token: string,
  nowMs = Date.now(),
): T | null {
  const at = token.indexOf('~');
  if (at <= 0 || token.length > 16384) return null;
  let clientId: string;
  try {
    clientId = Buffer.from(token.slice(0, at), 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const payload = unseal<T & { provider?: unknown }>(typ, token.slice(at + 1), audienceFor(clientId), nowMs);
  if (!payload || payload.clientId !== clientId) return null;
  if (typ === 'refresh' && !refreshFields.safeParse(payload).success) return null;
  if (typ === 'access' && !accessFields.safeParse(payload).success) return null;
  if (clientId === GEMINI_CLIENT_ID && !geminiEnabled()) return null;
  // Vendor-held blobs without a provider cannot be migrated server-side.
  // They are all Dropbox. Apply the default when unpacking.
  if (!isProvider(payload.provider)) (payload as { provider: McpProvider }).provider = 'dropbox';
  return payload;
}
