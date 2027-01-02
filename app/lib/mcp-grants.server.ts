/** Nothing in this file may log a URL. */
import * as Sentry from '@sentry/react-router';
import { createQuotaCounter, createRateLimiter, DAY_MS } from './rate-limiter';
import { clientKey, type IpKey, type PlainKey } from './ip-key.server';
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

// Covers the whole consent trip. Adding the provider nonce must not restart the clock.
export const STATE_LIFETIME_SECONDS = 30 * 60;
export const CODE_LIFETIME_SECONDS = 60;
export const ACCESS_LIFETIME_SECONDS = 60 * 60;
export const REFRESH_LIFETIME_SECONDS = 90 * 24 * 60 * 60;
// Weighted writes per connection per machine. Weight corrections to bound silent falsification.
export const WRITES_PER_HOUR = 60;
export const WRITE_COST = { add: 1, correct: 5 } as const;
// A commit that costs more than a whole hour's allowance can never pass.
export const MAX_REPLACEMENTS = Math.floor((WRITES_PER_HOUR - WRITE_COST.add) / WRITE_COST.correct);
const WRITE_WINDOW_MS = 60 * 60 * 1000;
// Files one connection may send to the extraction model per machine.
export const IMPORT_FILES_PER_DAY = IMPORT_LIMITS.filesPerDay;

export interface StatePayload {
  clientId: string;
  /** Sealed at consent so the callback cannot switch providers. */
  provider: McpProvider;
  redirectUri: string;
  codeChallenge: string;
  clientState: string;
  // Set at consent and echoed by the provider as OAuth state.
  nonce: string;
  exp: number;
}

// Send the provider refresh token to the client only inside sealed blobs.
// Reviewer grants carry the generation in rv and an empty rt. The secret stays server-side.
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

// Pass the original refreshExp on refresh grants so the 90-day lifetime does not slide.
// Omit it on code grants.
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
    // Must be accurate: Claude refreshes proactively five minutes before expiry.
    expires_in: ACCESS_LIFETIME_SECONDS,
    scope: MCP_SCOPES.join(' '),
  };
}

const spentProposals = new Map<string, number>();
const untilOf = (until: number) => until;
const roomForProposal = boundedMap(spentProposals, untilOf, { name: 'mcp spent confirm receipts', oneUse: true });
sweepExpired(spentProposals, untilOf, 60_000);

export function warnUnavailable(feature: 'mcp_refresh' | 'mcp_import' | 'mcp_code' | 'mcp_confirm') {
  Sentry.captureMessage(feature + ': claim store unavailable', { level: 'warning', tags: { feature } });
}

// Extra 2 min covers an import started near expiry and clock skew across machines.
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

// Bind each receipt to its connection. Only the shared store can enforce single use across restarts.
// Fail closed if unavailable and drop the local claim so a retry asks the store.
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

/** Not size-bounded: evicting an authenticated connection would reset its hourly write allowance. */
const spentWrites = new Map<string, { used: number; at: number }>();

// New access tokens must share the connection’s counters. Reviewer sessions share one per generation.
export function connectionKey(grant: Grant): string {
  return hash(grant.rv === undefined ? grant.rt : `reviewer:${grant.rv}`);
}

export function grantRefreshToken(grant: Grant): string {
  return grant.rv === undefined ? grant.rt : reviewerRefreshToken();
}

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

export function chargeWrites(connection: string, cost: number): string | null {
  if (spendWrites(connection, cost)) return null;
  return (
    `This connection has spent its write allowance for the hour — ${WRITES_PER_HOUR} weighted writes an hour, ` +
    `where a correction counts as ${WRITE_COST.correct} and an import one per file. Reading still works. The allowance comes back with ` +
    'the hour; a new access token does not buy more. Ask the user to make this change in the app if it cannot wait.'
  );
}

export const importFiles = createQuotaCounter<PlainKey>(IMPORT_FILES_PER_DAY, DAY_MS, 30 * 60_000, { name: 'mcp import files per connection' });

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
  allowSignInEvent.reset();
  allowToken.reset();
  allowToolCall.reset();
  allowKnowledgeCall.reset();
}

export const AUTHORIZE_PER_WINDOW = 20;
export const allowAuthorize = createRateLimiter<IpKey>(AUTHORIZE_PER_WINDOW, 60_000, 10 * 60_000, { name: 'mcp authorize' });

// Limit inserts per key so a flood cannot cost one Supabase insert per refusal.
export const allowRateLimitEvent = createRateLimiter<IpKey>(1, 60_000, 10 * 60_000, { name: 'mcp rate-limit events' });

const allowToken = createRateLimiter<PlainKey>(300, 60_000, 10 * 60_000, { name: 'mcp token' });
/** Key on full IP (not /64) with a generous limit: vendor egress ranges share /64s across many users. */
export const allowTokenFrom = (request: Request): boolean => allowToken(getClientIp(request, 'fly'));

// A sign-in writes two rows after the consent screen. This leaves room for both rows of a full window of screens.
const allowSignInEvent = createRateLimiter<IpKey>(2 * AUTHORIZE_PER_WINDOW, 60_000, 10 * 60_000, { name: 'mcp sign-in events' });
export const allowSignInEventFrom = (request: Request): boolean => allowSignInEvent(clientKey(request, 'fly'));
export const allowToolCall = createRateLimiter<PlainKey>(120, 60_000, 10 * 60_000, { name: 'mcp tool calls per connection' });
// Tighter limit on public text to slow bulk copying.
export const allowKnowledgeCall = createRateLimiter<PlainKey>(30, 60_000, 10 * 60_000, { name: 'mcp knowledge calls per connection' });
