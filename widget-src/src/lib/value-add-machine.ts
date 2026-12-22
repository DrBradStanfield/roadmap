// Callers must guard submits with a synchronous claim (lib/sync-claim).
// A second submit in the same render sees no state set by the first.
import type { CorrectStatus } from '../storage/roadmap-store';
import { saveErrorText } from './value-cell-state';

export const ADD_UNIT_CHANGED = 'The unit changed, so your value was not saved. Type it again in the new unit.';

export type AddForm =
  | { kind: 'ready'; message: string | null }
  // `unitChanged` means the old text was cleared during the save.
  // Text typed since is in the new unit, so an edit clears the flag.
  | { kind: 'saving'; unitChanged: boolean };

export type AddEvent =
  | { type: 'edited' } // Typed or picked a day.
  | { type: 'faulted'; message: string } // Local check failed. Nothing sent.
  | { type: 'sent' }
  | { type: 'settled'; why: Exclude<CorrectStatus, 'ok'> | null } // First refusal or none.
  | { type: 'threw' } // The save or the weight answer before it threw.
  | { type: 'unitChanged' };

export const ADD_READY: AddForm = { kind: 'ready', message: null };

// The same state back means the event changed nothing.
export function transition(state: AddForm, event: AddEvent): AddForm {
  if (state.kind === 'ready') {
    switch (event.type) {
      case 'edited': return state.message === null ? state : ADD_READY;
      case 'faulted': return { kind: 'ready', message: event.message };
      case 'sent': return { kind: 'saving', unitChanged: false };
      case 'unitChanged': return { kind: 'ready', message: ADD_UNIT_CHANGED };
      default: return state;
    }
  }
  switch (event.type) {
    case 'settled':
      if (event.why === null) return ADD_READY;
      return { kind: 'ready', message: state.unitChanged ? ADD_UNIT_CHANGED : saveErrorText(event.why) };
    case 'threw': return state.unitChanged ? { kind: 'ready', message: ADD_UNIT_CHANGED } : ADD_READY;
    case 'unitChanged': return state.unitChanged ? state : { kind: 'saving', unitChanged: true };
    case 'edited': return state.unitChanged ? { kind: 'saving', unitChanged: false } : state;
    default: return state;
  }
}
