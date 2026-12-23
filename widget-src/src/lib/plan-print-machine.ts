// `bottom` is Save as PDF. `blocked` identifies the button whose window was refused.
// `opened` remembers any window opened for this record until `forget` on erase.
export type PdfButton = 'bottom' | 'capture';

export type PrintState =
  | { phase: 'idle'; blocked: PdfButton | null; opened: boolean }
  // Copy the hidden report during the click in `drawing`. `building` uses that copy.
  | { phase: 'drawing' | 'building'; at: PdfButton; opened: boolean };

export type PrintEvent =
  | { type: 'press'; at: PdfButton }
  | { type: 'copied' }
  // Every try must end in `built` or later presses stay ignored. On throw send opened: false.
  | { type: 'built'; opened: boolean }
  | { type: 'planGone' }
  | { type: 'forget' };

export const PRINT_START: PrintState = { phase: 'idle', blocked: null, opened: false };

// The same state back means the event changed nothing, including a refused press.
export function transition(state: PrintState, event: PrintEvent): PrintState {
  switch (event.type) {
    case 'press':
      return state.phase === 'idle' ? { phase: 'drawing', at: event.at, opened: state.opened } : state;
    case 'copied':
      return state.phase === 'drawing' ? { ...state, phase: 'building' } : state;
    case 'built':
      return state.phase === 'idle' ? state
        : { phase: 'idle', blocked: event.opened ? null : state.at, opened: state.opened || event.opened };
    case 'planGone':
      return state.phase === 'idle' && state.blocked ? { ...state, blocked: null } : state;
    case 'forget':
      return state.opened ? { ...state, opened: false } : state;
  }
}
