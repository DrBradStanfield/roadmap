import * as Sentry from '@sentry/react';
import type { ChatReply } from './chat-api';
import { LOCAL_FIRST } from './build-flags';
import { PROXY_PATH } from './server-api';
import { logOffId, ownLogOffHasBegun, safeRemoveItem, type LogOffId } from './storage';

export function tokenOf(data: ChatReply | null): string | undefined {
  return typeof data?.sessionToken === 'string' && data.sessionToken ? data.sessionToken : undefined;
}

import { GUEST_SESSION_KEY } from './browser-keys';

export function getGuestSessionToken(): string | null {
  try { return localStorage.getItem(GUEST_SESSION_KEY); } catch { return null; }
}

/** `gen` is the log-off id the request was sent under. */
export function setGuestSessionToken(token: string, gen: LogOffId): void {
  if (ownLogOffHasBegun() || gen !== logOffId()) return;
  try { localStorage.setItem(GUEST_SESSION_KEY, token); } catch {}
}

export function clearGuestSessionToken(): void {
  safeRemoveItem(GUEST_SESSION_KEY);
}

const TRANSIENT_RETRY_DELAY_MS = 1000;

// For stored chats, disable retries on the first send. Deduplication needs a conversationId.
// A retry can create a second thread and model call.
export async function fetchWithTransientRetry(input: string, init?: RequestInit, retryable = true, onRetry = () => {}): Promise<Response> {
  const first = await fetch(input, init);
  if (!retryable || first.status < 500) return first;
  // Shopify or Fly can return non-JSON 5xx on restart. Our handler returns JSON.
  // Local-first retries can cost another model call and masked question row.
  const contentType = first.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) return first;
  Sentry.captureMessage('Chat transient upstream 5xx, retrying once', {
    level: 'info',
    tags: { feature: 'chat' },
    extra: { status: first.status, contentType: contentType || null },
  });
  onRetry();
  await new Promise((resolve) => setTimeout(resolve, TRANSIENT_RETRY_DELAY_MS));
  return fetch(input, init);
}

// localFirst forces the guest path even for signed-in Shopify customers.
// Local-first builds have no database record, so the server uses client-supplied context.
export function chatBodyParts(sessionToken = getGuestSessionToken()): Record<string, unknown> {
  return {
    ...(sessionToken ? { sessionToken } : {}),
    ...(LOCAL_FIRST ? { localFirst: true } : {}),
  };
}

// A session token travels in a body, never in an address.
export function fetchHistory(conversationId?: string, signal?: AbortSignal): Promise<Response> {
  const url = `${PROXY_PATH}/api/chat`;
  const sessionToken = getGuestSessionToken();
  if (sessionToken) {
    return fetchWithTransientRetry(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ read: true, conversationId, ...chatBodyParts(sessionToken) }),
      signal,
    });
  }
  const query = String(new URLSearchParams({ ...(conversationId ? { conversationId } : {}), ...(LOCAL_FIRST ? { localFirst: '1' } : {}) }));
  return fetchWithTransientRetry(query ? `${url}?${query}` : url, { signal });
}

export const threadNotFound = (status: number, data: ChatReply | null): boolean => status === 404 && data?.error === 'Conversation not found';

// An IP change can make this a new guest. Keep the session returned by the server on its own 404.
export function guestThreadGone(status: number, data: ChatReply | null, gen: LogOffId): boolean {
  if (!threadNotFound(status, data) || data?.isGuest !== true) return false;
  const sessionToken = tokenOf(data);
  if (sessionToken) setGuestSessionToken(sessionToken, gen);
  return true;
}
