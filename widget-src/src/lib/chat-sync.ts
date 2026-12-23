import { loggedOffSinceLoad, logOffIdAtLoad } from './storage';
import type { Key } from '@roadmap/health-core/chat-turn';
import type { ChatConversation, ChatMessage } from './chat-api';

const CHANNEL_NAME = 'hr_chat_sync';

interface Draft { text: string; cut?: boolean; erase?: string }

export type SyncMessage =
  | { instanceId: string; type: 'draft-erased'; payload: { erase: string }; ts: number }
  | { instanceId: string; type: 'input'; payload: Draft; ts: number }
  // `sending` is the sender's own send in flight. `isLoading` includes other tabs' sends.
  // Read `isLoading` only when an older bundle omits `sending`.

  // `loaded` false means `messages` are not history. Absent means they are.
  // `asked` is the chat key for the sender's pending turn. `shown` is the chat key on display.
  | { instanceId: string; type: 'state'; payload: { conversations: ChatConversation[]; activeConversationId: string | null; messages: ChatMessage[]; isLoading: boolean; sending?: boolean; asked?: Key; shown?: Key; loaded?: boolean; error: string | null }; ts: number }
  | { instanceId: string; type: 'thread-new'; payload: Record<string, never>; ts: number }
  | { instanceId: string; type: 'thread-deleted'; payload: { id: string }; ts: number };

export function generateInstanceId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

let channel: BroadcastChannel | null = null;
const listeners = new Set<(e: MessageEvent) => void>();
// Number of pagehide events, with or without a channel.
let hides = 0;

// A cancelled departure must keep sync. A page restored from the back-forward cache needs a new channel.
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
    // Firefox throws a SecurityError when the site's storage is blocked.
    try { channel = new BroadcastChannel(CHANNEL_NAME); } catch { return null; }
    for (const listener of listeners) channel.addEventListener('message', listener);
  }
  return channel;
}

export function postSync(msg: SyncMessage): void {
  const data = logOffIdAtLoad === null ? msg : { ...msg, generation: logOffIdAtLoad };
  getChannel()?.postMessage(data);
  // A channel never delivers to its own sender. Same-page receivers share the sender's object.
  // Ignore your own instanceId and never mutate a message.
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

let rafId: number | null = null;
let pendingInput: Extract<SyncMessage, { type: 'input' }> | null = null;

/** Pass null after an erase to avoid broadcasting a blank over newer text. */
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
