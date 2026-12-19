/**
 * BroadcastChannel sync layer for cross-instance chat state.
 * All chat widget instances (inline, FAB, embed) share this channel.
 * Works same-tab (separate React roots, in one bundle or two) and cross-tab (same origin).
 */

import { loggedOffSinceLoad, logOffIdAtLoad } from './storage';
import type { Key } from '@roadmap/health-core/chat-turn';
import type { ChatConversation, ChatMessage } from './chat-api';

const CHANNEL_NAME = 'hr_chat_sync';

interface Draft { text: string; cut?: boolean; erase?: string }

export type SyncMessage =
  | { instanceId: string; type: 'draft-erased'; payload: { erase: string }; ts: number }
  | { instanceId: string; type: 'input'; payload: Draft; ts: number }
  // `sending` is the sender's own send in flight (US-15 AC17c). `isLoading` is
  // for an older bundle, which reads only it: any send the sender knows to be in
  // flight, its own or another tab's. Read only from an older bundle's message,
  // which has no `sending`; it can go once no such bundle can still be open.
  // `loaded` false: the sender has not read its thread, so `messages` are no history (absent: they are).
  // `asked`: the chat-turn key of the chat the sender's own send asked in, while it waits or streams; `shown`: the
  // key of the chat it shows (US-15 AC17d). Absent from an older bundle: its send then draws no dots elsewhere.
  | { instanceId: string; type: 'state'; payload: { conversations: ChatConversation[]; activeConversationId: string | null; messages: ChatMessage[]; isLoading: boolean; sending?: boolean; asked?: Key; shown?: Key; loaded?: boolean; error: string | null }; ts: number }
  | { instanceId: string; type: 'thread-new'; payload: Record<string, never>; ts: number }
  | { instanceId: string; type: 'thread-deleted'; payload: { id: string }; ts: number };

export function generateInstanceId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

let channel: BroadcastChannel | null = null;
/** Each subscriber's listener, added to every channel this page opens. */
const listeners = new Set<(e: MessageEvent) => void>();
/** How many times this page has gone (pagehide), with or without a channel. */
let hides = 0;

// The channel closes as the page goes (pagehide), not as a leave starts: a
// leave the person cancels keeps the page and its sync. A page the browser
// shows again from the back-forward cache opens a new one (US-15 AC17f).
function closeChannel(): void {
  hides += 1;
  channel?.close();
  channel = null;
  window.addEventListener('pageshow', getChannel);
}

function getChannel(): BroadcastChannel | null {
  window.addEventListener('pagehide', closeChannel);
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    // Firefox throws a SecurityError here when the site's storage is blocked:
    // the chat then runs without cross-tab sync (US-09 AC16a), but this page's
    // chats still get each other's copies (US-09 AC16b).
    try { channel = new BroadcastChannel(CHANNEL_NAME); } catch { return null; }
    for (const listener of listeners) channel.addEventListener('message', listener);
  }
  return channel;
}

export function postSync(msg: SyncMessage): void {
  const data = logOffIdAtLoad === null ? msg : { ...msg, generation: logOffIdAtLoad };
  getChannel()?.postMessage(data);
  // A channel never delivers to its own sender, and the store-wide bubble and the
  // embedded panel share this module (one chat bundle, US-15 AC97). So this page's
  // other chats get a copy too, a task later as the channel delivers; each ignores
  // its own instanceId. They get the sender's own object, so a receiver never
  // mutates a message. Nothing is handed on once the page has gone (pagehide).
  const event = new MessageEvent('message', { data });
  const hidesAtPost = hides;
  setTimeout(() => {
    if (hides !== hidesAtPost) return;
    for (const listener of [...listeners]) listener(event);
  }, 0);
}

export function subscribeSync(handler: (msg: SyncMessage) => void): () => void {
  const ch = getChannel();
  const listener = ({ data }: MessageEvent<SyncMessage & { generation?: string }>) => {
    if ((data?.generation ?? null) === logOffIdAtLoad && !loggedOffSinceLoad()) handler(data);
  };
  listeners.add(listener);
  ch?.addEventListener('message', listener);
  return () => { listeners.delete(listener); channel?.removeEventListener('message', listener); };
}

// rAF-throttled input broadcaster — batches keystrokes to one broadcast per animation frame
let rafId: number | null = null;
let pendingInput: Extract<SyncMessage, { type: 'input' }> | null = null;

/** A landed erase cancels the frame instead of broadcasting a blank over newer text (US-11 AC21). */
export function postInputSync(instanceId: string, payload: Draft | null): void {
  if (!payload) {
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = pendingInput = null;
    return;
  }
  // A background tab can run this frame long after an erase in another tab.
  pendingInput = { instanceId, payload, type: 'input', ts: Date.now() };
  if (rafId !== null) return;
  rafId = requestAnimationFrame(() => {
    rafId = null;
    if (pendingInput) postSync(pendingInput);
    pendingInput = null;
  });
}
