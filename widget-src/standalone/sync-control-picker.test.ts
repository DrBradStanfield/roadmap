/**
 * US-09 AC19, US-14 AC15: the picker's door in SyncControl is one state. Every
 * state against every event of its pure transition. The page's behaviour is
 * pinned in storage-copy.test.tsx (the pulse) and dialog-focus-return.test.tsx
 * (the opener gets the focus back).
 */
import { describe, expect, it } from 'vitest';
import { pickerTransition, type PickerEvent, type PickerState } from './sync-control';

const A = {} as HTMLElement;
const B = {} as HTMLElement;
const UNSEEN: PickerState = { kind: 'unseen' };
const SEEN: PickerState = { kind: 'seen' };
const OPEN_A: PickerState = { kind: 'open', opener: A };
const OPEN_NONE: PickerState = { kind: 'open', opener: null };

const EVENTS = {
  openB: { type: 'open', opener: B },
  openNone: { type: 'open', opener: null },
  close: { type: 'close' },
} satisfies Record<string, PickerEvent>;

const TABLE: [string, PickerState, Record<keyof typeof EVENTS, PickerState>][] = [
  // Never opened: any opening opens it, and it is seen from then on; a close has nothing to close.
  ['unseen', UNSEEN, { openB: { kind: 'open', opener: B }, openNone: OPEN_NONE, close: UNSEEN }],
  // Opened before and closed: the pulse stays off; it opens again.
  ['seen', SEEN, { openB: { kind: 'open', opener: B }, openNone: OPEN_NONE, close: SEEN }],
  // Open: a second opening takes the new opener (the focus goes back to it); a close leaves it seen.
  ['open', OPEN_A, { openB: { kind: 'open', opener: B }, openNone: OPEN_NONE, close: SEEN }],
];

describe('US-09 AC19: the picker door, one state', () => {
  for (const [name, state, row] of TABLE) {
    for (const [event, next] of Object.entries(row)) {
      it(`${name} + ${event}`, () => {
        expect(pickerTransition(state, EVENTS[event as keyof typeof EVENTS])).toEqual(next);
      });
    }
  }

  it('a close with nothing open answers the same state, so nothing redraws', () => {
    expect(pickerTransition(UNSEEN, EVENTS.close)).toBe(UNSEEN);
    expect(pickerTransition(SEEN, EVENTS.close)).toBe(SEEN);
  });
});
