import * as Sentry from '@sentry/react';
import { chatContextForServer } from '@roadmap/health-core/chat-payload';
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

import { LOCAL_FIRST } from './build-flags';
import { logOffId } from './storage';


export interface ChatConversation {
  id: string;
  title: string;
  // Absent when chat lists the conversation as its first reply lands.
  updatedAt?: string;
  createdAt?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  // Never reuse a fallback or refusal line.
  isFallback?: boolean;
  // The history file has not confirmed this reply. Screen only, never stored or sent.
  historySave?: 'held' | 'lost' | 'unknown';
  // 'left' means the reply arrived after the person left its thread and no edits applied.
  // Keep unknown strings but never display them.
  notSaved?: string;
}

export interface SendMessageResult {
  conversationId: string;
  messageId: string | null;
  content: string;
  sessionToken?: string;
  isGuest?: boolean;
  // Discard streamed text and thinking on fallback or refusal.
  isFallback?: boolean;
  proposedEdits?: ProposedEdit[];
  editRefusals?: ChatEditRefusal[];
  // A subscription change for the customer to confirm.
  subscriptionCard?: SubscriptionCard;
}

// A progress line clears the answer text streamed before it.
export type ChatDelta =
  | { type: 'thinking' | 'text' | 'status'; text: string }
  | { type: 'sources'; titles: string[] };

// Keep for this session only.
export interface ChatApproach {
  thinking: string;
  sources: string[];
}

export interface ChatPending extends ChatApproach {
  text: string;
  status: string;
}

export interface ChatListResult {
  conversations: ChatConversation[];
  sessionToken?: string;
  isGuest?: boolean;
}

// Check the guest session token before storing it and sending it back.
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

// Return 'left' when the reply's edits apply nowhere, before saving.
export type ReplyMark = (result: SendMessageResult) => 'left' | undefined;

export interface ChatSent { result: SendMessageResult | null; error: ChatError | null; saved?: Promise<SaveChange[]> }


export interface ChatGate {
  needsKey: boolean;
  // Null means success.
  saveKey(key: string): string | null;
  clearKey(): void;
}

export const CHAT_NO_ANSWER_MESSAGE = 'Your question may have been sent, but no full answer came back. Please ask it again.';
export const CHAT_LIMIT_MESSAGE = 'Chat limit reached. Please try again later.';

export function getChatGate(): ChatGate | null {
  return null;
}


// Only null allows server storage. 'unavailable' means the user's cloud file
// could not be opened. Never fall back to the server in that case.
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

    const sessionToken = tokenOf(result);
    if (sessionToken) setGuestSessionToken(sessionToken, gen);

    return {
      conversations: result.conversations,
      sessionToken,
      isGuest: result.isGuest,
    };
  } catch (error) {
    console.warn('Chat list failed.'); // The error can quote titles.
    Sentry.captureException(recordFailure(error, 'Chat list failed'), { tags: { feature: 'chat', kind } });
    return null;
  }
}

const untilAborted = (signal?: AbortSignal) => new Promise<'failed'>((resolve) => {
  if (signal?.aborted) resolve('failed');
  else signal?.addEventListener('abort', () => resolve('failed'), { once: true });
});

// 'gone' means the server no longer recognizes the thread.
// Never treat a failed read as empty or send with an empty history.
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
      if (guestThreadGone(response.status, data, gen) || threadNotFound(response.status, data)) return 'gone'; 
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
    if (signal?.aborted) return 'failed'; 
    console.warn('Chat load failed.'); // The error or its cause can quote chat text.
    Sentry.captureException(recordFailure(error, 'Chat load failed'), { tags: { feature: 'chat', kind } });
    return 'failed';
  }
}

// Keep the same window as the server's chat-dedup.server.ts.
const DEDUP_WINDOW_MS = 60_000;

