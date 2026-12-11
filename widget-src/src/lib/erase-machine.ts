/**
 * The erase machine's effects and the page's one copy of its state. The pure
 * state and `transition`, and every rule they keep, live in health-core
 * (packages/health-core/src/erase-machine.ts); this file runs what it returns.
 */

import { initialEraseState, transition, type EraseEffect, type EraseEvent, type EraseIdentity, type EraseState } from '@roadmap/health-core/erase-machine';

/** What the page does for each effect; the hook supplies them. */
export interface EraseDoors {
  clearDrafts: () => void;
  forget: () => void;
  read: (id: number) => void;
  rereadRefused: () => void;
  countRemoteChange: () => void;
  alertRefused: () => void;
  sayOutcome: (message: string) => void;
}

/** The one place effects run, in the order the transition lists them. */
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

/** The erase state's only copy, synchronous; the page's tree reads it through its listener (hooks/useErase.ts). */
export interface EraseStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => EraseState;
  /** Step the state, tell subscribers, then run the effects; answers them. */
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

/** A save the store refused: `news`, said once per erase (the alertRefused
 *  door said it), and `reads`: the machine re-read a heard erase itself (Q3),
 *  so the caller does not read again. */
export function refusal(store: EraseStore, askedUnder: EraseIdentity): { news: boolean; reads: boolean } {
  const effects = store.dispatch({ type: 'refused', askedUnder });
  return { news: effects.some(effect => effect.type === 'alert-refused'), reads: effects.some(effect => effect.type === 'read') };
}
