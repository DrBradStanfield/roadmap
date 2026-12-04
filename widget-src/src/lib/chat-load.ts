/**
 * The store-wide bubble's chat code, loaded on intent or on the bubble's first press
 * (US-15 AC98), as one state changed only by `transition`. Web only: the iPhone app
 * has no bubble and loads no code on demand.
 *
 * - idle: drawn, nothing loaded.
 * - warming: a pointer or focus came to the bubble, so the load started; no press yet.
 * - loading: pressed, waiting for the code; the bubble shows it is busy. It keeps what had
 *   the focus at the press, so the chat takes the focus on opening only if that has not
 *   moved since (a person who moved on is not pulled back).
 * - failed: the last load failed; only a press tries again, so hovering does not retry.
 * - ready: loaded; each press opens the chat at once.
 */
export type ChatLoad<Chat, Focus> =
  | { kind: 'idle' }
  | { kind: 'warming' }
  | { kind: 'loading'; focus: Focus }
  | { kind: 'failed' }
  | { kind: 'ready'; chat: Chat };

export type ChatLoadEvent<Chat, Focus> =
  | { type: 'intent' }
  | { type: 'press'; focus: Focus }
  | { type: 'loaded'; chat: Chat; focus: Focus }
  | { type: 'failed' };

/** What the loader does after a step: start the load, open the chat (taking the focus or not), or nothing. */
export type ChatLoadEffect = { type: 'load' } | { type: 'open'; takeFocus: boolean } | null;

type Step<Chat, Focus> = { state: ChatLoad<Chat, Focus>; effect: ChatLoadEffect };

export function transition<Chat, Focus>(state: ChatLoad<Chat, Focus>, event: ChatLoadEvent<Chat, Focus>): Step<Chat, Focus> {
  const same = { state, effect: null };
  switch (state.kind) {
    case 'idle':
      if (event.type === 'intent') return { state: { kind: 'warming' }, effect: { type: 'load' } };
      if (event.type === 'press') return { state: { kind: 'loading', focus: event.focus }, effect: { type: 'load' } };
      return same;
    case 'warming':
      if (event.type === 'press') return { state: { kind: 'loading', focus: event.focus }, effect: null };
      if (event.type === 'loaded') return { state: { kind: 'ready', chat: event.chat }, effect: null };
      if (event.type === 'failed') return { state: { kind: 'failed' }, effect: null };
      return same;
    case 'loading':
      if (event.type === 'loaded') {
        return { state: { kind: 'ready', chat: event.chat }, effect: { type: 'open', takeFocus: event.focus === state.focus } };
      }
      if (event.type === 'failed') return { state: { kind: 'failed' }, effect: null };
      return same;
    case 'failed':
      if (event.type === 'press') return { state: { kind: 'loading', focus: event.focus }, effect: { type: 'load' } };
      return same;
    case 'ready':
      return event.type === 'press' ? { state, effect: { type: 'open', takeFocus: true } } : same;
  }
}

/** The chunk `file` beside the entry at `entryUrl` (any query or hash dropped), under `?retry=n`: a
 *  browser keeps a failed module URL failed, so a retry needs a new one. String-built, since Vite
 *  would bundle a `new URL(…, import.meta.url)`. */
export function retryUrl(entryUrl: string, file: string, n: number): string {
  return `${entryUrl.replace(/[^/?#]*([?#].*)?$/, '')}${file}?retry=${n}`;
}
