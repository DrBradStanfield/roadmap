/**
 * Chat API client — conversations, messages, send/delete.
 * Uses the same Shopify app proxy path as all other API calls.
 */
import * as Sentry from '@sentry/react';
import { MAX_HISTORY_MESSAGES } from '@roadmap/health-core/chat-history';
import type { ProposedEdit } from '@roadmap/health-core/chat-edits';
import { readProposedEdits } from '@roadmap/health-core/chat-edits-apply';
import { refuseUnreadableEdits, type ChatEditRefusal } from '@roadmap/health-core/chat-edit-refusals';
import { PROXY_PATH, parseJsonResponse } from './server-api';
import { chatBodyParts, chatQueryParts, fetchWithTransientRetry, getGuestSessionToken, guestThreadGone, setGuestSessionToken, threadNotFound, tokenOf } from './chat-request';
import { askChatHistory, getChatHistory, hasChatHistoryLayer } from './chat-history-access';
import { chatAskedUnder } from './chat-erase';
import { askReplyMark, saveExchange } from './chat-history-save';
import type { SaveChange } from '@roadmap/health-core/chat-save';
import { recordFailure } from './error-diagnostics';
import { readSubscriptionCard, type SubscriptionCard } from './subscription-card';
import type { ChatHistoryStore } from '../storage/chat-history-store';
import { ChatStreamError, readChatStream } from './chat-stream';

// On local-first builds sendMessage tells the server to trust the
// client-supplied context instead of looking for a DB record.
import { LOCAL_FIRST } from './build-flags';
import { logOffId } from './storage';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ChatConversation {
  id: string;
  title: string;
  /** Absent on a conversation the chat listed itself as its first reply landed (chat-turn.ts `done`). */
  updatedAt?: string;
  createdAt?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  /** Assistant turns only: the server substituted its own text (a fallback or a refusal line), never re-served. */
  isFallback?: boolean;
  /** Screen only, never stored or sent: the chat-history file has not taken this reply (US-15 AC89, chat-turn.ts saves). */
  historySave?: 'held' | 'lost';
  /** Stored with the reply: 'left', its edits applied nowhere, since it landed after the person left its thread
   *  (US-15 AC92); any other string is a later build's word, kept and never drawn. */
  notSaved?: string;
}

export interface SendMessageResult {
  conversationId: string;
  messageId: string | null;
  content: string;
  sessionToken?: string;
  isGuest?: boolean;
  /** A fallback or refusal line: what streamed was not the answer; drop its thinking too. */
  isFallback?: boolean;
  /** Form edits the model proposed via tool_use (pre-fill the form / update meds). */
  proposedEdits?: ProposedEdit[];
  /** Parts of the reply's edits refused as unreadable, with the iPhone's words (US-67 AC2). */
  editRefusals?: ChatEditRefusal[];
  /** A subscription change for the customer to confirm (US-59; commerce, signed in). */
  subscriptionCard?: SubscriptionCard;
}

/**
 * A streamed delta: the model's thinking summary or the answer text (US-15
 * AC16/AC17), a fixed server progress line, or the titles of the articles
 * loaded for the answer (AC20). A progress line clears the answer text
 * streamed before it (AC38).
 */
export type ChatDelta =
  | { type: 'thinking' | 'text' | 'status'; text: string }
  | { type: 'sources'; titles: string[] };

/** How a streamed answer was reached, kept for this session only (US-15 AC17/AC22). */
export interface ChatApproach {
  thinking: string;
  sources: string[];
}

/** A reply as it streams in: its approach so far, the answer text and the server's latest progress line. */
export interface ChatPending extends ChatApproach {
  text: string;
  status: string;
}

export interface ChatListResult {
  conversations: ChatConversation[];
  sessionToken?: string;
  isGuest?: boolean;
}

/**
 * The JSON `/api/chat` answers with (app/routes/api.chat.ts). The success
 * fields are the server's contract. The guest session token is stored and
 * sent back, so it is checked rather than trusted (US-15 AC6b).
 */
export interface ChatReply {
  success?: boolean;
  error?: string;
  isGuest?: boolean;
  sessionToken?: unknown;
  conversations: ChatConversation[];
  conversationId: string;
  messageId: string | null;
  content: string;
  isFallback?: boolean;
  proposedEdits?: unknown;
  subscriptionCard?: unknown;
}

export interface ChatError {
  error: string;
}

/** Asked as the reply lands, before it is saved: 'left' when its edits apply nowhere (US-15 AC92, chat-turn.ts repliesLeft). */
export type ReplyMark = (result: SendMessageResult) => 'left' | undefined;

