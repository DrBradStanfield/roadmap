/**
 * The store-wide bubble's chat code, loaded on the bubble's first press (US-15 AC98),
 * as one state changed only by `transition`. Web only: the iPhone app has no bubble
 * and loads no code on demand.
 *
 * - idle: drawn, nothing loaded (or the last load failed: the next press tries again).
 * - loading: a press started the load; more presses wait for it, so it loads once and
 *   the chat opens once, on the first press.
 * - ready: loaded; each press opens the chat at once.
 */
export type ChatLoad<Chat> =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; chat: Chat };

export type ChatLoadEvent<Chat> =
  | { type: 'press' }
  | { type: 'loaded'; chat: Chat }
  | { type: 'failed' };

/** What the loader does after a step: start the load, open the chat, or nothing. */
export type ChatLoadEffect = 'load' | 'open' | null;

export function transition<Chat>(state: ChatLoad<Chat>, event: ChatLoadEvent<Chat>): { state: ChatLoad<Chat>; effect: ChatLoadEffect } {
  switch (state.kind) {
    case 'idle':
      return event.type === 'press' ? { state: { kind: 'loading' }, effect: 'load' } : { state, effect: null };
    case 'loading':
      if (event.type === 'loaded') return { state: { kind: 'ready', chat: event.chat }, effect: 'open' };
      if (event.type === 'failed') return { state: { kind: 'idle' }, effect: null };
      return { state, effect: null };
    case 'ready':
      return { state, effect: event.type === 'press' ? 'open' : null };
  }
}

/** The chunk `file` beside the entry at `entryUrl` (any query or hash dropped), under `?retry=n`: a
 *  browser keeps a failed module URL failed, so a retry needs a new one. String-built, since Vite
 *  would bundle a `new URL(…, import.meta.url)`. */
export function retryUrl(entryUrl: string, file: string, n: number): string {
  return `${entryUrl.replace(/[^/?#]*([?#].*)?$/, '')}${file}?retry=${n}`;
}
