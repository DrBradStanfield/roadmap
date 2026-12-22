import { initialEraseState, transition, type EraseEffect, type EraseEvent, type EraseIdentity, type EraseState } from '@roadmap/health-core/erase-machine';

export interface EraseDoors {
  clearDrafts: () => void;
  forget: () => void;
  read: (id: number) => void;
  rereadRefused: () => void;
  countRemoteChange: () => void;
  alertRefused: () => void;
  sayOutcome: (message: string) => void;
}

export function runEraseEffects(effects: readonly EraseEffect[], doors: EraseDoors): void {
  for (const effect of effects) {
    switch (effect.type) {
      case 'clear-drafts': doors.clearDrafts(); break;
      case 'forget': doors.forget(); break;
      case 'read': doors.read(effect.id); break;
      case 'reread-refused': doors.rereadRefused(); break;
      case 'count-remote-change': doors.countRemoteChange(); break;
      case 'alert-refused': doors.alertRefused(); break;
      case 'say-outcome': doors.sayOutcome(effect.message); break;
    }
  }
}

// Keep one synchronous erase state per page.
export interface EraseStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => EraseState;
  // Notify subscribers of state changes before running effects in transition order.
  // The returned effects have already run.
  dispatch: (event: EraseEvent) => readonly EraseEffect[];
}

export function createEraseStore(shown: EraseIdentity, doors: EraseDoors): EraseStore {
  let state = initialEraseState(shown);
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => state,
    dispatch(event) {
      const step = transition(state, event);
      if (step.state !== state) {
        state = step.state;
        for (const listener of [...listeners]) listener();
      }
      runEraseEffects(step.effects, doors);
      return step.effects;
    },
  };
}

// `news` means alertRefused ran, once per erase.
// `reads` means the machine requested a read. The caller must not read again.
export function refusal(store: EraseStore, askedUnder: EraseIdentity): { news: boolean; reads: boolean } {
  const effects = store.dispatch({ type: 'refused', askedUnder });
  return { news: effects.some(effect => effect.type === 'alert-refused'), reads: effects.some(effect => effect.type === 'read') };
}
