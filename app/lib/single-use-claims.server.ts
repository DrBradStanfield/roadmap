// Service role only. The caller passes a hash, never the thing it names.
import { supabaseAdmin } from './supabase-client.server';

const KEEP_MS = 60 * 60_000;
/** An unanswered claim times out as 'unavailable'. */
export const CLAIM_TIMEOUT_MS = 5_000;

const noop = (): void => undefined;

export type ClaimOutcome = 'claimed' | 'spent' | 'unavailable';
/** Keep `createdAt` exactly as PostgREST printed it, including microseconds. */
export type ClaimResult = { outcome: 'claimed'; createdAt: string | null } | { outcome: 'spent' | 'unavailable' };

// A unique violation (23505) means the key was claimed before.
export async function insertClaim(key: string, kind: string, signal: AbortSignal): Promise<ClaimResult> {
  if (!supabaseAdmin) return { outcome: 'unavailable' };
  let reply: { data: { created_at?: unknown } | null; error: { code?: string } | null };
  try {
    reply = await supabaseAdmin.from('single_use_claims').insert({ key, kind }).select('created_at').abortSignal(signal).single();
  } catch {
    return { outcome: 'unavailable' };
  }
  if (reply.error) return { outcome: reply.error.code === '23505' ? 'spent' : 'unavailable' };
  const createdAt = reply.data?.created_at;
  return { outcome: 'claimed', createdAt: typeof createdAt === 'string' ? createdAt : null };
}

export async function claimSingleUse(key: string, kind: string, keepMs = KEEP_MS, onClaim?: (createdAt: string) => void): Promise<ClaimOutcome> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CLAIM_TIMEOUT_MS);
  try {
    const result = await insertClaim(key, kind, abort.signal);
    // The claim stands even if housekeeping fails.
    if (result.outcome === 'claimed') {
      if (result.createdAt) onClaim?.(result.createdAt);
      void sweepSingleUse(kind, keepMs);
    }
    return result.outcome;
  } finally {
    clearTimeout(timer);
  }
}

export function sweepSingleUse(kind: string, keepMs: number, signal?: AbortSignal): Promise<void> {
  return bounded(() => supabaseAdmin?.from('single_use_claims').delete().eq('kind', kind).lt('created_at', new Date(Date.now() - keepMs).toISOString()), signal);
}

// Pass the exact `createdAt` string from insertClaim so a later claim of the same key is never touched.
export async function releaseSingleUse(key: string, kind: string, createdAt: string): Promise<boolean> {
  try {
    const reply = await supabaseAdmin?.from('single_use_claims').delete({ count: 'exact' })
      .eq('kind', kind).eq('key', key).eq('created_at', createdAt).abortSignal(AbortSignal.timeout(CLAIM_TIMEOUT_MS));
    return reply?.count === 1 && !reply.error;
  } catch {
    return false;
  }
}

function bounded(build: () => { abortSignal(signal: AbortSignal): PromiseLike<unknown> } | undefined, signal?: AbortSignal): Promise<void> {
  try {
    const query = build();
    return query ? Promise.resolve(query.abortSignal(signal ?? AbortSignal.timeout(CLAIM_TIMEOUT_MS))).then(noop, noop) : Promise.resolve();
  } catch {
    return Promise.resolve();
  }
}
