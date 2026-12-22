// The timer only feeds the `expired` event. It never holds the mode.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Key } from '@roadmap/health-core/chat-turn';
import { IDLE, nextExpiry, othersReplyIn, othersSending, transition, type BusyEvent } from './chatBusy';

export { REMOTE_PENDING_MS } from './chatBusy';

export interface RemotePost { sending: boolean | undefined; shows: boolean; asked: Key | undefined; shown: Key | undefined }

export function useChatBusy() {
  // Send must read the same state as render, even before the re-render.
  const [box] = useState(() => {
    let current = IDLE;
    const listeners = new Set<() => void>();
    return {
      get: () => current,
      subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
      apply: (e: BusyEvent) => { current = transition(current, e); listeners.forEach((l) => l()); },
    };
  });
  const state = useSyncExternalStore(box.subscribe, box.get);
  const { apply } = box;
  const othersBusyNow = useCallback(() => othersSending(box.get()), [box]);
  /** An older bundle's wait ends with this tab's send. */
  const ownEnded = useCallback(() => apply({ type: 'own-ended' }), [apply]);
  /** `local` is the chat shown here after the mirror. */
  const onRemote = useCallback((from: string, post: RemotePost, local: Key) => apply({ type: 'post', from, ...post, local, now: Date.now() }), [apply]);
  const until = nextExpiry(state);
  useEffect(() => {
    if (until === null) return;
    // The timer uses a monotonic clock. The wait must end even if the wall clock lags.
    const timer = setTimeout(() => apply({ type: 'expired', now: Math.max(Date.now(), until) }), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until, apply]);
  return {
    othersBusy: othersSending(state),
    /** Another tab's reply asked in the chat shown here. */
    othersReplyIn: (shown: Key) => othersReplyIn(state, shown),
    othersBusyNow, ownEnded, onRemote,
  };
}
