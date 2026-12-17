/**
 * A step: the second call of a two-call tool carries its receipt back (US-35
 * AC7, US-36 AC9). Nothing in a step is secret; only its integrity matters,
 * so it is an HMAC, not a sealed blob. A 400-character blob read to ChatGPT as
 * an "opaque or disguised payload" and blocked the confirm (2026-10-07). So
 * an import uses its pending file's UUID, with the MAC in that file.
 * A proposal carries its issue time and MAC in a UUID. A keyed digest follows the UUID.
 */
import crypto from 'node:crypto';
import { sealKeys } from './mcp-config.server';
import { deriveKey, hash, type SealAudience } from './mcp-seal.server';
import { RECEIPT_LIFETIME_SECONDS } from '../../packages/health-core/src/mcp-tool-contract';

export type StepKind = 'import' | 'proposal';

/**
 * The pause before any permanent write: a correction, a profile change, a
 * feedback issue, or an import commit, which can replace a held value (US-35
 * AC19). One number, so the two kinds cannot drift apart.
 */
export const PERMANENT_WRITE_PAUSE_SECONDS = 10;

/**
 * One table: issue and verify both read it. `macHex` is the MAC's length in
 * lowercase hex: 128 bits in an import's pending file, 80 in a proposal receipt.
 */
export const STEP_WINDOWS: Record<StepKind, { nbfSeconds: number; ttlSeconds: number; macHex: number }> = {
  import: { nbfSeconds: PERMANENT_WRITE_PAUSE_SECONDS, ttlSeconds: RECEIPT_LIFETIME_SECONDS, macHex: 32 },
  proposal: { nbfSeconds: PERMANENT_WRITE_PAUSE_SECONDS, ttlSeconds: 15 * 60, macHex: 20 },
};

/**
 * The clock a step is signed by: the request's `now`, moved on by the real
 * time since this was made (monotonic, `performance.now`), so an issue time
 * is the moment the receipt is handed back, however long the call's work
 * took (US-35 AC19).
 */
export function clockFrom(now: string): () => number {
  const startedMs = performance.now();
  return () => Date.parse(now) + performance.now() - startedMs;
}

/** The one refusal for a step used inside its pause, whichever kind: the whole seconds left at `nowMs`, rounded up (US-36 AC14). */
export function earlyRefusal(notBefore: string, nowMs: number): string {
  const left = Math.max(1, Math.ceil((Date.parse(notBefore) - nowMs) / 1000));
  return `That confirm receipt is not valid yet: it can be used in ${left} second${left === 1 ? '' : 's'} (from ${notBefore}), after the user has answered. Do not retry before then; end your turn. Nothing was written.`;
}

/** Each kind's MAC exactly as it must arrive, built once from `macHex`. */
const MAC_SHAPE = Object.fromEntries(
  Object.entries(STEP_WINDOWS).map(([kind, { macHex }]) => [kind, new RegExp(`^[0-9a-f]{${macHex}}$`)]),
) as Record<StepKind, RegExp>;

/** How far ahead of our clock an issue time may sit (another machine's clock) and still be ours. */
const STEP_SKEW_SECONDS = 60;

/**
 * A lowercase UUID and nothing else: an import receipt (a `crypto.randomUUID()`,
 * the only id that may name a pending file) and the first 36 characters of a proposal receipt both have
 * this shape. The groups are a proposal's parts. (`route-helpers`'
 * `isValidUuid` sits behind the Shopify session store, which this layer must
 * not load.)
 */
const uuidParts = '([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})';
export const UUID = new RegExp(`^${uuidParts}$`);
export const PROPOSAL = new RegExp(`^${uuidParts}[.]([A-Za-z0-9_-]{24})$`);

/**
 * HKDF-SHA256 per step kind. The info `mcp/<kind>-step/v1` is distinct from
 * every `typeKey` info, so a step key can never be a blob key. Exported for
 * the test that pins that.
 */
export function stepKey(key: Buffer, kind: StepKind): Buffer {
  return deriveKey(key, `mcp/${kind}-step/v1`);
}

