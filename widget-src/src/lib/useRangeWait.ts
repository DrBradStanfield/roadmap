import { useEffect, useReducer } from 'react';
import { ADVANCE_PAUSE_MS } from '@roadmap/health-core/bp-advance';

const settled = { kind: 'settled' } as const;
type Typing = { kind: 'typing'; key: string; text: string };
type Wait = typeof settled | Typing;
type Event = Wait | { kind: 'expired'; held: Typing };

export function transition(state: Wait, event: Event): Wait {
  if (event.kind === 'expired') return state === event.held ? settled : state;
  return event;
}

// A question can also settle on a pause, only for the boxes it is about. Other fields wait for blur or Enter.
export function useRangeWait(question?: string | null, about?: readonly string[]) {
  const [held, send] = useReducer(transition, settled);
  useEffect(() => {
    if (!question || held.kind !== 'typing' || (about && !about.includes(held.key))) return;
    const timer = window.setTimeout(() => send({ kind: 'expired', held }), ADVANCE_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [held, question]);
  return {
    typed: (key: string, text: string, couldFit: boolean) => send(couldFit ? { kind: 'typing', key, text } : settled),
    settle: () => send(settled),
    waits: (key: string, text?: string) => held.kind === 'typing' && held.key === key && (text === undefined || text === held.text),
  };
}
