/**
 * US-04 AC8: moving a saved blood test, as one named state. The page picks a
 * day, the panel asks about each clash, Move writes and the write lands. The
 * plan itself is not held here: the panel reads it from the record each render,
 * so a record change underneath shows at once. Words stay with the panel.
 */
import type { MoveKeep, MoveRejection } from './record-edits';

/** How a write ended that leaves the panel open. */
export type MoveFailure = { status: 'invalid'; refusal: MoveRejection } | { status: 'error' };
/** How a write ended: `ok` and `changed` close the panel. */
export type MoveLanding = { status: 'ok' } | { status: 'changed' } | MoveFailure;

/** `opened` counts panels opened on this page, so a write lands only on the panel that pressed it. */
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
      // The same day again keeps the panel as it is, mid-write too.
      if (panel && panel.from === event.from && panel.to === event.to) return state;
      return { phase: 'open', opened: openedOf(state) + 1, from: event.from, to: event.to, answers: {}, failure: null };
    case 'answer':
      // Answers still change while the write runs; the write took the answers at the press.
      return panel ? { ...panel, answers: { ...panel.answers, [event.heldId]: event.keep } } : state;
    case 'press':
      if (state.phase !== 'open') return state;
      return { phase: 'saving', opened: state.opened, from: state.from, to: state.to, answers: state.answers };
    case 'landed':
      // A write that moved, or found the test changed, closes whatever panel is open now.
      if (event.outcome.status === 'ok' || event.outcome.status === 'changed') {
        return state.phase === 'unasked' ? state : { phase: 'closed', opened: state.opened };
      }
      // A failure reaches only the panel that pressed, if it is still the one open.
      if (state.phase !== 'saving' || state.opened !== event.opened) return state;
      return { phase: 'open', opened: state.opened, from: state.from, to: state.to, answers: state.answers, failure: event.outcome };
    case 'close':
      // Cancel waits while the write runs.
      return state.phase === 'open' ? { phase: 'closed', opened: state.opened } : state;
  }
}
