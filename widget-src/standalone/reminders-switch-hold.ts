import { SWITCH_HOLD_KEY as KEY } from '../src/lib/browser-keys';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../src/lib/storage';

// US-17 AC12. The hold runs from this page's cancel until the new enrolment lands.
// Until then the old row is a tombstone: a push would refill it, and a 404 would mark
// it cancelled when nobody chose that. A switch that never cancels holds nothing.
// The tombstone can outlive this page, and only the stored marker names its token;
// the page hold also works with storage blocked.
export type SwitchHold =
  | { kind: 'idle' }
  | { kind: 'holding'; onPage: true; matched: boolean }
  | { kind: 'holding'; onPage: false; matched: true };

type Decision = 'refusedRetry' | 'refused' | 'enrolled' | 'clearMarker' | 'newPage';
export type SwitchHoldEvent = Decision | 'started' | 'matched' | 'missed';

export const marked = (state: SwitchHold): boolean => state.kind === 'holding' && state.matched;
export const holdsPush = (state: SwitchHold, switched: boolean): boolean => switched && state.kind === 'holding';

export function switchHoldTransition(state: SwitchHold, event: SwitchHoldEvent): SwitchHold {
  const onPage = state.kind === 'holding' && state.onPage;
  switch (event) {
    case 'matched':
      return { kind: 'holding', onPage, matched: true };
    case 'missed':
    case 'clearMarker':
      return onPage ? { kind: 'holding', onPage, matched: false } : { kind: 'idle' };
    case 'started':
    case 'refusedRetry':
      return { kind: 'holding', onPage: true, matched: marked(state) };
    case 'refused':
    case 'enrolled':
      return { kind: 'idle' };
    case 'newPage':
      return marked(state) ? { kind: 'holding', onPage: false, matched: true } : { kind: 'idle' };
  }
}

let hold: SwitchHold = { kind: 'idle' };

// A match is a snapshot for one comparison. Another tab can replace the
// marker during a request, and even a successful read says nothing about a write.
function read(token: string): SwitchHold {
  hold = switchHoldTransition(hold, safeGetItem(KEY) === token ? 'matched' : 'missed');
  return hold;
}

export const switchHold = {
  read,
  start(token: string): boolean {
    const prior = marked(read(token));
    hold = switchHoldTransition(hold, 'started');
    safeSetItem(KEY, token);
    return prior;
  },
  send(event: Decision): void {
    hold = switchHoldTransition(hold, event);
    // A refused retry cannot disprove an earlier cancel. Log-off also keeps the marker.
    if (event !== 'refusedRetry' && event !== 'newPage') safeRemoveItem(KEY);
  },
};
