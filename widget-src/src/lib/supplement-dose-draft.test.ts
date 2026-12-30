/** US-06 AC1b, AC1f, AC32: what a dose box holds, every state by every event. Synthetic doses. */
import { describe, expect, it } from 'vitest';
import { doseTransition, type DoseDraft, type DoseDraftEvent } from './supplement-dose-draft';

const needs = { kind: 'needsUnit', dose: 400, message: 'Choose a unit.' } as const;
// 7 was saved before the edit. `sent` has saved its 400 since.
const STATES = {
  none: undefined,
  sent: { text: '400', start: 7, stored: 400, kind: 'sent', dose: 400 },
  refused: { text: '4 x', start: 7, stored: 7, kind: 'refused' },
  held: { text: '400', start: 7, stored: 7, kind: 'held', needs },
  named: { text: '400 mg', start: 7, stored: 7, kind: 'held', needs, named: 'mg' },
  asking: { text: '400', start: 7, stored: 7, kind: 'asking', needs },
  asked: { text: '400', start: 7, stored: 7, kind: 'asked', needs },
} satisfies Record<string, DoseDraft | undefined>;
type Name = keyof typeof STATES;
const NAMES = Object.keys(STATES) as Name[];

const typed = (text: string, read: Extract<DoseDraftEvent, { type: 'typed' }>['read'], named?: string): DoseDraftEvent => ({ type: 'typed', text, read, named, stored: 7 });
/** The state itself, another one, or the state with some fields changed. */
type Next = 'same' | Name | object;
const TABLE: Array<[string, DoseDraftEvent, Record<Name, Next>]> = [
  ['blurred', { type: 'blurred', stored: 9 }, { none: 'none', sent: { start: 9 }, refused: { start: 9 }, held: { start: 9 }, named: { start: 9 }, asking: { start: 9 }, asked: { start: 9 } }],
  ['finished', { type: 'finished' }, { none: 'none', sent: 'same', refused: 'same', held: 'asking', named: 'none', asking: 'same', asked: 'same' }],
  ['press over', { type: 'pressOver' }, { none: 'none', sent: 'same', refused: 'same', held: 'same', named: 'same', asking: 'asked', asked: 'same' }],
  ['unit picked here', { type: 'picked' }, { none: 'none', sent: 'none', refused: 'same', held: 'none', named: 'none', asking: 'none', asked: 'none' }],
  ['the dose from before synced', { type: 'synced', stored: 7, unit: null }, { none: 'none', sent: 'none', refused: 'same', held: 'same', named: 'same', asking: 'same', asked: 'same' }],
  ['a dose of 400 synced', { type: 'synced', stored: 400, unit: null }, { none: 'none', sent: 'same', refused: { start: 400, stored: 400 }, held: { start: 400, stored: 400 }, named: { start: 400, stored: 400 }, asking: { start: 400, stored: 400 }, asked: { start: 400, stored: 400 } }],
  ['a dose from elsewhere', { type: 'synced', stored: 9, unit: null }, { none: 'none', sent: 'none', refused: { start: 9, stored: 9 }, held: { start: 9, stored: 9 }, named: { start: 9, stored: 9 }, asking: { start: 9, stored: 9 }, asked: { start: 9, stored: 9 } }],
  ['a unit from elsewhere', { type: 'synced', stored: 7, unit: 'mg' }, { none: 'none', sent: 'none', refused: 'same', held: 'none', named: { kind: 'refused', needs: undefined, named: undefined }, asking: 'none', asked: 'none' }],
  ['a dose and unit from elsewhere', { type: 'synced', stored: 9, unit: 'g' }, { none: 'none', sent: 'none', refused: { start: 9, stored: 9 }, held: 'none', named: { kind: 'refused', needs: undefined, named: undefined, start: 9, stored: 9 }, asking: 'none', asked: 'none' }],
  ['row removed', { type: 'removed' }, { none: 'none', sent: 'same', refused: 'same', held: 'same', named: 'same', asking: 'asked', asked: 'same' }],
  ['erased or added again', { type: 'cleared' }, { none: 'none', sent: 'none', refused: 'none', held: 'none', named: 'none', asking: 'none', asked: 'none' }],
];

describe.each(TABLE)('%s', (_name, event, row) => {
  it.each(NAMES)('from %s', name => {
    const next = row[name], state = STATES[name];
    const want = next === 'same' ? state : typeof next === 'string' ? STATES[next] : { ...state, ...next };
    expect(doseTransition(state, event)).toEqual(want);
    if (next === 'same') expect(doseTransition(state, event)).toBe(state);
  });
});

describe('a key', () => {
  it.each(NAMES)('from %s is judged afresh; only the dose from before the edit is kept', name => {
    const at = { start: 7, stored: 7 };
    expect(doseTransition(STATES[name], typed('5', { kind: 'send', dose: 5 }))).toEqual({ ...at, text: '5', kind: 'sent', dose: 5 });
    expect(doseTransition(STATES[name], typed('5 x', { kind: 'refused' }))).toEqual({ ...at, text: '5 x', kind: 'refused' });
    expect(doseTransition(STATES[name], typed('400', needs))).toEqual(STATES.held);
    expect(doseTransition(STATES[name], typed('400 mg', needs, 'mg'))).toEqual(STATES.named);
    expect(doseTransition(STATES[name], { ...typed('5 x', { kind: 'refused' }), stored: 9 } as DoseDraftEvent)).toMatchObject({ start: name === 'none' ? 9 : 7, stored: 9 });
  });
});
