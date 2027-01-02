// Measure pointer state and what the text would save when sending the event,
// never when scheduling it.
import { ERASE_IN_PROGRESS } from '@roadmap/health-core/erase';
import { CHANGE_NOT_SAVED } from './erase-copy';
import type { CorrectStatus } from '../storage/roadmap-store';
import type { CellUnit } from './blood-test-cell';

export const SAVE_ERRORS: Record<Exclude<Extract<CorrectStatus, string>, 'ok'>, string> = {
  erasing: ERASE_IN_PROGRESS,
  erased: CHANGE_NOT_SAVED,
  changed: 'This value changed on another device, so your edit was not saved.',
  invalid: 'That value is outside the range this record takes.',
  error: 'Could not save. Check your connection and try again.',
};
export const saveErrorText = (status: Exclude<CorrectStatus, 'ok'>) => typeof status === 'string' ? SAVE_ERRORS[status] : status.refused;

export const UNIT_CHANGED = 'The unit changed, so your edit was not saved. Type it again in the new unit.';
export const UNIT_FIRST = 'Not saved: choose the unit first, then type the value.';

// Save only against the original row and unit. openAt is the erase shown
// when the editor opened. Use it however late the save runs.
export type ValueCellState =
  | { kind: 'closed'; message?: string; refocus?: true; refused?: string } // refused goes when the shown value changes.
  | { kind: 'editing'; row: string; unit?: CellUnit; openAt: string; typed: string; error?: string; refocus?: true }
  | { kind: 'blurPending'; row: string; unit?: CellUnit; openAt: string; typed: string; error?: string; wait: 'delay' | 'press' | 'release' }
  | { kind: 'saving'; row: string; unit?: CellUnit; openAt: string; typed: string; how: 'enter' | 'leave' }
  | { kind: 'savingClosed' }; // A unit switch closed the editor while its save was pending.

// Let the neighbouring click run before saving. Cap the wait for release
// because a release can be lost.
export const WAIT_MS = { delay: 150, press: 1000, release: 0 } as const;

// unchanged includes empty text. A save value is in stored units.
// refused is why text left in the editor cannot be saved.
export type Verdict = { check: { question: string; stated: string } } | 'unitChanged' | 'unchanged' | 'unusable' | { refused: string } | { save: number };

export type ValueCellEvent =
  | { type: 'opened'; row: string; unit?: CellUnit; openAt: string; text: string }
  | { type: 'typed'; text: string }
  | { type: 'blurred' } // Focus left for anywhere except this row's unit control.
  | { type: 'focused' }
  | { type: 'delayDue'; pressed: boolean; verdict: Verdict } // pressed means a pointer is down.
  | { type: 'released' } // The last pointer came up.
  | { type: 'pressCapDue'; verdict: Verdict }
  | { type: 'releaseDue'; verdict: Verdict }
  | { type: 'pageHidden'; verdict: Verdict }
  | { type: 'escape' }
  | { type: 'submitted'; how: 'enter' | 'leave'; verdict: Verdict }
  | { type: 'result'; status: CorrectStatus; hadFocus: boolean } // hadFocus includes focus dropped to the page.
  | { type: 'unitSwitched'; hadFocus: boolean }
  | { type: 'shownChanged' }
  | { type: 'leftForUnit'; edited: boolean } // A press on or Tab to a unit control that governs this editor.
  | { type: 'refocused' };

// Send result after saving under the specified erase.
export type ValueCellEffect = { type: 'save'; row: string; value: number; erase: string };

export interface Step { state: ValueCellState; effects: ValueCellEffect[] }

export const CLOSED: ValueCellState = { kind: 'closed' };
const stay = (state: ValueCellState): Step => ({ state, effects: [] });
const closed = (message?: string, refocus = false): Step =>
  stay(message || refocus ? { kind: 'closed', ...(message ? { message } : {}), ...(refocus ? { refocus: true } : {}) } : CLOSED);

export const isOpen = (s: ValueCellState): s is Extract<ValueCellState, { typed: string }> =>
  s.kind === 'editing' || s.kind === 'blurPending' || s.kind === 'saving';