/** A sent turn: the reply or the error, and what the reply's save to the chat-history file said (US-15 AC89). */
export interface ChatSent { result: SendMessageResult | null; error: ChatError | null; saved?: Promise<SaveChange[]> }

// ---------------------------------------------------------------------------
// Chat gate — BYOK hook point
// ---------------------------------------------------------------------------

/**
 * On the standalone build this module is swapped for byok-chat.ts (vite
 * resolveId redirect), whose gate asks for the user's own Anthropic API key.
 * On the Shopify widget there is no gate — chat is served by Brad's server.
 */
export interface ChatGate {
  needsKey: boolean;
  /** Returns an error message, or null on success. */
  saveKey(key: string): string | null;
  clearKey(): void;
}

/** What a refused turn (429 `rate_limited`) shows instead of the code (US-15 AC45). */
export const CHAT_LIMIT_MESSAGE = 'Chat limit reached. Please try again later.';

export function getChatGate(): ChatGate | null {
  return null;
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

/**
 * Cloud chat-history store on local-first builds (Phase 6): conversations live
 * in the user's OWN cloud (chat-history.json), not Brad's DB. Resolves null
 * when there's no history layer (never rejects — see chat-history-access.ts),
 * and only then do callers use the server CRUD path. 'unavailable': a layer
 * exists but its file could not be opened, so the call fails as a failed read
 * and the next one opens again, never the server path (US-15 AC69). The
 * LOCAL_FIRST check is redundant defense — the registry is only ever populated
 * on local-first builds — kept as a one-line belt against future registry callers.
 */
function cloudHistory(): Promise<ChatHistoryStore | 'unavailable' | null> {
  if (!LOCAL_FIRST || !hasChatHistoryLayer()) return Promise.resolve(null);
  return getChatHistory().then((s) => s ?? 'unavailable');
}

export async function listConversations(): Promise<ChatListResult | null> {
  let kind: 'store' | 'fetch' = 'store';
  try {
    const store = await cloudHistory();
    if (store === 'unavailable') return null;
    if (store) return { conversations: store.listConversations(), isGuest: false };
    kind = 'fetch';
    const gen = logOffId();
    const qs = chatQueryParts();
    const params = qs.length ? `?${qs.join('&')}` : '';
    const response = await fetchWithTransientRetry(`${PROXY_PATH}/api/chat${params}`);
    if (!response.ok) {
      Sentry.captureMessage('Chat listConversations failed', {
        level: 'warning',
        tags: { feature: 'chat' },
        extra: { status: response.status, contentType: response.headers.get('content-type') },
      });
      return null;
    }
    const result = await parseJsonResponse<ChatReply>(response);
    if (!result?.success) return null;

    // Persist guest session token if returned
    const sessionToken = tokenOf(result);
    if (sessionToken) setGuestSessionToken(sessionToken, gen);

    return {
      conversations: result.conversations,
      sessionToken,
      isGuest: result.isGuest,
    };
  } catch (error) {
    console.warn('Chat list failed.'); // as a failed load: the error can quote titles (Codex R1)
    // Null, never a throw: the list is read again on the next open (C26, US-15 AC64a).
    Sentry.captureException(recordFailure(error, 'Chat list failed'), { tags: { feature: 'chat', kind } });
    return null;
  }
}

/** Settles 'failed' when `signal` aborts; never, without one. */
const untilAborted = (signal?: AbortSignal) => new Promise<'failed'>((resolve) => {
  if (signal?.aborted) resolve('failed');
  else signal?.addEventListener('abort', () => resolve('failed'), { once: true });
});

/**
 * A thread's turns. 'gone': the server no longer recognizes this thread, a guest's or a customer's (US-15 AC6a).
 * 'failed': they could not be read (an error answer, a throw, or `signal` aborting), so the
 * thread never shows as empty and no send goes out with an empty history (N2).
 */
export async function loadConversation(conversationId: string, signal?: AbortSignal): Promise<ChatMessage[] | 'gone' | 'failed'> {
  let kind: 'store' | 'fetch' = 'store';
  try {
    const store = await Promise.race([cloudHistory(), untilAborted(signal)]);
    if (store === 'failed' || store === 'unavailable') return 'failed';
    if (store) return store.getMessages(conversationId);
    kind = 'fetch';
    const gen = logOffId();
    const params = [`conversationId=${encodeURIComponent(conversationId)}`, ...chatQueryParts()].join('&');
    const response = await fetchWithTransientRetry(`${PROXY_PATH}/api/chat?${params}`, { signal });
    if (!response.ok) {
      const data = await parseJsonResponse<ChatReply>(response).catch(() => null);
      if (guestThreadGone(response.status, data, gen) || threadNotFound(response.status, data)) return 'gone'; // a customer's too (R6)
      Sentry.captureMessage('Chat loadConversation failed', {
        level: 'warning',
        tags: { feature: 'chat' },
        extra: { status: response.status, contentType: response.headers.get('content-type') },
      });
      return 'failed';
    }
    const result = await parseJsonResponse<{ success: boolean; messages: ChatMessage[] }>(response);
    return result?.success ? result.messages : 'failed';
  } catch (error) {
    if (signal?.aborted) return 'failed'; // the caller's timeout, not an error to report
    console.warn('Chat load failed.'); // never the error: it or its cause can quote chat text (Codex R1)
    Sentry.captureException(recordFailure(error, 'Chat load failed'), { tags: { feature: 'chat', kind } });
    return 'failed';
  }
}

/** Same window as the server's chat-dedup.server.ts. */
const DEDUP_WINDOW_MS = 60_000;

/**
 * `history` is the conversation so far, from the widget's own file. On
 * local-first builds the server keeps no transcript of the widget's chat, only
 * a masked question row (US-15 AC7), so the earlier turns travel with each request, and a byte-identical resend
 * of the last question is answered from the last reply without a request —
 * the same rule as the server-side dedup the stored surfaces rely on: within
 * the window, and never a fallback; nor a reply marked Not saved, whose edits applied nowhere (US-15 AC92a).
 */
export async function sendMessage(
  message: string,
  conversationId?: string | null,
  guestInputs?: Record<string, unknown> | null,
  history: ChatMessage[] = [],
  onDelta: (delta: ChatDelta) => void = () => {},
  // Only the widget's own chat applies form edits, so only it asks for the tools (US-15 AC19).
  canApplyEdits = false,
  // The reply's name when the server gives none: the screen's, so the history file names it alike (US-15 AC89).
  replyId = `a-${Date.now()}`,
  markReply: ReplyMark = () => undefined,
  // US-50 AC14: the blog post the site chat is open on; only the site chat passes one.
  articleHandle: string | null = null,
  // The log-off id the question is sent under, read before the token (US-09 AC68).
  gen = logOffId(),
  sessionToken = getGuestSessionToken(),
  asked = chatAskedUnder(), // the erase the question is asked under (US-11 AC2h)
  // The reply is saved only under the erase marks taken as the question is
  // asked, without the send waiting (US-11 AC2h).
  opened: ReturnType<typeof askChatHistory> = LOCAL_FIRST ? askChatHistory() : Promise.resolve({ store: null }),
): Promise<ChatSent> {
  if (LOCAL_FIRST && conversationId) {
    const [prevUser, prevAssistant] = history.slice(-2);
    if (prevUser?.role === 'user' && prevUser.content === message && prevAssistant?.role === 'assistant'
      && !prevAssistant.isFallback && prevAssistant.notSaved === undefined && Date.now() - Date.parse(prevAssistant.createdAt) < DEDUP_WINDOW_MS) {
      return { result: { conversationId, messageId: null, content: prevAssistant.content }, error: null };
    }
  }
  try {
    const response = await fetchWithTransientRetry(
      `${PROXY_PATH}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          conversationId: conversationId || undefined,
          ...(guestInputs ? { guestInputs } : {}),
          ...(LOCAL_FIRST ? { history: history.slice(-MAX_HISTORY_MESSAGES).map(({ role, content }) => ({ role, content })) } : {}),
          ...chatBodyParts(sessionToken),
          ...(articleHandle ? { articleHandle } : {}),
          stream: true,
          // US-16 AC2: this build applies a profile edit, so the server may propose one.
          ...(canApplyEdits ? { canApplyEdits: true, canApplyProfileEdits: true } : {}),
        }),
      },
      Boolean(conversationId),
    );

    // The server streams when it can; a JSON reply (an older server, an
    // error status) takes the unstreamed path unchanged. Any other 200 is
    // read by its body: a proxy may have rewritten the type. A stream cut
    // off before `done` is not retried (US-15 AC16): the server finishes and
    // stores the turn after a disconnect, so a retry would store it twice.
    const data = response.ok && !(response.headers.get('content-type') ?? '').includes('application/json')
      ? await readChatStream(response, onDelta)
      : await parseJsonResponse<ChatReply>(response);

    // Persist guest session token if returned
    const newToken = tokenOf(data);
    if (newToken) setGuestSessionToken(newToken, gen);

    // A guest is its token plus its IP, so a new IP is a new guest who does
    // not own the stored thread (US-15 AC6a). The server refused before any
    // chat write or model call and handed back a session, so the message goes
    // once into a new conversation on it, passed directly in case storage
    // refused the save above. A customer's 404 is shown.
    if (conversationId && guestThreadGone(response.status, data, gen)) {
      return sendMessage(message, null, guestInputs, [], onDelta, canApplyEdits, replyId, markReply, articleHandle, gen, newToken ?? sessionToken, asked, opened);
    }

    if (response.status === 429) return { result: null, error: { error: CHAT_LIMIT_MESSAGE } };

    if (!response.ok || !data?.success) {
      // A 409 is the server's busy answer (US-15 AC63), not a failure: shown, never reported.
      if (response.status !== 409) Sentry.captureMessage('Chat sendMessage failed', {
        level: 'error',
        tags: { feature: 'chat' },
        extra: {
          status: response.status,
          contentType: response.headers.get('content-type'),
          dataNull: data === null,
          dataError: data?.error ?? null,
        },
      });
      return {
        result: null,
        error: { error: data?.error ?? 'Failed to send message' },
      };
    }

    // The reply's edits are read once, here, as the phone reads them (US-67 AC2): an unknown kind is
    // left out, and an entry of a known kind that is not its shape refuses every edit of its part.
    // A missing or non-list `proposedEdits` is no edits, as the iPhone takes it.
    const read = Array.isArray(data.proposedEdits) ? readProposedEdits(data.proposedEdits) : { edits: [], invalid: [] };
    // The invalid kinds only: never a value or the reply's words (CLAUDE.md, health values never in telemetry).
    if (read.invalid.length > 0) {
      Sentry.captureMessage('Chat edits unreadable', { level: 'warning', tags: { feature: 'chat-edits', invalid: [...new Set(read.invalid)].join(',') } });
    }
    const { edits, refusals } = refuseUnreadableEdits(read);
    const messageId = data.messageId ?? replyId;
    const result: SendMessageResult = {
      conversationId: data.conversationId,
      messageId,
      content: data.content,
      sessionToken: newToken,
      isGuest: data.isGuest,
      ...(data.isFallback === true ? { isFallback: true } : {}),
      ...(edits.length > 0 ? { proposedEdits: edits } : {}),
      ...(refusals.length > 0 ? { editRefusals: refusals } : {}),
      ...(readSubscriptionCard(data.subscriptionCard) ? { subscriptionCard: readSubscriptionCard(data.subscriptionCard)! } : {}),
    };
    // Local-first: the exchange goes into the user's cloud history file, keyed
    // by the server's canonical conversation id; never awaited here.
    const notSaved = askReplyMark(markReply, result);
    const saved = saveExchange(opened, asked, {
      conversationId: data.conversationId,
      isNew: !conversationId,
      userText: message,
      assistantText: data.content,
      assistantMessageId: messageId,
      ...(data.isFallback === true ? { isFallback: true } : {}),
      ...(notSaved ? { notSaved } : {}),
    });
    return { result, error: null, saved };
  } catch (error) {
    // Fixed words only: the error can quote the chat (US-15 AC47).
    console.warn('Chat send failed');
    Sentry.captureException(recordFailure(error, error instanceof ChatStreamError ? error.failure : 'Chat send failed'), { tags: { feature: 'chat', kind: 'send' } });
    return { result: null, error: { error: 'Network error' } };
  }
}

export async function deleteConversation(conversationId: string): Promise<boolean> {
  const store = await cloudHistory();
  if (store === 'unavailable') return false;
  if (store) {
    // Tombstone in the user's cloud. The server holds no copy (US-15 AC7).
    try {
      await store.deleteConversation(conversationId);
    } catch {
      return false;
    }
    return true;
  }
  return deleteServerConversation(conversationId);
}

async function deleteServerConversation(conversationId: string): Promise<boolean> {
  try {
    const gen = logOffId();
    const response = await fetchWithTransientRetry(`${PROXY_PATH}/api/chat`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId,
        ...chatBodyParts(),
      }),
    });
    if (!response.ok) {
      if (guestThreadGone(response.status, await parseJsonResponse<ChatReply>(response).catch(() => null), gen)) return true;
      Sentry.captureMessage('Chat deleteConversation failed', {
        level: 'warning',
        tags: { feature: 'chat' },
        extra: { status: response.status, contentType: response.headers.get('content-type') },
      });
      return false;
    }
    const data = await parseJsonResponse<{ success: boolean }>(response);
    return data?.success ?? false;
  } catch (error) {
    console.warn('Chat delete failed');
    Sentry.captureException(recordFailure(error, 'Chat delete failed'), { tags: { feature: 'chat', kind: 'delete' } });
    return false;
  }
}

