import { useEffect, useRef } from 'react';
import { ADVANCE_PAUSE_MS } from '@roadmap/health-core/bp-advance';

type Pending =
  | { phase: 'idle' }
  | { phase: 'waiting'; from: Element | null; generation: symbol }
  | { phase: 'nextFrame'; generation: symbol };
type AdvanceEvent =
  | { type: 'request'; ambiguous: boolean; frame: boolean; from: Element | null; generation: symbol }
  | { type: 'cancel' }
  | { type: 'expiry'; generation: symbol; focused: Element | null }
  | { type: 'frame'; generation: symbol };
type Effect = 'cancel' | 'schedule' | 'advance';
const idle: Pending = { phase: 'idle' };

export function transition(state: Pending, event: AdvanceEvent): { state: Pending; effects: Effect[] } {
  switch (event.type) {
    case 'request':
    case 'cancel': {
      const effects: Effect[] = state.phase === 'idle' ? [] : ['cancel'];
      if (event.type === 'cancel') return { state: idle, effects };
      const { ambiguous, frame, from, generation } = event;
      if (ambiguous) return { state: { phase: 'waiting', from, generation }, effects: [...effects, 'schedule'] };
      if (frame) return { state: { phase: 'nextFrame', generation }, effects: [...effects, 'schedule'] };
      return { state: idle, effects: [...effects, 'advance'] };
    }
    // Focus may leave and return before expiry. A remounted field is a different element.
    case 'expiry':
      if (state.phase === 'waiting' && state.generation === event.generation) {
        return { state: idle, effects: event.focused === state.from ? ['advance'] : [] };
      }
      break;
    case 'frame':
      if (state.phase === 'nextFrame' && state.generation === event.generation) {
        return { state: idle, effects: ['advance'] };
      }
  }
  return { state, effects: [] };
}

// Set ambiguous when another digit could still give a valid value. Pass null to cancel.
// Each call cancels the previous move, including one deferred by frame.
export function useAutoAdvance(frame = false): (opts: { ambiguous: boolean; advance: () => void } | null) => void {
  const runner = useRef<{ state: Pending; cancelHandle?: () => void }>({ state: idle });

  function send(event: AdvanceEvent, advance: () => void) {
    const previous = runner.current;
    const { state, effects } = transition(previous.state, event);
    if (state === previous.state && !effects.length) return;
    // Consume the handle before advance, which may itself schedule another move.
    runner.current = { state };
    for (const effect of effects) {
      if (effect === 'cancel') previous.cancelHandle?.();
      else if (effect === 'advance') advance();
      else if (state.phase === 'waiting') {
        const timer = setTimeout(() => send({
          type: 'expiry', generation: state.generation, focused: document.activeElement,
        }, advance), ADVANCE_PAUSE_MS);
        runner.current.cancelHandle = () => clearTimeout(timer);
      } else if (state.phase === 'nextFrame') {
        const raf = requestAnimationFrame(() => send({ type: 'frame', generation: state.generation }, advance));
        runner.current.cancelHandle = () => cancelAnimationFrame(raf);
      }
    }
  }

  const cancel = () => send({ type: 'cancel' }, () => {});
  useEffect(() => cancel, []);
  return (opts) => {
    if (!opts) return cancel();
    send({
      type: 'request', ambiguous: opts.ambiguous, frame, generation: Symbol(),
      from: opts.ambiguous ? document.activeElement : null,
    }, opts.advance);
  };
}

export function weightAdvance(text: string, value: number | undefined, range: { min: number; max: number }, advance: () => void) {
  if (value === undefined || value < range.min || value > range.max || !/^\d{2,3}([.,]\d)?$/.test(text)) return null;
  return { ambiguous: /^\d+$/.test(text) && value < range.max, advance };
}
