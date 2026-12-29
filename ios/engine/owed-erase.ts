// The phone scopes this part of the marker to the connected account.
import * as z from '../../packages/health-core/src/zod';
import type { CloudNatives, Provider } from './cloud-adapters';

declare const __native: CloudNatives;

const owed = z.object({
  kind: z.literal('owed'), provider: z.enum(['google-drive', 'dropbox']),
  epoch: z.int().check(z.positive()), since: z.int(),
  failure: z.enum(['transient', 'definite', 'unknown']),
  delivery: z.enum(['refused', 'possible']),
});
type Owed = z.infer<typeof owed>;
type State = { kind: 'none'; failure?: Owed['failure'] } | Owed;
type Event =
  | { type: 'failed'; failure: Owed['failure']; writes: number }
  | { type: 'unsent'; provider: Provider; epoch: number; since: number; writes: number }
  | { type: 'verified'; epoch: number }
  | { type: 'cleared' };

export function transition(state: State, event: Event): State {
  switch (event.type) {
    case 'verified':
      return state.kind === 'owed' && event.epoch >= state.epoch ? { kind: 'none' } : state;
    case 'cleared':
      return state.kind === 'owed' ? { kind: 'none' } : state;
    case 'failed':
      if (state.kind === 'none') return { kind: 'none', failure: event.failure };
      return { ...state, failure: event.failure, delivery: event.writes ? 'possible' : state.delivery };
    case 'unsent':
      return {
        kind: 'owed', provider: event.provider, epoch: event.epoch, failure: state.failure ?? 'unknown',
        since: state.kind === 'owed' ? state.since : event.since,
        delivery: event.writes || (state.kind === 'owed' && state.delivery === 'possible') ? 'possible' : 'refused',
      };
  }
}

export function certainlyRefused(state: State): boolean {
  return state.kind === 'owed' && state.failure === 'definite' && state.delivery === 'refused';
}

export function readErase(provider?: Provider): State {
  const marker: { read?: string } = {};
  if (typeof __native !== 'undefined') __native.pending('get', marker);
  if (marker.read) {
    try {
      const saved = owed.parse(JSON.parse(marker.read));
      if (!provider || saved.provider === provider) return saved;
    } catch { /* Never act on an unreadable erase marker. */ }
  }
  return { kind: 'none' };
}

// The same state must have the same bytes after a relaunch.
function encode(state: State): string {
  return state.kind === 'owed' ? JSON.stringify(state, Object.keys(state).sort()) : '';
}

export function eraseFor(provider: Provider) {
  let state = readErase(provider);
  return (event?: Event): State => {
    if (!event) return state;
    const next = transition(state, event);
    if (next !== state && (state.kind === 'owed' || next.kind === 'owed')) {
      // A pass from an earlier session can finish after another erase.
      __native.pending('get', { expected: encode(state), write: encode(next) });
    }
    state = next;
    return state;
  };
}
