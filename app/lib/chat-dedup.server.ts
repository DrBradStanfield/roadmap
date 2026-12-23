import crypto from 'node:crypto';
import * as Sentry from '@sentry/react-router';
import { CLAIM_TIMEOUT_MS, insertClaim, releaseSingleUse, sweepSingleUse, type ClaimResult } from './single-use-claims.server';

export const DEDUP_WINDOW_MS = 60_000;

export interface DedupHistoryItem {
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  // Assistant only. Missing means false.
  is_fallback?: boolean | null;
  // `partial` marks a Discord answer cut off part way. Never re-serve it or a refusal.
  failure_mode?: string | null;
}

export interface DuplicateMatch {
  content: string;
  // ISO timestamp.
  assistantCreatedAt: string;
  ageMs: number;
}

export function findDuplicateReply(
  history: DedupHistoryItem[],
  newMessage: string,
): DuplicateMatch | null {
  const lastMsg = history[history.length - 1];
  const prevUserMsg = history[history.length - 2];
  if (!lastMsg || !prevUserMsg) return null;
  if (lastMsg.role !== 'assistant') return null;
  if (prevUserMsg.role !== 'user') return null;
  if (prevUserMsg.content !== newMessage) return null;
  if (lastMsg.is_fallback === true || lastMsg.failure_mode === 'refusal' || lastMsg.failure_mode === 'partial') return null;
  const ageMs = Date.now() - new Date(lastMsg.created_at).getTime();
  if (ageMs >= DEDUP_WINDOW_MS) return null;
  return { content: lastMsg.content, assistantCreatedAt: lastMsg.created_at, ageMs };
}


export const CHAT_BUSY_REPLY = 'Still answering this question. Try sending it again in a moment.';

// The claim must outlast the longest turn or a resend runs beside it.
// Model timeouts alone do not cover a slow Discord send.
export const CHAT_TURN_TTL_MS = 180_000;
const KIND = 'chat-turn';
// Keep the MAC label distinct from other uses of the same secret.
const KEY_LABEL = 'chat-turn-claim:v1';
const CLAIM_BUDGET_MS = CLAIM_TIMEOUT_MS;
const CLAIM_FAILED_REPORT_MS = 10 * 60_000;
let missingSecretReported = false;
let claimFailedReportedAt = -Infinity;

export type TurnClaim =
  | { kind: 'duplicate'; content: string }
  | { kind: 'busy' }
  | { kind: 'run'; release: () => void };

const UNCLAIMED: TurnClaim = { kind: 'run', release: () => undefined };

// Without the secret, run unclaimed. Never use a plain hash.
function turnKey(scope: string, message: string): string | null {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (secret) return crypto.createHmac('sha256', secret).update(`${KEY_LABEL}\n${scope}\n${message}`, 'utf8').digest('hex');
  if (!missingSecretReported) {
    missingSecretReported = true;
    Sentry.captureMessage('Chat: turn claim has no key secret', { level: 'warning', tags: { feature: 'chat' } });
  }
  return null;
}

// Scope by conversation or, for a first message, session, user or Discord author ID.
// Always call `release` when the turn ends, however it ends. Never log text or IDs.
export async function claimChatTurn(
  scope: string, message: string, history: DedupHistoryItem[], platform: 'shopify' | 'discord',
): Promise<TurnClaim> {
  const dup = findDuplicateReply(history, message);
  if (dup) {
    Sentry.captureMessage('chat: duplicate user message detected, re-serving previous reply', {
      level: 'info',
      tags: { feature: 'chat', platform, diagnostic: 'dedup' },
      extra: { ageMs: dup.ageMs, messageLength: message.length },
    });
    return { kind: 'duplicate', content: dup.content };
  }
  const key = turnKey(scope, message);
  if (!key) return UNCLAIMED;
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), CLAIM_BUDGET_MS);
  let claim: ClaimResult;
  try {
    claim = await insertClaim(key, KIND, deadline.signal);
    if (claim.outcome === 'spent') {
      await sweepSingleUse(KIND, CHAT_TURN_TTL_MS, deadline.signal);
      claim = await insertClaim(key, KIND, deadline.signal);
    }
  } finally {
    clearTimeout(timer);
  }
  if (claim.outcome === 'spent') {
    Sentry.captureMessage('chat: turn already running', {
      level: 'info',
      tags: { feature: 'chat', platform, diagnostic: 'inflight' },
      extra: { messageLength: message.length },
    });
    return { kind: 'busy' };
  }
  if (claim.outcome === 'unavailable') {
    if (Date.now() - claimFailedReportedAt >= CLAIM_FAILED_REPORT_MS) {
      claimFailedReportedAt = Date.now();
      Sentry.captureMessage('Chat: turn claim failed', { level: 'warning', tags: { feature: 'chat', platform } });
    }
    // A claim with no confirmed creation time expires through the sweep.
    return UNCLAIMED;
  }
  void sweepSingleUse(KIND, CHAT_TURN_TTL_MS);
  // Release only by exact creation time to avoid deleting a later claim.
  const createdAt = claim.outcome === 'claimed' ? claim.createdAt : null;
  return createdAt ? { kind: 'run', release: () => void releaseSingleUse(key, KIND, createdAt) } : UNCLAIMED;
}
