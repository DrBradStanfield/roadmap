/**
 * What a sealed blob carries, what `/token` hands back, and the two counters
 * that bound abuse (US-32, design §2/§3/§4).
 *
 * NOTHING HERE MAY LOG A URL.
 */
import * as Sentry from '@sentry/react-router';
import { createQuotaCounter, createRateLimiter, DAY_MS } from './rate-limiter';
import type { IpKey, PlainKey } from './ip-key.server';
import { getClientIp } from './local-first-route.server';
import { claimSingleUse, releaseSingleUse, type ClaimOutcome } from './single-use-claims.server';
import { MCP_SCOPES, resetMcpWarnings } from './mcp-config.server';
import { resetCimdCache } from './mcp-clients.server';
import { resetGithubIssues } from './github-issues.server';
import { hash, packSealed, sha256Hex } from './mcp-seal.server';
import { boundedMap, isLive, sweepExpired } from './rate-limiter';
import { reviewerFailures, reviewerGeneration, reviewerRefreshToken } from './mcp-reviewer.server';
import type { McpProvider } from './mcp-providers.server';
import { IMPORT_LIMITS } from '../../packages/health-core/src/import-hints';

/**
 * The whole consent trip, not just the part after the button. `sealState` is
 * stamped at the authorize GET and `consentGiven` re-seals WITHOUT restamping,
 * so this covers reading the screen, pressing Connect, signing in at Dropbox or
 * Google, creating an account if you have none, clearing the provider's device
 * check, and coming back. Ten minutes was a race; overrunning it renders a 400
 * on our own domain with no way back to the assistant.
 *
 * Lengthening it costs nothing, and not for the reasons it looks like: the
 * authorize GET is unauthenticated and mints a fresh state on demand, so this
 * lifetime never bounded anyone who wanted one. What bounds the flow is the
 * `__Host-` cookie, the 32-byte provider nonce, PKCE, and the 60-second
 * single-use code. The blob itself carries no credential (see StatePayload).
 *
 * A wrong reviewer login (US-32 AC38) re-renders the page with fresh states,
 * which restamps this clock. Harmless: a state only ever mints a code for the
 * PKCE challenge it was sealed with, which belongs to the client that started.
 */
export const STATE_LIFETIME_SECONDS = 30 * 60;
export const CODE_LIFETIME_SECONDS = 60;
export const ACCESS_LIFETIME_SECONDS = 60 * 60;
export const REFRESH_LIFETIME_SECONDS = 90 * 24 * 60 * 60;
/**
 * Weighted write allowance (design §3, mitigation 4): N weighted writes per
 * connection per hour, per machine. A correction costs five adds — the
 * silent-falsification attack needs one correction per metric, so weighting
 * corrections is what actually bounds it, while a real session adds in batches
 * (a lab panel is ONE add of many rows) and corrects a handful of times.
 *
 * There is no lifetime pool. One was tried and removed: a sealed pool spent by
 * REFRESHING rather than by writing charged an honest client for refreshes it
 * had to make, so fifty refreshes and zero writes left a user permanently
 * unable to write; and because a replayed refresh blob mints a fresh access
 * blob from the same unchanged ciphertext, it bounded nobody. It was a lie in
 * one direction and a no-op in the other.
 */
export const WRITES_PER_HOUR = 60;
export const WRITE_COST = { add: 1, correct: 5 } as const;
const WRITE_WINDOW_MS = 60 * 60 * 1000;
/** Files one connection may send to the extraction model in a day, per machine (US-35 AC10) — the number the quota hint names. */
export const IMPORT_FILES_PER_DAY = IMPORT_LIMITS.filesPerDay;

export interface StatePayload {
  clientId: string;
  /** Chosen at the consent screen. Sealed, so the callback cannot be talked
   *  into finishing at a provider the user did not pick. */
  provider: McpProvider;
  redirectUri: string;
  codeChallenge: string;
  clientState: string;
  /** The value Dropbox echoes. Set at consent, held only in the cookie. */
  nonce: string;
  exp: number;
}

/**
 * What a code, access or refresh blob stands for. A real connection carries the
 * provider's refresh token, which never leaves a sealed blob. A reviewer grant
 * (US-32 AC38) carries the reviewer generation and an EMPTY token: the token
 * itself is a server secret, read only where a provider refresh needs it.
 */
export type Grant = { rt: string; rv?: undefined } | { rt: ''; rv: string };

export type CodePayload = Grant & {
  clientId: string;
  provider: McpProvider;
  redirectUri: string;
  codeChallenge: string;
  jti: string;
  exp: number;
};

export type Rotation = { chain: string; generation: number };

export type AccessPayload = Grant & {
  chain?: string;
  clientId: string;
  provider: McpProvider;
  exp: number;
};

export type RefreshPayload = AccessPayload & (Rotation | { chain?: undefined; generation?: undefined });

