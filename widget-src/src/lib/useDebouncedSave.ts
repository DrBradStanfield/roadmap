// Scheduling replaces any pending save.

import { useEffect, useRef } from 'react';

export interface DebouncedSave<F extends () => void = () => void> {
  schedule(fn: F): void;
  flush(): void;
  cancel(): void;
  // Run `fn` now, cancelling any pending save. `flush()` does nothing on an empty queue.
  commit(fn: () => void): void;
  // Removes the waiting fn without running it. The caller must run it.
  take(): F | null;
}

type Save = () => void;
// Each schedule creates a unique cancellation closure, even if the timer ID is reused.
type Generation = () => void;
type Queue<F extends Save> = { phase: 'empty' } | { phase: 'waiting'; fn: F; generation: Generation };
type Event<F extends Save> =
  | { type: 'schedule'; fn: F; generation: Generation }
  | { type: 'expiry'; generation: Generation }
  | { type: 'commit'; fn: Save }
  | { type: 'flush' | 'cancel' | 'take' };

export function transition<F extends Save>(state: Queue<F>, event: Event<F>): {
  state: Queue<F>; cancel?: Generation; run?: Save; take?: F;
} {
  if (event.type === 'expiry' && (state.phase === 'empty' || state.generation !== event.generation)) {
    return { state };
  }
  const empty = { phase: 'empty' } as const;
  const cancel = state.phase === 'waiting' ? state.generation : undefined;
  const pending = state.phase === 'waiting' ? state.fn : undefined;
  switch (event.type) {
    case 'schedule': return { state: { phase: 'waiting', fn: event.fn, generation: event.generation }, cancel };
    case 'commit': return { state: empty, cancel, run: event.fn };
    case 'cancel': return { state: empty, cancel };
    case 'take': return { state: empty, cancel, take: pending };
    case 'expiry':
    case 'flush': return { state: empty, cancel, run: pending };
  }
}

export function createDebouncedSave<F extends Save = Save>(delayMs: number): DebouncedSave<F> {
  let queue: Queue<F> = { phase: 'empty' };

  function send(event: Event<F>) {
    const { state, cancel, run, take } = transition(queue, event);
    queue = state;
    cancel?.();
    run?.();
    return take ?? null;
  }

  return {
    schedule(fn) {
      const generation = () => clearTimeout(timer);
      const timer = setTimeout(() => send({ type: 'expiry', generation }), delayMs);
      send({ type: 'schedule', fn, generation });
    },
    flush() { send({ type: 'flush' }); },
    cancel() { send({ type: 'cancel' }); },
    commit(fn) { send({ type: 'commit', fn }); },
    take: () => send({ type: 'take' }),
  };
}

export function useDebouncedSave<F extends () => void = () => void>(delayMs: number = 500): DebouncedSave<F> {
  const ref = useRef<DebouncedSave<F> | null>(null);
  if (!ref.current) ref.current = createDebouncedSave<F>(delayMs);
  // Do NOT flush on unmount. The caller is responsible for the final save via beforeunload.
  useEffect(() => () => ref.current?.cancel(), []);
  return ref.current;
}