// The server keeps no local-first transcript. Send earlier turns with each request.
// Never reuse a reply whose edits applied nowhere.
export async function sendMessage(
  message: string,
  conversationId?: string | null,
  guestInputs?: Record<string, unknown> | null,
  history: ChatMessage[] = [],
  onDelta: (delta: ChatDelta) => void = () => {},
  // Only the widget's own chat applies form edits.
  canApplyEdits = false,
  // Use the screen's ID in the history file when the server gives none.
  replyId = `a-${Date.now()}`,
  markReply: ReplyMark = () => undefined,
  // Only site chat passes the open blog post.
  articleHandle: string | null = null,
): Promise<ChatSent> {
  // Read once, when the question is asked. Read the log-off ID before the token.
  const gen = logOffId();
  const askedToken = getGuestSessionToken();
  // Save the reply only under the erase marks taken when the question was asked.
  const asked = chatAskedUnder();
  const opened: ReturnType<typeof askChatHistory> = LOCAL_FIRST ? askChatHistory() : Promise.resolve({ store: null });
  if (LOCAL_FIRST && conversationId) {
    const [prevUser, prevAssistant] = history.slice(-2);
    if (prevUser?.role === 'user' && prevUser.content === message && prevAssistant?.role === 'assistant'
      && !prevAssistant.isFallback && prevAssistant.notSaved === undefined && Date.now() - Date.parse(prevAssistant.createdAt) < DEDUP_WINDOW_MS) {
      return { result: { conversationId, messageId: null, content: prevAssistant.content }, error: null };
    }
  }
  // A resend names only what differs. It keeps every other value of the question.
  const send = async ({ conversationId, history, sessionToken }: {
    conversationId?: string | null; history: ChatMessage[]; sessionToken: string | null;
  }): Promise<ChatSent> => {
    try {
      const response = await fetchWithTransientRetry(
        `${PROXY_PATH}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message,
            conversationId: conversationId || undefined,
            ...(guestInputs ? { guestInputs: chatContextForServer(guestInputs) } : {}),
            ...(LOCAL_FIRST ? { history: history.slice(-MAX_HISTORY_MESSAGES).map(({ role, content }) => ({ role, content })) } : {}),
            ...chatBodyParts(sessionToken),
            ...(articleHandle ? { articleHandle } : {}),
            stream: true,
            ...(canApplyEdits ? { canApplyEdits: true, canApplyProfileEdits: true } : {}),
          }),
        },
        Boolean(conversationId),
      );

      // A proxy may rewrite the content type. Never retry a cut stream.
      // The server can finish after a disconnect and store the turn twice on retry.
      const data = response.ok && !(response.headers.get('content-type') ?? '').includes('application/json')
        ? await readChatStream(response, onDelta)
        : await parseJsonResponse<ChatReply>(response);

      const newToken = tokenOf(data);
      if (newToken) setGuestSessionToken(newToken, gen);

      // A guest's token and IP determine thread ownership. A new IP loses access.
      // Pass the new session directly in case storage refused the save.
      if (conversationId && guestThreadGone(response.status, data, gen)) {
        return send({ conversationId: null, history: [], sessionToken: newToken ?? sessionToken });
      }

      if (response.status === 429) return { result: null, error: { error: CHAT_LIMIT_MESSAGE } };

      if (!response.ok || !data?.success) {
        // 409 is the server's busy response, not a failure to report.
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

      // Match iPhone handling. Ignore unknown kinds, but a malformed known edit
      // refuses every edit of its part.
      const read = Array.isArray(data.proposedEdits) ? readProposedEdits(data.proposedEdits) : { edits: [], invalid: [] };
      // Report invalid kinds only. Never send values or reply text to telemetry.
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
      // The error can quote the chat. Use fixed words only.
      console.warn('Chat send failed');
      Sentry.captureException(recordFailure(error, error instanceof ChatStreamError ? error.failure : 'Chat send failed'), { tags: { feature: 'chat', kind: 'send' } });
      return { result: null, error: { error: CHAT_NO_ANSWER_MESSAGE } };
    }
  };
  return send({ conversationId, history, sessionToken: askedToken });
}

/** `elsewhere`: the server cannot tell that this guest owns the chat, so its text stays until the 30-day purge. */
export type DeleteOutcome = 'deleted' | 'failed' | 'elsewhere';

export async function deleteConversation(conversationId: string): Promise<DeleteOutcome> {
  const store = await cloudHistory();
  if (store === 'unavailable') return 'failed';
  if (store) {
    // The server holds no copy of the user's cloud history.
    try {
      await store.deleteConversation(conversationId);
    } catch {
      return 'failed';
    }
    return 'deleted';
  }
  return deleteServerConversation(conversationId);
}

async function deleteServerConversation(conversationId: string): Promise<DeleteOutcome> {
  try {
    const gen = logOffId();
    let retried = false; // The first try may have deleted it.
    const response = await fetchWithTransientRetry(`${PROXY_PATH}/api/chat`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId,
        ...chatBodyParts(),
      }),
    }, true, () => { retried = true; });
    if (!response.ok) {
      if (guestThreadGone(response.status, await parseJsonResponse<ChatReply>(response).catch(() => null), gen)) return retried ? 'failed' : 'elsewhere';
      Sentry.captureMessage('Chat deleteConversation failed', {
        level: 'warning',
        tags: { feature: 'chat' },
        extra: { status: response.status, contentType: response.headers.get('content-type') },
      });
      return 'failed';
    }
    const data = await parseJsonResponse<{ success: boolean }>(response);
    return data?.success ? 'deleted' : 'failed';
  } catch (error) {
    console.warn('Chat delete failed');
    Sentry.captureException(recordFailure(error, 'Chat delete failed'), { tags: { feature: 'chat', kind: 'delete' } });
    return 'failed';
  }
}