export function nowSeconds(nowMs: number): number {
  return Math.floor(nowMs / 1000);
}

/**
 * Mint the access/refresh pair a `/token` response carries.
 *
 * `refreshExp` carries the ORIGINAL refresh expiry through a refresh grant, so
 * the 90 days run from code redemption and not from the last refresh. Without it the
 * lifetime slides: a client that refreshes hourly never reaches an expiry, and
 * "90 days" bounds nothing. Omitted on the code grant, where the clock starts.
 *
 * Only the grant's own two fields are re-sealed, so a reviewer grant (US-32
 * AC38) stays the generation and never becomes a token.
 */
export function issueTokens(clientId: string, provider: McpProvider, from: Grant, nowMs: number, refreshExp?: number, rotation?: Rotation) {
  const grant: Grant = from.rv === undefined ? { rt: from.rt } : { rt: '', rv: from.rv };
  const access: AccessPayload = { clientId, provider, ...grant, chain: rotation?.chain, exp: nowSeconds(nowMs) + ACCESS_LIFETIME_SECONDS };
  const base = {
    clientId,
    provider,
    ...grant,
    exp: refreshExp ?? nowSeconds(nowMs) + REFRESH_LIFETIME_SECONDS,
  };
  const refresh: RefreshPayload = rotation ? { ...base, ...rotation } : base;
  return {
    access_token: packSealed('access', clientId, access),
    refresh_token: packSealed('refresh', clientId, refresh),
    token_type: 'Bearer',
    // Honest, because Claude refreshes proactively five minutes before this.
    expires_in: ACCESS_LIFETIME_SECONDS,
    scope: MCP_SCOPES.join(' '),
  };
}

// ---------------------------------------------------------------------------
// Best-effort in-memory state — counted, not free (design §2)
// ---------------------------------------------------------------------------

/**
 * Proposal receipts already confirmed on this machine (US-36 AC9): the fast
 * first check before the shared claim store in `claimProposal`. Keyed on the
 * whole receipt AND the connection hash, so a receipt seen elsewhere cannot
 * spend this connection's. Each key is held until the receipt's own lifetime
 * has passed since its claim. Bounded (US-52 AC16): room comes only from
 * expired keys; at the bound a new claim is not held here, and the shared
 * store alone decides it.
 */
const spentProposals = new Map<string, number>();
const untilOf = (until: number) => until;
const roomForProposal = boundedMap(spentProposals, untilOf, { name: 'mcp spent confirm receipts', oneUse: true });
sweepExpired(spentProposals, untilOf, 60_000);

export function warnUnavailable(feature: 'mcp_refresh' | 'mcp_import' | 'mcp_code' | 'mcp_confirm') {
  Sentry.captureMessage(feature + ': claim store unavailable', { level: 'warning', tags: { feature } });
}

// An import can start just before expiry. Keep its claim through the call
// and the difference between the machines' clocks.
export async function claimImport(receipt: string, conn: string, lifetimeMs: number) {
  const key = sha256Hex('import ' + conn + ' ' + receipt);
  let release = async () => false;
  const outcome = await claimSingleUse(key, 'mcp-import', lifetimeMs + 2 * 60_000, (createdAt) => {
    release = () => releaseSingleUse(key, 'mcp-import', createdAt);
  });
  if (outcome === 'unavailable') warnUnavailable('mcp_import');
  return outcome === 'claimed' ? release : outcome;
}

export async function claimCode(jti: string): Promise<ClaimOutcome> {
  const outcome = await claimSingleUse(sha256Hex('code ' + jti), 'mcp-code');
  if (outcome === 'unavailable') warnUnavailable('mcp_code');
  return outcome;
}

/**
 * A confirm receipt works once, across machines and restarts (US-36 AC9): this
 * machine's map first, then the shared store, keyed on the sha256 hex of the
 * connection hash and the receipt and nothing else. A store that cannot answer
 * fails closed, and this machine forgets the key before the refusal returns, so
 * a retry asks the store, which decides. A claim the store accepted stays here.
 */
export async function claimProposal(receipt: string, conn: string, lifetimeMs: number, nowMs = Date.now()): Promise<ClaimOutcome> {
  const key = `${conn} ${receipt}`;
  const until = spentProposals.get(key);
  if (until !== undefined && isLive(until, nowMs)) return 'spent';
  const held = roomForProposal(key, nowMs);
  if (held) spentProposals.set(key, nowMs + lifetimeMs);
  const outcome = await claimSingleUse(sha256Hex(key), 'mcp-confirm');
  if (outcome === 'unavailable') {
    if (held) spentProposals.delete(key);
    warnUnavailable('mcp_confirm');
  }
  return outcome;
}

/**
 * Writes already spent by one CONNECTION this hour, per machine. Keyed on the
 * hash of the provider refresh token, which is what a connection is: minting a
 * second access token over the same connection lands on the same counter, so
 * extra tokens buy no extra writes. Best-effort across Fly machines, so N machines multiply the allowance by N, and §4 says so.
 * Not size-bounded: its keys are authenticated connections, and evicting one would reset its allowance.
 */
