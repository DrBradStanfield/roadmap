import type { CorrectStatus } from '../storage/roadmap-store';
import { saveErrorText } from './value-cell-state';

// US-05 AC3. Once the first question appears, its live region stays mounted.
// Each row can have one result. Keeping or saving replaces any refusal.
type Result = 'answered' | { refusal: string };
type Outcome =
  | { kind: 'answered' | 'changed'; focus: string | undefined; announcement: string }
  | { kind: 'refused'; focus: string };
export type LpaCheckState = { results: ReadonlyMap<string, Result> } & (
  | { phase: 'unasked' }
  | { phase: 'idle' }
  | { phase: 'saving'; rowId: string }
  | { phase: 'cooling'; outcome: Outcome }
);

type Answer = { rowId: string; nextId: string | undefined; day: string };
export type LpaCheckEvent =
  | { type: 'shown' }
  | ({ type: 'kept' } & Answer)
  | { type: 'correcting'; rowId: string }
  | ({ type: 'settled'; status: CorrectStatus } & Answer)
  | { type: 'cooled' };

export const LPA_CHECK_START: LpaCheckState = { phase: 'unasked', results: new Map() };
// Rest every button so a double click can't answer the notice that moved into place.
export const LPA_CHECK_COOL_MS = 600;

export function transition(state: LpaCheckState, event: LpaCheckEvent): LpaCheckState {
  const { results } = state;
  switch (event.type) {
    case 'shown':
      return state.phase === 'unasked' ? { phase: 'idle', results } : state;
    case 'cooled':
      return state.phase === 'cooling' ? { phase: 'idle', results } : state;
    case 'correcting': {
      if (state.phase !== 'idle' || results.get(event.rowId) === 'answered') return state;
      const retry = new Map(results);
      retry.delete(event.rowId);
      return { phase: 'saving', rowId: event.rowId, results: retry };
    }
    case 'kept':
      if (state.phase !== 'idle' || results.get(event.rowId) === 'answered') return state;
      break;
    case 'settled': {
      if (state.phase !== 'saving' || state.rowId !== event.rowId) return state;
      if (event.status === 'changed') {
        // The re-read removes the notice. Say why where the message outlives it.
        return { phase: 'cooling', results, outcome: {
          kind: 'changed', focus: event.nextId, announcement: 'This result changed on another device. Nothing was saved.',
        } };
      }
      if (event.status !== 'ok') {
        return {
          phase: 'cooling', results: new Map(results).set(event.rowId, { refusal: saveErrorText(event.status) }),
          outcome: { kind: 'refused', focus: event.rowId },
        };
      }
      break;
    }
  }
  // Name the day so consecutive answers read differently.
  const announcement = event.type === 'kept'
    ? `Kept the result from ${event.day} as saved.`
    : `Saved the result from ${event.day}.`;
  return {
    phase: 'cooling', results: new Map(results).set(event.rowId, 'answered'),
    outcome: { kind: 'answered', focus: event.nextId, announcement },
  };
}
