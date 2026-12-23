import type { Key } from '@roadmap/health-core/chat-turn';

// A tab closed mid-reply never sends an end. Expire its lock after its last update.
export const REMOTE_PENDING_MS = 5 * 60_000;

// Legacy posts lack sending and may mirror another tab's reply. Any tab's end clears their waits.
// A null asked locks Send without showing dots.
export type RemoteSend =
  | { phase: 'sending'; asked: Key | null; until: number }
  | { phase: 'legacy'; until: number };

export interface BusyState {
  sends: Readonly<Record<string, RemoteSend>>;
  // local mirrors chat key from tab `from` as of its latest post.
  mirror: { local: Key; from: string; key: Key } | null;
}

export type BusyEvent =
  // local is the chat shown here after mirroring. now is this tab's receipt time in ms.
  | { type: 'post'; from: string; sending: boolean | undefined; shows: boolean; asked: Key | undefined; shown: Key | undefined; local: Key; now: number }
  | { type: 'own-ended' }
  | { type: 'expired'; now: number };

export const IDLE: BusyState = { sends: {}, mirror: null };

const keep = (sends: BusyState['sends'], ok: (r: RemoteSend) => boolean) =>
  Object.fromEntries(Object.entries(sends).filter(([, r]) => ok(r)));

export function transition(s: BusyState, e: BusyEvent): BusyState {
  switch (e.type) {
    case 'post': {
      const { [e.from]: _was, ...rest } = s.sends;
      const mirror = e.shown ? { local: e.local, from: e.from, key: e.shown } : null;
      // Use this tab's clock for until to avoid clock skew between tabs.
      const until = e.now + REMOTE_PENDING_MS;
      if (e.sending ?? e.shows) {
        const send: RemoteSend = e.sending === undefined ? { phase: 'legacy', until } : { phase: 'sending', asked: e.asked ?? null, until };
        return { sends: { ...rest, [e.from]: send }, mirror };
      }
      // A mirror (sending false, shows true) is no end.
      return { sends: e.shows ? rest : keep(rest, (r) => r.phase !== 'legacy'), mirror };
    }
    case 'own-ended': return { ...s, sends: keep(s.sends, (r) => r.phase !== 'legacy') };
    case 'expired': return { ...s, sends: keep(s.sends, (r) => r.until > e.now) };
  }
}

export const othersSending = (s: BusyState): boolean => Object.keys(s.sends).length > 0;

// A thread: key names the same chat in every tab. A new: key is the sender's own
// and matches only while this tab mirrors that chat.
export function othersReplyIn(s: BusyState, shown: Key): boolean {
  return Object.entries(s.sends).some(([from, r]) => r.phase === 'sending' && r.asked !== null && (r.asked.startsWith('thread:')
    ? r.asked === shown
    : s.mirror?.local === shown && s.mirror.from === from && s.mirror.key === r.asked));
}

export function nextExpiry(s: BusyState): number | null {
  const ends = Object.values(s.sends).map((r) => r.until);
  return ends.length ? Math.min(...ends) : null;
}