const spentWrites = new Map<string, { used: number; at: number }>();

/**
 * The connection a sealed credential belongs to, named without naming it.
 * Every reviewer session shares one stated bucket (US-32 AC38): writes,
 * tool-call rate, import files, feedback dedup and confirm receipts.
 */
export function connectionKey(grant: Grant): string {
  return hash(grant.rv === undefined ? grant.rt : `reviewer:${grant.rv}`);
}

/** The provider refresh token a grant stands for: its own, or the reviewer's secret. */
export function grantRefreshToken(grant: Grant): string {
  return grant.rv === undefined ? grant.rt : reviewerRefreshToken();
}

/**
 * Is this grant still alive on our side? A real one always is (its expiry is
 * the seal's). A reviewer grant dies the moment its generation stops being the
 * current one: secrets unset, the token rotated, or the password changed.
 */
export function grantLive(grant: Grant): boolean {
  return grant.rv === undefined || grant.rv === reviewerGeneration();
}

export function spendWrites(connection: string, cost: number, nowMs = Date.now()): boolean {
  for (const [id, entry] of spentWrites) {
    if (nowMs - entry.at > WRITE_WINDOW_MS) spentWrites.delete(id);
  }
  const entry = spentWrites.get(connection) ?? { used: 0, at: nowMs };
  if (entry.used + cost > WRITES_PER_HOUR) return false;
  entry.used += cost;
  spentWrites.set(connection, entry);
  return true;
}

/**
 * The allowance charged and, when spent, refused in words — the ONE wording,
 * whether the loop charges a tool's declared cost before it runs or the
 * import charges per file and per replace as it goes (US-35 AC10).
 */
export function chargeWrites(connection: string, cost: number): string | null {
  if (spendWrites(connection, cost)) return null;
  return (
    `This connection has spent its write allowance for the hour — ${WRITES_PER_HOUR} weighted writes an hour, ` +
    `where a correction counts as ${WRITE_COST.correct} and an import one per file. Reading still works. The allowance comes back with ` +
    'the hour; a new access token does not buy more. Ask the user to make this change in the app if it cannot wait.'
  );
}

/** Files extracted per connection today, beside the writes — the same key, the same reset. */
export const importFiles = createQuotaCounter<PlainKey>(IMPORT_FILES_PER_DAY, DAY_MS, 30 * 60_000, { name: 'mcp import files per connection' });

/** Test seam — the maps are process-global and would leak between cases. */
export function resetMcpMemory(): void {
  spentProposals.clear();
  spentWrites.clear();
  importFiles.reset();
  reviewerFailures.reset();
  resetCimdCache();
  resetGithubIssues();
  resetMcpWarnings();
  allowAuthorize.reset();
  allowRateLimitEvent.reset();
  allowToken.reset();
  allowToolCall.reset();
  allowKnowledgeCall.reset();
}

/** Per-IP, before any CIMD fetch — the fetch is the expensive, abusable half. */
export const AUTHORIZE_PER_WINDOW = 20;
export const allowAuthorize = createRateLimiter<IpKey>(AUTHORIZE_PER_WINDOW, 60_000, 10 * 60_000, { name: 'mcp authorize' });

/**
 * The brake's own counter, braked. A flood is exactly when the row is written
 * every time, so counting each refused request would turn a cheap in-memory
 * `false` into one Supabase insert per request on the shared admin pool — the
 * limiter paying the cost it exists to avoid. One row per IP per window says
 * the same thing.
 */
export const allowRateLimitEvent = createRateLimiter<IpKey>(1, 60_000, 10 * 60_000, { name: 'mcp rate-limit events' });

/**
 * Per-IP at `/token`, and per-connection at `tools/call`. Both are flood
 * brakes, not quotas: a whole vendor's traffic arrives from one egress range,
 * so an IP here can be thousands of users and the limit has to be generous or
 * it locks out the honest ones. The per-connection one also bounds how often
 * one connection can make us refresh a Dropbox access token.
 */
const allowToken = createRateLimiter<PlainKey>(300, 60_000, 10 * 60_000, { name: 'mcp token' });
/** `/token` keys on the address, not its /64: a /64 could fold a vendor's thousands into one count (untangle S-21, owner ruling 1b). */
export const allowTokenFrom = (request: Request): boolean => allowToken(getClientIp(request, 'fly'));
export const allowToolCall = createRateLimiter<PlainKey>(120, 60_000, 10 * 60_000, { name: 'mcp tool calls per connection' });
/** search_knowledge and get_article on top of that (US-41 AC11): reads of public text, so a tighter brake on bulk copying. */
export const allowKnowledgeCall = createRateLimiter<PlainKey>(30, 60_000, 10 * 60_000, { name: 'mcp knowledge calls per connection' });
