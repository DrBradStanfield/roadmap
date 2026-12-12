// US-62 AC12. Safari can blur a field without focusing the button pressed inside.
export type AboutCardFocus = { phase: 'idle' } | { phase: 'pressed' } | { phase: 'awaitingOutside' };
export type FocusEvent = 'press' | 'release' | 'focusInside' | 'blurOutside' | 'blurWithoutTarget' | 'outside';

const idle = { phase: 'idle' } as const;

export function transition(state: AboutCardFocus, event: FocusEvent): [AboutCardFocus, 'leave'?] {
  switch (event) {
    case 'press': return [state.phase === 'awaitingOutside' ? state : { phase: 'pressed' }];
    case 'release': return [state.phase === 'pressed' ? idle : state];
    case 'focusInside': return [idle];
    case 'blurOutside': return [idle, 'leave'];
    case 'blurWithoutTarget': return state.phase === 'idle' ? [idle, 'leave'] : [{ phase: 'awaitingOutside' }];
    case 'outside': return state.phase === 'awaitingOutside' ? [idle, 'leave'] : [state];
  }
}
