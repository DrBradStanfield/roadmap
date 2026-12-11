/**
 * US-74 AC4: the widget save queue's state, as a table. Each row is a state,
 * an event and the state that follows; then what a save may write as it runs.
 */
import { describe, it, expect } from 'vitest';
import type { Seen } from './body-measures';
import type { Field } from './boxes';
import { start, transition, writable, type WidgetSave, type WidgetSaveEvent } from './widget-save-state';

const SEEN: Seen = { heightCm: 180, rows: { weight: { id: 'w1', day: '2026-01-05' }, waist: { id: null, day: '2026-01-05' } } };
const STAGED: Seen = { ...SEEN, pending: { saved: ['height'], inserted: [] } };
const AFTER: Seen = { heightCm: 181, rows: SEEN.rows };
const fields = (...f: Field[]) => new Set<Field>(f);
const S0 = start(SEEN);
const at = (o: Partial<WidgetSave>): WidgetSave => ({ ...S0, ...o });
const stored = (o: Partial<{ settled: Set<Field>; saved: Field[]; changed: Field[]; seen: Seen }>): WidgetSaveEvent =>
  ({ type: 'stored', settled: o.settled ?? fields(), saved: o.saved ?? [], changed: o.changed ?? [], seen: o.seen ?? SEEN });

const rows: [string, WidgetSave, WidgetSaveEvent, WidgetSave][] = [
  ['the first save asked takes number 1', S0, { type: 'asked' }, at({ asked: 1 })],
  ['the next takes the next number', at({ asked: 2 }), { type: 'asked' }, at({ asked: 3 })],
  ['a failure keeps its entries waiting and takes the seen it read', at({ asked: 1 }), { type: 'failed', chosen: fields('height'), seen: STAGED },
    at({ asked: 1, seen: STAGED, unsaved: fields('height') })],
  ['a failure adds to what already waits', at({ unsaved: fields('waist') }), { type: 'failed', chosen: fields('height'), seen: SEEN },
    at({ unsaved: fields('waist', 'height') })],
  ['a landed save marks its own writes after every save asked so far', at({ asked: 2 }), stored({ settled: fields('weight'), saved: ['weight'], seen: AFTER }),
    at({ asked: 2, seen: AFTER, ownAfter: { weight: 2.5 } })],
  ['a conflict is marked the same way', at({ asked: 1 }), stored({ settled: fields('waist'), changed: ['waist'] }), at({ asked: 1, conflictAfter: { waist: 1.5 } })],
  ['a landed save ends what waited of its settled fields, not the rest', at({ asked: 1, unsaved: fields('height', 'waist') }), stored({ settled: fields('height') }),
    at({ asked: 1, unsaved: fields('waist') })],
  ['a landed save spends what a failed one staged', at({ asked: 1, seen: STAGED }), stored({ seen: STAGED }), at({ asked: 1, seen: { ...STAGED, pending: undefined } })],
  ['a kept waist is remembered', at({ asked: 1 }), stored({ settled: fields('waist'), saved: ['waist'] }), at({ asked: 1, ownAfter: { waist: 1.5 }, waistKept: true })],
  ['a kept waist stays remembered after a save with none', at({ asked: 2, waistKept: true }), stored({ settled: fields('height'), saved: ['height'] }),
    at({ asked: 2, ownAfter: { height: 2.5 }, waistKept: true })],
  ['a later mark replaces an earlier one', at({ asked: 3, ownAfter: { weight: 1.5 } }), stored({ settled: fields('weight'), saved: ['weight'] }),
    at({ asked: 3, ownAfter: { weight: 3.5 } })],
];

describe('US-74 AC4: widget save transitions', () => {
  it.each(rows)('%s', (_name, state, event, next) => {
    expect(transition(state, event)).toEqual(next);
  });

  it('a step never changes the state it was given', () => {
    for (const [, state, event] of rows) {
      const before = JSON.stringify({ ...state, unsaved: [...state.unsaved] });
      transition(state, event);
      expect(JSON.stringify({ ...state, unsaved: [...state.unsaved] })).toBe(before);
    }
  });
});

describe('US-74 AC4 (review R2): what a save may write as it runs', () => {
  const marked = at({ asked: 3, conflictAfter: { waist: 2.5 }, ownAfter: { weight: 2.5, height: 0.5 } });
  it.each([
    ['a save asked before the conflict loses that field; one it wrote since is its own', 2, fields('weight', 'waist', 'height'), fields('weight', 'height'), fields('weight')],
    ['a save asked after both writes them all, expecting nothing of its own', 3, fields('weight', 'waist'), fields('weight', 'waist'), fields()],
    ['nothing marked: all it chose, none its own', 1, fields('height'), fields('height'), fields()],
  ] as const)('%s', (_name, number, chose, chosen, own) => {
    const state = number === 1 ? S0 : marked;
    expect(writable(state, number, chose)).toEqual({ chosen, own });
  });
});
