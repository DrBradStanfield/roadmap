export interface Timers<H> { readonly interval: H; readonly first: H | null }

// In `running` no tick is active. In `ticking` skip ticks that fall due.
// In `stopping` the last tick is finishing with no timers armed.
export type Lifecycle<H> =
  | { readonly kind: 'stopped' | 'stopping' }
  | { readonly kind: 'running' | 'ticking'; readonly timers: Timers<H> };

export type LifecycleEvent<H> =
  | { type: 'start'; timers: Timers<H> }
  | { type: 'stop' }
  | { type: 'due'; first: boolean } // True for the first timer, false for the interval.
  // Must fire when a tick ends, even on throw.
  | { type: 'done' };

export type Effect<H> =
  | { kind: 'none' }
  | { kind: 'tick' }
  | { kind: 'busy' }
  // On a refused start, clear only the new timers.
  | { kind: 'clear'; timers: Timers<H>; refused: boolean };

export interface Step<H> { state: Lifecycle<H>; effect: Effect<H> }

const NONE = { kind: 'none' } as const;

export function transition<H>(state: Lifecycle<H>, event: LifecycleEvent<H>): Step<H> {
  switch (event.type) {
    case 'start':
      if (state.kind === 'stopped') return { state: { kind: 'running', timers: event.timers }, effect: NONE };
      if (state.kind === 'stopping') return { state: { kind: 'ticking', timers: event.timers }, effect: NONE };
      return { state, effect: { kind: 'clear', timers: event.timers, refused: true } };
    case 'stop':
      if (state.kind === 'running') return { state: { kind: 'stopped' }, effect: { kind: 'clear', timers: state.timers, refused: false } };
      if (state.kind === 'ticking') return { state: { kind: 'stopping' }, effect: { kind: 'clear', timers: state.timers, refused: false } };
      return { state, effect: NONE };
    case 'due': {
      if (!('timers' in state)) return { state, effect: NONE };
      const timers = event.first ? { ...state.timers, first: null } : state.timers;
      if (state.kind === 'running') return { state: { kind: 'ticking', timers }, effect: { kind: 'tick' } };
      return { state: { kind: 'ticking', timers }, effect: { kind: 'busy' } };
    }
    case 'done':
      if (state.kind === 'ticking') return { state: { kind: 'running', timers: state.timers }, effect: NONE };
      if (state.kind === 'stopping') return { state: { kind: 'stopped' }, effect: NONE };
      return { state, effect: NONE };
  }
}
