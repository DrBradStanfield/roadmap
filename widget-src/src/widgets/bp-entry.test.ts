/**
 * US-75 AC3, AC5: the blood pressure widget's entry, one named state (`bp-entry.ts`). Each row names a
 * state, an edit, and the state that follows. Synthetic values.
 */
import { describe, expect, it } from 'vitest';
import { EMPTY, counts, entryFrom, transition, type BpEntry, type BpEntryEvent } from './bp-entry';

const D1 = '2026-11-16';
const D2 = '2026-11-17';
const REC = { sys: '128', dia: '82' };
const PREFILLED = entryFrom(REC);
const typed = (r0: { sys: string; dia: string }, r1: { sys: string; dia: string }, d0: string | null, d1: string | null): BpEntry =>
  ({ phase: 'typed', readings: [r0, r1], typedOn: [d0, d1] });
const edit = (index: 0 | 1, sys: string, dia: string, day = D1): BpEntryEvent => ({ type: 'typed', index, typed: { sys, dia }, day });

describe('bp-entry: the page opening', () => {
  it('with the record\'s pair: prefilled in Reading 1', () => {
    expect(PREFILLED).toEqual({ phase: 'prefilled', readings: [REC, EMPTY] });
  });
  it('with none: typed, empty, nothing typed on any day', () => {
    expect(entryFrom(null)).toEqual(typed(EMPTY, EMPTY, null, null));
  });
});

describe('bp-entry transition: the table', () => {
  const rows: Array<[string, BpEntry, BpEntryEvent, BpEntry]> = [
    ['Reading 1\'s top edited from the record\'s: its bottom empties', PREFILLED, edit(0, '125', '82'), typed({ sys: '125', dia: '' }, EMPTY, D1, null)],
    ['Reading 1\'s bottom edited from the record\'s: its top empties', PREFILLED, edit(0, '128', '80'), typed({ sys: '', dia: '80' }, EMPTY, D1, null)],
    ['Reading 2 typed over the record\'s: Reading 1 empties', PREFILLED, edit(1, '1', ''), typed(EMPTY, { sys: '1', dia: '' }, null, D1)],
    ['Reading 1 typed: Reading 2 and its day kept', typed(EMPTY, { sys: '140', dia: '90' }, null, D1), edit(0, '1', '', D2), typed({ sys: '1', dia: '' }, { sys: '140', dia: '90' }, D2, D1)],
    ['Reading 2 typed: Reading 1 and its day kept', typed({ sys: '130', dia: '80' }, EMPTY, D1, null), edit(1, '', '9', D2), typed({ sys: '130', dia: '80' }, { sys: '', dia: '9' }, D1, D2)],
    ['a reading typed back to empty keeps its day', typed({ sys: '1', dia: '' }, EMPTY, D1, null), edit(0, '', '', D2), typed(EMPTY, EMPTY, D2, null)],
  ];
  it.each(rows)('%s', (_, from, event, to) => {
    expect(transition(from, event)).toEqual(to);
  });
});

describe('bp-entry counts: which readings count today', () => {
  it('the record\'s reading counts on any day', () => {
    expect([counts(PREFILLED, 0, D1), counts(PREFILLED, 0, D2)]).toEqual([true, true]);
  });
  it('a typed reading counts on the day it was typed only; an untyped one never', () => {
    const entry = typed({ sys: '130', dia: '80' }, EMPTY, D1, null);
    expect([counts(entry, 0, D1), counts(entry, 0, D2), counts(entry, 1, D1)]).toEqual([true, false, false]);
  });
});