export const messageOf = (s: ValueCellState): string | undefined =>
  s.kind === 'closed' ? s.message ?? s.refused : s.kind === 'editing' || s.kind === 'blurPending' ? s.error : undefined;

function submit(s: Extract<ValueCellState, { kind: 'editing' | 'blurPending' }>, how: 'enter' | 'leave', verdict: Verdict): Step {
  if (verdict === 'unitChanged') return closed(UNIT_CHANGED, how === 'enter');
  if (verdict === 'unchanged') return closed(undefined, how === 'enter');
  if (verdict === 'unusable') return how === 'enter' ? stay(s) : closed();
  if ('check' in verdict) return stay({ kind: 'editing', row: s.row, unit: s.unit, openAt: s.openAt, typed: s.typed });
  if ('refused' in verdict) return verdict.refused ? stay({ kind: 'closed', refused: verdict.refused }) : closed();
  return { state: { kind: 'saving', row: s.row, unit: s.unit, openAt: s.openAt, typed: s.typed, how }, effects: [{ type: 'save', row: s.row, value: verdict.save, erase: s.openAt }] };
}

export function transition(state: ValueCellState, event: ValueCellEvent): Step {
  switch (state.kind) {
    case 'closed':
      if (event.type === 'opened') return stay({ kind: 'editing', row: event.row, unit: event.unit, openAt: event.openAt, typed: event.text });
      if (event.type === 'refocused' && state.refocus) return closed(state.message);
      if (event.type === 'shownChanged' && state.refused) return closed();
      return stay(state);
    case 'editing':
    case 'blurPending': {
      const { row, unit, openAt, typed, error } = state;
      const editing: ValueCellState = { kind: 'editing', row, unit, openAt, typed, ...(error ? { error } : {}) };
      const pending = (wait: 'delay' | 'press' | 'release'): Step => stay({ ...editing, kind: 'blurPending', wait });
      switch (event.type) {
        case 'unitSwitched': return closed(UNIT_CHANGED, event.hadFocus);
        case 'escape': return closed(undefined, true);
        case 'leftForUnit': return closed(event.edited ? UNIT_FIRST : undefined);
      }
      if (state.kind === 'editing') {
        switch (event.type) {
          case 'typed': return stay({ kind: 'editing', row, unit, openAt, typed: event.text });
          case 'blurred': return pending('delay');
          case 'submitted': return submit(state, event.how, event.verdict);
          case 'refocused': return state.refocus ? stay(editing) : stay(state);
          default: return stay(state); // pageHidden does not save text still being edited.
        }
      }
      switch (event.type) {
        case 'focused': return stay(editing);
        case 'delayDue':
          if (state.wait !== 'delay') return stay(state);
          return event.pressed ? pending('press') : submit(state, 'leave', event.verdict);
        case 'released': return state.wait === 'press' ? pending('release') : stay(state);
        case 'pressCapDue': return state.wait === 'press' ? submit(state, 'leave', event.verdict) : stay(state);
        case 'releaseDue': return state.wait === 'release' ? submit(state, 'leave', event.verdict) : stay(state);
        case 'pageHidden': return submit(state, 'leave', event.verdict);
        case 'submitted': return submit(state, event.how, event.verdict);
        default: return stay(state);
      }
    }
    case 'saving': {
      if (event.type === 'unitSwitched') return stay({ kind: 'savingClosed' });
      if (event.type !== 'result') return stay(state);
      const back = state.how === 'enter' && event.hadFocus;
      if (event.status === 'ok') return closed(undefined, back);
      if (event.status === 'changed') return closed(saveErrorText(event.status), back);
      return stay({ kind: 'editing', row: state.row, unit: state.unit, openAt: state.openAt, typed: state.typed, error: saveErrorText(event.status), ...(back ? { refocus: true } : {}) });
    }
    case 'savingClosed':
      if (event.type !== 'result') return stay(state);
      return closed(event.status === 'ok' ? undefined : saveErrorText(event.status));
  }
}
