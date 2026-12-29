// US-02 AC11, AC11a, AC11b (H433): what the feet and inches boxes show is one named state, changed only by
// `transition`. Each row: a state, an event, the state that follows.
import { describe, expect, it } from 'vitest';
import { cmToFeetInches, feetInchesToCm } from '@roadmap/health-core/units-display';
import { transition, typedHeightCm, type HeightPairEvent, type HeightPairState } from './HeightField';

const cm5ft10 = feetInchesToCm(5, 10);
const cm5ft7 = feetInchesToCm(5, 7);
const cm5ft = feetInchesToCm(5, 0);
const empty: HeightPairState = { shows: 'height', feet: '', inches: '' };
const record: HeightPairState = { shows: 'height', feet: '5', inches: '10' };
const typed5ft: HeightPairState = { shows: 'typed', feet: '5', inches: '', cm: cm5ft };
const typed5ft10: HeightPairState = { shows: 'typed', feet: '5', inches: '10', cm: cm5ft10 };
const type5x: HeightPairState = { shows: 'typed', feet: '5', inches: '1x', cm: undefined };
const typedNone: HeightPairState = { shows: 'typed', feet: '', inches: '', cm: undefined };
const us = (heightCm: number | undefined): HeightPairEvent => ({ type: 'height', heightCm, unitSystem: 'conventional' });
const si = (heightCm: number | undefined): HeightPairEvent => ({ type: 'height', heightCm, unitSystem: 'si' });
const type = (feet: string, inches: string): HeightPairEvent => ({ type: 'typed', feet, inches });

describe('US-02 AC11, AC11a, AC11b (H433): the height boxes\' transition', () => {
  const rows: Array<[string, HeightPairState, HeightPairEvent, HeightPairState]> = [
    // A height from the form, in US units, shows as feet and inches.
    ['empty, a height arrives', empty, us(cm5ft10), record],
    ['showing a height, another arrives', record, us(cm5ft7), { shows: 'height', feet: '5', inches: '7' }],
    // AC11: the boxes' own edit comes back as the form's height and leaves what was typed alone.
    ['typed 5 ft, its own height comes back', typed5ft, us(cm5ft), typed5ft],
    ['typed 5 ft 10 in, its own height comes back', typed5ft10, us(cm5ft10), typed5ft10],
    // AC11b: another height replaces what was typed; the typed height, back again, then shows.
    ['typed 5 ft 10 in, another device saves 5 ft 7 in', typed5ft10, us(cm5ft7), { shows: 'height', feet: '5', inches: '7' }],
    ['typed inches that are no number, a height arrives (AC4c)', type5x, us(cm5ft7), type5x],
    ['typed inches that are no number, the form loses its height', type5x, us(undefined), type5x],
    ['typed inches that are no number, the record is erased', type5x, { type: 'height', heightCm: undefined, unitSystem: 'conventional', erased: true }, empty],
    ['typed inches that are no number, switched to metric', type5x, si(cm5ft), empty],
    // AC11a: no height in the form, or metric units, empties the boxes.
    ['typed 5 ft, the form loses its height', typed5ft, us(undefined), empty],
    ['showing a height, the form loses it', record, us(undefined), empty],
    ['both boxes emptied by hand, the form has none', typedNone, us(undefined), empty],
    ['typed 5 ft, switched to metric', typed5ft, si(cm5ft), empty],
    ['showing a height, switched to metric', record, si(cm5ft10), empty],
    // Typing records the digits as typed and the height they write.
    ['empty, the feet typed', empty, type('5', ''), typed5ft],
    ['showing 5 ft 10 in, the inches emptied', record, type('5', ''), typed5ft],
    ['typed 5 ft, the inches typed', typed5ft, type('5', '10'), typed5ft10],
    ['typed 5 ft, the feet emptied', typed5ft, type('', ''), typedNone],
  ];
  it.each(rows)('%s', (_name, state, event, next) => {
    expect(transition(state, event)).toEqual(next);
  });

  it('keeps the same state, not a copy, when nothing changes, so React draws nothing new', () => {
    expect(transition(record, us(cm5ft10))).toBe(record);
    expect(transition(empty, us(undefined))).toBe(empty);
    expect(transition(empty, si(cm5ft10))).toBe(empty);
  });

  it('shows any height on record, 5 ft 12 saved before included, with inches the box takes', () => {
    for (const cm of [feetInchesToCm(5, 12), ...Array.from({ length: 20_001 }, (_, i) => 50 + i / 100)]) {
      const shown = transition(empty, us(cm));
      if (typedHeightCm(shown.feet, shown.inches) === undefined || Math.abs(typedHeightCm(shown.feet, shown.inches)! - cm) > 1.28) expect([cm, shown]).toBe('a height within half an inch');
    }
    expect(transition(empty, us(feetInchesToCm(5, 12)))).toEqual({ shows: 'height', feet: '6', inches: '0' });
  });

  it('writes the height the digits make, none for two empty boxes, and an inch-only entry as inches', () => {
    expect(typedHeightCm('5', '10')).toBe(cm5ft10);
    expect(typedHeightCm('5', '')).toBe(cm5ft);
    expect(typedHeightCm('', '10')).toBe(feetInchesToCm(0, 10));
    expect(typedHeightCm('', '')).toBeUndefined();
    expect([typedHeightCm('5', '11'), typedHeightCm('5', '12')]).toEqual([feetInchesToCm(5, 11), undefined]);
    expect(cmToFeetInches(cm5ft10)).toEqual({ feet: 5, inches: 10 }); // the round trip the rows rely on
  });
});
