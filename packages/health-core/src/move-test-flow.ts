// Read the plan from the record each render so a record change shows at once.
import type { MoveKeep, MoveRejection } from './record-edits';

export type MoveFailure = { status: 'invalid'; refusal: MoveRejection } | { status: 'error' };
export type MoveLanding = { status: 'ok' } | { status: 'changed' } | MoveFailure;

// `opened` counts panels opened on this page. Only failures are tied to the panel that pressed.
export type MoveTestState =
  | { phase: 'unasked' }
  | { phase: 'closed'; opened: number }
  | { phase: 'open'; opened: number; from: string; to: string; answers: MoveKeep; failure: MoveFailure | null }
  | { phase: 'saving'; opened: number; from: string; to: string; answers: MoveKeep };

export type MoveTestEvent =
  | { type: 'pick'; from: string; to: string }
  | { type: 'answer'; heldId: string; keep: 'moving' | 'held' }
  | { type: 'press' }
  | { type: 'landed'; opened: number; outcome: MoveLanding }
  | { type: 'close' };

export const MOVE_UNASKED: MoveTestState = { phase: 'unasked' };

const openedOf = (state: MoveTestState) => (state.phase === 'unasked' ? 0 : state.opened);

export function transition(state: MoveTestState, event: MoveTestEvent): MoveTestState {
  const panel = state.phase === 'open' || state.phase === 'saving' ? state : null;
  switch (event.type) {
    case 'pick':
      if (panel && panel.from === event.from && panel.to === event.to) return state;
      return { phase: 'open', opened: openedOf(state) + 1, from: event.from, to: event.to, answers: {}, failure: null };
    case 'answer':
      // Answers still change while the write runs. The write uses the answers at the press.
      return panel ? { ...panel, answers: { ...panel.answers, [event.heldId]: event.keep } } : state;
    case 'press':
      if (state.phase !== 'open') return state;
      return { phase: 'saving', opened: state.opened, from: state.from, to: state.to, answers: state.answers };
    case 'landed':
      if (event.outcome.status === 'ok' || event.outcome.status === 'changed') {
        // The same state while nothing is open, so the page does not take the focus again.
        return panel ? { phase: 'closed', opened: panel.opened } : state;
      }
      if (state.phase !== 'saving' || state.opened !== event.opened) return state;
      return { phase: 'open', opened: state.opened, from: state.from, to: state.to, answers: state.answers, failure: event.outcome };
    case 'close':
      return state.phase === 'open' ? { phase: 'closed', opened: state.opened } : state;
  }
}
