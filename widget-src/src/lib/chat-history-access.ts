/**
 * Factory slot with a type-only store import so chat-api.ts does not bundle local-first storage.
 * Opened lazily on first chat use to avoid a Google Drive files.list probe on boot.
 */
import * as Sentry from '@sentry/react';
import type { ChatHistoryStore } from '../storage/chat-history-store';
import { recordFailure } from './error-diagnostics';

/**
 * Share one session until reset. A second session would not wait for the first one’s saves.
 * `served` is the open or latest reread. Null means the read failed.
 */
type Served = Promise<ChatHistoryStore | null>;
// Keep attempt increasing across resets to ignore late results.
// `readAt` is the erase identity for the read. Null forces a reload.
export type ChatHistoryOpen =
  | { phase: 'closed'; attempt: number }
  | { phase: 'opening'; attempt: number; pending: Promise<ChatHistoryStore>; served: Served; readAt: string | null }
  | { phase: 'open'; attempt: number; pending: Promise<ChatHistoryStore>; served: Served; readAt: string; store: ChatHistoryStore }
  | { phase: 'failed'; attempt: number };

export type ChatHistoryOpenEvent =
  | { type: 'open-began'; pending: Promise<ChatHistoryStore>; served: Served; at: string }
  | { type: 'reread-began'; attempt: number; served: Served; at: string }
  | { type: 'opened'; attempt: number; store: ChatHistoryStore; at: string }
  | { type: 'open-failed'; attempt: number }
  | { type: 'reread-failed'; attempt: number; at: string }
  | { type: 'reset' };

export function transition(s: ChatHistoryOpen, e: ChatHistoryOpenEvent): ChatHistoryOpen {
  switch (e.type) {
    case 'reset':
      return { phase: 'closed', attempt: s.attempt + 1 };
    case 'open-began':
      return s.phase === 'closed' || s.phase === 'failed'
        ? { phase: 'opening', attempt: s.attempt + 1, pending: e.pending, served: e.served, readAt: e.at }
        : s;
    case 'reread-began':
      return (s.phase === 'opening' || s.phase === 'open') && s.attempt === e.attempt
        ? { phase: 'opening', attempt: s.attempt, pending: s.pending, served: e.served, readAt: e.at }
        : s;
    case 'opened':
      return s.phase === 'opening' && s.attempt === e.attempt && s.readAt === e.at
        ? { phase: 'open', attempt: s.attempt, pending: s.pending, served: s.served, readAt: e.at, store: e.store }
        : s;
    case 'open-failed':
      return s.phase === 'opening' && s.attempt === e.attempt ? { phase: 'failed', attempt: s.attempt } : s;
    case 'reread-failed':
      return s.phase === 'opening' && s.attempt === e.attempt && s.readAt === e.at ? { ...s, readAt: null } : s;
  }
}

let factory: (() => Promise<ChatHistoryStore>) | null = null;
let state: ChatHistoryOpen = { phase: 'closed', attempt: 0 };
const send = (e: ChatHistoryOpenEvent): void => { state = transition(state, e); };
let eraseIdentity = (): string => '';

export function setChatHistoryFactory(f: (() => Promise<ChatHistoryStore>) | null, identity = (): string => ''): void {
  factory = f;
  send({ type: 'reset' });
  eraseIdentity = identity;
}

// With a history layer registered, never fall back to server history, even after a failed read.
export function hasChatHistoryLayer(): boolean {
  return factory !== null;
}

type Session = Extract<ChatHistoryOpen, { phase: 'opening' | 'open' }>;
const live = (): Session | null => (state.phase === 'opening' || state.phase === 'open' ? state : null);

function session(): Session {
  const held = live();
  if (held) return held;
  const pending = factory!();
  const at = eraseIdentity();
  send({ type: 'open-began', pending, served: pending.catch(() => null), at });
  const { attempt } = state;
  pending.then((s) => send({ type: 'opened', attempt, store: s, at }), () => send({ type: 'open-failed', attempt }));
  return live()!;
}

/**
 * Reloads when the erase identity changed so erased conversations from another device are not served.
 * Resolves null on reload failure so the next caller retries.
 */
function cached(held: Session): Served {
  const now = eraseIdentity();
  if (now === held.readAt) return held.served;
  const { attempt, pending } = held;
  const served = pending.then((s) => s.reload().then(() => {
    send({ type: 'opened', attempt, store: s, at: now });
    return s;
  }, () => {
    send({ type: 'reread-failed', attempt, at: now });
    return null;
  }), () => null);
  send({ type: 'reread-began', attempt, served, at: now });
  return served;
}

export function getChatHistory(): Promise<ChatHistoryStore | null> {
  if (!factory) return Promise.resolve(null);
  return cached(session());
}

/** The chat this page holds: undefined while none was opened, null when its open failed. Opens nothing. */
export function heldChatHistory(): Promise<ChatHistoryStore | null> | undefined {
  return state.phase === 'closed' ? undefined : live()?.pending.catch(() => null) ?? Promise.resolve(null);
}

// Capture erase marks at question time from a current copy. Never delay the send for a read.
// A failed read means no saved reply.
export function askChatHistory(): Promise<{ store: ChatHistoryStore | null; askedMarks?: string[] }> {
  try {
    const askedMarks = state.phase === 'open' && state.readAt === eraseIdentity() ? state.store.eraseMarks() : undefined;
    return getChatHistory()
      .then((s) => ({ store: s, askedMarks: askedMarks ?? s?.eraseMarks() }))
      .catch(unavailable);
  } catch (error) {
    return Promise.resolve(unavailable(error));
  }
}

function unavailable(error: unknown): { store: null } {
  Sentry.captureException(recordFailure(error, 'Chat-history read failed'), { tags: { area: 'chat-history', op: 'ask' } });
  return { store: null };
}

/**
 * Null means no layer is registered. Reject an unsuccessful open so erase can report failure.
 */
export async function openChatHistory(): Promise<ChatHistoryStore | null> {
  if (!factory) return null;
  const found = live() !== null;
  const opened = session();
  const served = await cached(opened);
  if (served) return served;
  const held = await opened.pending.catch(() => null);
  // If the retry fails, tombstone the in-memory copy even if saving fails.
  // A successful erase still returns the shared store.
  if (held) return held.reload().then(() => held, (e: unknown) => held.eraseAll().then(() => held, () => { throw e; }));
  return found ? session().pending : opened.pending;
}
