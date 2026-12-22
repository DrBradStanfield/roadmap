export interface Want<Focus> {
  panel: boolean;
  // A waiting press keeps the bubble busy and records focus at the latest press.
  press: { focus: Focus } | null;
}

// While loading, failures counts prior failures and doubles as the zero-based attempt number.
// After failure only the panel request survives. Only a press retries.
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

// Run effects in order. A report means the load succeeded after earlier failures.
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
      if (event.type === 'press') return { state: { ...state, want: { ...want, press: { focus: event.focus } } }, effects: [] };
      if (event.type === 'panel') return { state: { ...state, want: { ...want, panel: true } }, effects: [] };
      if (event.type === 'cancel') return { state: { ...state, want: { ...want, press: null } }, effects: [] };
      if (event.type === 'failed') return { state: { kind: 'failed', failures: failures + 1, panel: want.panel }, effects: [] };
      if (event.type === 'loaded') {
        const effects: ChatLoadEffect[] = [];
        if (want.panel) effects.push({ type: 'mount-panel' });
        // Focus must match the latest press. Chat has no focus trap and Escape works only inside it.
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
