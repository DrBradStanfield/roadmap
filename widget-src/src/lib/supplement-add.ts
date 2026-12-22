// `list` means visible. `held` tracks a list press until selection, cancellation or an outside press.
// iPhone blurs before click, so keep an empty search open while held.
export type SupplementAdd =
  | { phase: 'closed' }
  | { phase: 'open'; query: string; list: boolean; held: boolean };

export type SupplementAddEvent =
  | { type: 'opened' }
  | { type: 'focused' }
  | { type: 'typed'; query: string }
  | { type: 'pressedList' }
  | { type: 'pressCancelled' }
  | { type: 'pressedOutside' }
  // Focus left the search and its list together (relatedTarget outside the add box, or null).
  | { type: 'focusLeft' }
  | { type: 'escaped' }
  | { type: 'added' };

export const CLOSED: SupplementAdd = { phase: 'closed' };

export function transition(state: SupplementAdd, event: SupplementAddEvent): SupplementAdd {
  if (state.phase === 'closed') {
    return event.type === 'opened' ? { phase: 'open', query: '', list: false, held: false } : state;
  }
  switch (event.type) {
    case 'opened': return state;
    case 'focused': return state.list ? state : { ...state, list: true };
    case 'typed': return { ...state, query: event.query, list: true };
    case 'pressedList': return state.held ? state : { ...state, held: true };
    case 'pressCancelled': return state.held ? { ...state, held: false } : state;
    case 'pressedOutside': return state.list || state.held ? { ...state, list: false, held: false } : state;
    case 'focusLeft': return state.held || state.query.trim() ? state : CLOSED;
    case 'escaped':
    case 'added': return CLOSED;
  }
}
