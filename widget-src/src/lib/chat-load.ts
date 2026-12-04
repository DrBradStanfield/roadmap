/**
 * The storefront chat's code, loaded once per page on the bubble's intent or press or for
 * the panel (US-15 AC98), as one state changed only by `transition`. Web only: the iPhone
 * app has no bubble and loads no code on demand.
 *
 * - idle: nothing asked for yet.
 * - loading: a load is on its way. `want` says what waits for it: the panel, and a press
 *   (with what had the focus then). A waiting press shows the bubble busy. `failures` counts
 *   the loads that failed before; it is this load's attempt number.
 * - failed: the last load failed (or the chat could not be made). What waited is kept for the panel, not
 *   for a press: busy clears and the bubble is usable; hovering does not retry, a press does.
 * - ready: loaded; each press opens the chat at once.
 *
 * Whether the chat is open is not here: while it is open the bubble is off the page, so it
 * cannot be pressed (the loader reads that from the DOM to re-measure the bubble's lift).
 */
export interface Want<Focus> {
  panel: boolean;
  press: { focus: Focus } | null;
}

export type ChatLoad<Code, Focus> =
  | { kind: 'idle' }
  | { kind: 'loading'; failures: number; want: Want<Focus> }
  | { kind: 'failed'; failures: number; panel: boolean }
  | { kind: 'ready'; code: Code };

export type ChatLoadEvent<Code, Focus> =
  | { type: 'intent' }
  | { type: 'press'; focus: Focus }
  | { type: 'panel' }
  | { type: 'cancel' } // Escape on the bubble while a press waits
  | { type: 'loaded'; code: Code; focus: Focus }
  | { type: 'failed' };

/** What the loader does after a step, in order. `report`: the load landed after `failures` failed ones. */
export type ChatLoadEffect =
  | { type: 'load'; attempt: number }
  | { type: 'mount-panel' }
  | { type: 'open' }
  | { type: 'report'; failures: number; by: 'bubble' | 'panel' };

type Step<Code, Focus> = { state: ChatLoad<Code, Focus>; effects: ChatLoadEffect[] };

const NOTHING: Want<never> = { panel: false, press: null };

export function transition<Code, Focus>(state: ChatLoad<Code, Focus>, event: ChatLoadEvent<Code, Focus>): Step<Code, Focus> {
  const same = { state, effects: [] };
  const load = (failures: number, want: Want<Focus>): Step<Code, Focus> =>
    ({ state: { kind: 'loading', failures, want }, effects: [{ type: 'load', attempt: failures }] });
  switch (state.kind) {
    case 'idle':
      if (event.type === 'intent') return load(0, NOTHING);
      if (event.type === 'press') return load(0, { panel: false, press: { focus: event.focus } });
      if (event.type === 'panel') return load(0, { panel: true, press: null });
      return same;
    case 'loading': {
      const { want, failures } = state;
      // The first press's focus is kept; more presses wait for the same load.
      if (event.type === 'press' && !want.press) return { state: { ...state, want: { ...want, press: { focus: event.focus } } }, effects: [] };
      if (event.type === 'panel') return { state: { ...state, want: { ...want, panel: true } }, effects: [] };
      if (event.type === 'cancel') return { state: { ...state, want: { ...want, press: null } }, effects: [] };
      if (event.type === 'failed') return { state: { kind: 'failed', failures: failures + 1, panel: want.panel }, effects: [] };
      if (event.type === 'loaded') {
        const effects: ChatLoadEffect[] = [];
        if (want.panel) effects.push({ type: 'mount-panel' });
        // A press opens only if the focus is still where it was: a person who moved on would get a
        // chat they cannot find (it has no focus trap, and Escape works only inside it).
        if (want.press && want.press.focus === event.focus) effects.push({ type: 'open' });
        if (failures > 0) effects.push({ type: 'report', failures, by: want.press || !want.panel ? 'bubble' : 'panel' });
        return { state: { kind: 'ready', code: event.code }, effects };
      }
      return same;
    }
    case 'failed':
      if (event.type === 'press') return load(state.failures, { panel: state.panel, press: { focus: event.focus } });
      return same;
    case 'ready':
      return event.type === 'press' ? { state, effects: [{ type: 'open' }] } : same;
  }
}
