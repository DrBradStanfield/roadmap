// ChatGPT blocked a long receipt as an opaque payload.
// Nothing in a step is secret. Only its integrity matters.
import crypto from 'node:crypto';
import { sealKeys } from './mcp-config.server';
import { deriveKey, hash, type SealAudience } from './mcp-seal.server';
import { RECEIPT_LIFETIME_SECONDS } from '../../packages/health-core/src/mcp-tool-contract';

export type StepKind = 'import' | 'proposal';

// An import commit can replace a held value. Both kinds share the same pause.
export const PERMANENT_WRITE_PAUSE_SECONDS = 10;

// `macHex` counts lowercase hex characters.
export const STEP_WINDOWS: Record<StepKind, { nbfSeconds: number; ttlSeconds: number; macHex: number }> = {
  import: { nbfSeconds: PERMANENT_WRITE_PAUSE_SECONDS, ttlSeconds: RECEIPT_LIFETIME_SECONDS, macHex: 32 },
  proposal: { nbfSeconds: PERMANENT_WRITE_PAUSE_SECONDS, ttlSeconds: 15 * 60, macHex: 20 },
};

// Sign when the receipt is handed back, however long the call took.
export function clockFrom(now: string): () => number {
  const startedMs = performance.now();
  return () => Date.parse(now) + performance.now() - startedMs;
}

export function earlyRefusal(notBefore: string, nowMs: number): string {
  const left = Math.max(1, Math.ceil((Date.parse(notBefore) - nowMs) / 1000));
  return `That confirm receipt is not valid yet: it can be used in ${left} second${left === 1 ? '' : 's'} (from ${notBefore}), after the user has answered. Do not retry before then; end your turn. Nothing was written.`;
}

const MAC_SHAPE = Object.fromEntries(
  Object.entries(STEP_WINDOWS).map(([kind, { macHex }]) => [kind, new RegExp(`^[0-9a-f]{${macHex}}$`)]),
) as Record<StepKind, RegExp>;

const STEP_SKEW_SECONDS = 60;

// Only a lowercase UUID may name a pending file.
// This layer must not load the Shopify session store through `route-helpers`.
const uuidParts = '([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})';
export const UUID = new RegExp(`^${uuidParts}$`);
export const PROPOSAL = new RegExp(`^${uuidParts}[.]([A-Za-z0-9_-]{24})$`);

// Keep the HKDF info distinct from every `typeKey` info so a step key cannot be a blob key.
export function stepKey(key: Buffer, kind: StepKind): Buffer {
  return deriveKey(key, `mcp/${kind}-step/v1`);
}

function stepMac(key: Buffer, kind: StepKind, issued: number, fields: readonly string[], conn: string, audience: SealAudience): string {
  const input = [kind, String(issued), ...fields, conn, hash(audience.clientId), hash(audience.resource)].join('\n');
  return crypto.createHmac('sha256', stepKey(key, kind)).update(input, 'utf8').digest('hex').slice(0, STEP_WINDOWS[kind].macHex);
}

const notBeforeOf = (kind: StepKind, issued: number): string => new Date((issued + STEP_WINDOWS[kind].nbfSeconds) * 1000).toISOString();

// Round epoch seconds up so the pause never starts before signing.
const issuedAt = (nowMs: number): number => Math.ceil(nowMs / 1000);

function signingKey(): Buffer {
  const [key] = sealKeys();
  if (!key) throw new Error('MCP_SEAL_KEYS is not configured');
  return key;
}

export function signStep(kind: StepKind, fields: readonly string[], conn: string, audience: SealAudience, nowMs: number, key = signingKey()): { mac: string; issued: number; notBefore: string } {
  const issued = issuedAt(nowMs);
  return { mac: stepMac(key, kind, issued, fields, conn, audience), issued, notBefore: notBeforeOf(kind, issued) };
}

export type OpenedStep = { status: 'invalid' } | { status: 'ok' | 'early' | 'expired'; notBefore: string };

// Check the MAC before the window. Compare exact lowercase hex without decoding.
export function openStep(kind: StepKind, fields: readonly string[], conn: string, mac: string, issued: number, audience: SealAudience, nowMs: number, tag?: string): OpenedStep & { matchesErase?: (identity: string) => boolean } {
  if (!MAC_SHAPE[kind].test(mac)) return { status: 'invalid' };
  const received = Buffer.from(mac, 'latin1');
  let matched: Buffer | undefined;
  for (const key of sealKeys()) {
    if (crypto.timingSafeEqual(Buffer.from(stepMac(key, kind, issued, fields, conn, audience), 'latin1'), received)) matched = key;
  }
  if (!matched) return { status: 'invalid' };
  const { nbfSeconds, ttlSeconds } = STEP_WINDOWS[kind];
  if (issued * 1000 > nowMs + STEP_SKEW_SECONDS * 1000) return { status: 'invalid' };
  const notBefore = notBeforeOf(kind, issued);
  if (nowMs > (issued + ttlSeconds) * 1000) return { status: 'expired', notBefore };
  if (nowMs < (issued + nbfSeconds) * 1000) return { status: 'early', notBefore };
  if (!tag) return { status: 'ok', notBefore };
  const key = matched;
  return { status: 'ok', notBefore, matchesErase: (identity) => eraseTag(key, conn, identity) === tag };
}

function eraseTag(key: Buffer, conn: string, identity: string): string {
  return crypto.createHmac('sha256', stepKey(key, 'proposal')).update(JSON.stringify([conn, identity])).digest('base64url').slice(0, 24);
}

// `iiiiiiii-jjjj-mmmm-mmmm-mmmmmmmmmmmm.tag` holds 32 bits of epoch seconds,
// 16 random bits, 80 bits of MAC and a keyed digest of the connection and erase identity.
export function issueProposal(subject: string, conn: string, audience: SealAudience, nowMs: number, identity = ''): { receipt: string; notBefore: string } {
  const i = issuedAt(nowMs).toString(16).padStart(8, '0');
  const j = crypto.randomBytes(2).toString('hex');
  const key = signingKey();
  const tag = eraseTag(key, conn, identity);
  const { mac, notBefore } = signStep('proposal', [i + j, subject, tag], conn, audience, nowMs, key);
  return { receipt: `${i}-${j}-${mac.slice(0, 4)}-${mac.slice(4, 8)}-${mac.slice(8)}.${tag}`, notBefore };
}

// The MAC covers `i` and `j` verbatim, never a re-encoding.
export function openProposal(receipt: string, subject: string, conn: string, audience: SealAudience, nowMs: number): ReturnType<typeof openStep> {
  const parts = PROPOSAL.exec(receipt);
  if (!parts) return { status: 'invalid' };
  const [, i, j, m1, m2, m3, tag] = parts;
  return openStep('proposal', [i + j, subject, tag], conn, m1 + m2 + m3, parseInt(i, 16), audience, nowMs, tag);
}

export const SPENT_RECEIPT = 'This call wrote nothing, but an earlier one may have. Read the record before you propose it again.';
