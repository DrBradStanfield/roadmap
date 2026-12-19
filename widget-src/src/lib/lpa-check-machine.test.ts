import { describe, it, expect } from 'vitest';
import { transition, LPA_CHECK_START, type LpaCheckEvent, type LpaCheckState } from './lpa-check-machine';
import { SAVE_ERRORS } from './value-cell-state';

// US-05 AC3. A retry clears just its row. A keep replaces that row's refusal.
const other = { refusal: SAVE_ERRORS.error };
const results = new Map([['row0', { refusal: SAVE_ERRORS.invalid }], ['row1', other]]);
const idle = { phase: 'idle', results } as const;
const saving = { phase: 'saving', rowId: 'row0', results: new Map([['row1', other]]) } as const;
const refused = { kind: 'refused', focus: 'row0' } as const;
const cooling = { phase: 'cooling', results, outcome: refused } as const;
const answer = { rowId: 'row0', nextId: 'row1', day: '25 Sep' };
const correcting = { type: 'correcting', rowId: 'row0' } as const;
const kept = { type: 'kept', ...answer } as const;
const ok = { type: 'settled', ...answer, status: 'ok' } as const;
const invalid = { ...ok, status: 'invalid' } as const;
const cooled = { type: 'cooled' } as const;
const answeredRows = new Map<string, typeof other | 'answered'>(saving.results).set('row0', 'answered');
const answered = (announcement: string): LpaCheckState => ({
  phase: 'cooling', results: answeredRows,
  outcome: { kind: 'answered', focus: 'row1', announcement },
});
const rejected = (refusal: string): LpaCheckState => ({
  phase: 'cooling', results: new Map([['row1', other], ['row0', { refusal }]]), outcome: refused,
});
const changed: LpaCheckState = {
  phase: 'cooling', results: saving.results, outcome: {
    kind: 'changed', focus: 'row1', announcement: 'This result changed on another device. Nothing was saved.',
  },
};

const states = [LPA_CHECK_START, idle, saving, cooling] as const;
type Pair = [LpaCheckEvent, LpaCheckState | null, LpaCheckState | null, LpaCheckState | null, LpaCheckState | null];
// null means the identical state, including any current focus destination.
const table: Pair[] = [
  // Event, then expected states from unasked, idle, saving and cooling.
  [{ type: 'shown' }, { phase: 'idle', results: new Map() }, null, null, null],
  [kept, null, answered('Kept the result from 25 Sep as saved.'), null, null],
  [correcting, null, saving, null, null],
  [{ ...correcting, rowId: 'row2' }, null, { phase: 'saving', rowId: 'row2', results }, null, null],
  [ok, null, null, answered('Saved the result from 25 Sep.'), null],
  [invalid, null, null, cooling, null],
  [{ ...ok, status: 'error' }, null, null, rejected(SAVE_ERRORS.error), null],
  [{ ...ok, status: { refused: 'The engine says no.' } }, null, null, rejected('The engine says no.'), null],
  [{ ...ok, status: 'changed' }, null, null, changed, null],
  [{ ...ok, rowId: 'row1' }, null, null, null, null],
  [cooled, null, null, null, idle],
];

describe('lpa-check-machine transition', () => {
  for (const [i, state] of states.entries()) {
    it.each(table)(state.phase + ' receives %j', (event, ...expected) => {
      const next = transition(state, event);
      if (expected[i] === null) expect(next).toBe(state);
      else expect(next).toEqual(expected[i]);
    });
  }

  it('starts without notices or results', () => {
    expect(LPA_CHECK_START).toEqual({ phase: 'unasked', results: new Map() });
  });

  it('a refusal, a retry and an ok: the reason goes at the retry and stays gone', () => {
    const steps: LpaCheckEvent[] = [correcting, invalid, cooled, correcting];
    const retrying = steps.reduce(transition, idle);
    expect(retrying).toEqual(saving);
    const done = transition(transition(retrying, ok), cooled);
    expect(done).toEqual({ phase: 'idle', results: answeredRows });
    expect(transition(done, correcting)).toBe(done);
    expect(transition(done, kept)).toBe(done);
  });
});