/** The MAC under one key: the kind, the issue time, the caller's fields, the connection, then the client and resource hashes, one per line. */
function stepMac(key: Buffer, kind: StepKind, issued: number, fields: readonly string[], conn: string, audience: SealAudience): string {
  const input = [kind, String(issued), ...fields, conn, hash(audience.clientId), hash(audience.resource)].join('\n');
  return crypto.createHmac('sha256', stepKey(key, kind)).update(input, 'utf8').digest('hex').slice(0, STEP_WINDOWS[kind].macHex);
}

/** When a step issued at `issued` (epoch seconds) may first be used. */
const notBeforeOf = (kind: StepKind, issued: number): string => new Date((issued + STEP_WINDOWS[kind].nbfSeconds) * 1000).toISOString();

/**
 * A step's issue time: whole epoch seconds, rounded UP, so the pause counted
 * from it never starts before the true signing time (US-35 AC19).
 */
const issuedAt = (nowMs: number): number => Math.ceil(nowMs / 1000);

function signingKey(): Buffer {
  const [key] = sealKeys();
  if (!key) throw new Error('MCP_SEAL_KEYS is not configured');
  return key;
}

/** Sign at `nowMs` with the newest key. */
export function signStep(kind: StepKind, fields: readonly string[], conn: string, audience: SealAudience, nowMs: number, key = signingKey()): { mac: string; issued: number; notBefore: string } {
  const issued = issuedAt(nowMs);
  return { mac: stepMac(key, kind, issued, fields, conn, audience), issued, notBefore: notBeforeOf(kind, issued) };
}

/** A step checked: `invalid` (not ours, or not for these inputs), or ours with its window's verdict and the moment it may first be used. */
export type OpenedStep = { status: 'invalid' } | { status: 'ok' | 'early' | 'expired'; notBefore: string };

/**
 * The MAC, then the window, in that order. `mac` must be exactly the kind's
 * length of lowercase hex, and it is compared as those characters, with
 * `timingSafeEqual`: nothing is decoded. Every configured key is tried; a key
 * since removed opens nothing. An issue time more than a minute in the future
 * is not a time we issued; inside that minute it is clock skew, which the
 * pause covers: such a step is early.
 */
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

/** Keyed digest of the connection and erase identity. */
function eraseTag(key: Buffer, conn: string, identity: string): string {
  return crypto.createHmac('sha256', stepKey(key, 'proposal')).update(JSON.stringify([conn, identity])).digest('base64url').slice(0, 24);
}

/**
 * Mint a confirm receipt for `subject` (the call's identity) on connection
 * `conn`: `iiiiiiii-jjjj-mmmm-mmmm-mmmmmmmmmmmm.tag`. `i` is the
 * issue time in epoch seconds (32 bits, good until 2106), `j` 16 random bits,
 * `m` 80 bits of MAC over `i` and `j` as written, the call, erase and connection.
 */
export function issueProposal(subject: string, conn: string, audience: SealAudience, nowMs: number, identity = ''): { receipt: string; notBefore: string } {
  const i = issuedAt(nowMs).toString(16).padStart(8, '0');
  const j = crypto.randomBytes(2).toString('hex');
  const key = signingKey();
  const tag = eraseTag(key, conn, identity);
  const { mac, notBefore } = signStep('proposal', [i + j, subject, tag], conn, audience, nowMs, key);
  return { receipt: `${i}-${j}-${mac.slice(0, 4)}-${mac.slice(4, 8)}-${mac.slice(8)}.${tag}`, notBefore };
}

/**
 * Check a confirm receipt against the call it claims to confirm. Anything
 * outside the proposal shape is refused before any work. The MAC covers the
 * exact characters received (`i` and `j` verbatim, never a re-encoding).
 */
export function openProposal(receipt: string, subject: string, conn: string, audience: SealAudience, nowMs: number): ReturnType<typeof openStep> {
  const parts = PROPOSAL.exec(receipt);
  if (!parts) return { status: 'invalid' };
  const [, i, j, m1, m2, m3, tag] = parts;
  return openStep('proposal', [i + j, subject, tag], conn, m1 + m2 + m3, parseInt(i, 16), audience, nowMs, tag);
}
