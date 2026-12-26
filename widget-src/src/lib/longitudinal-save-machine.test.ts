/**
 * US-03 AC9, US-06 AC15: the longitudinal save's one state, as a table. Each
 * row is a state, an event, and the state that follows.
 */
import { describe, it, expect } from 'vitest';
import { START, transition, type LongitudinalEvent, type LongitudinalSave, type PsaRow, type Saves } from './longitudinal-save-machine';

const IDLE: Saves = { phase: 'idle' };
const saving = (running: number): Saves => ({ phase: 'saving', running });
const open = (date: string | null = null): PsaRow => ({ phase: 'open', date });
const committed = (day: string, value = 1.2, date: string | null = null): PsaRow => ({ phase: 'committed', date, value, day });
const at = (saves: Saves, psa: PsaRow): LongitudinalSave => ({ saves, psa });
const TODAY = '2026-02-01';
const commit = (value: number | undefined): LongitudinalEvent => ({ type: 'committed', value, today: TODAY });

const rows: [string, LongitudinalSave, LongitudinalEvent, LongitudinalSave][] = [
  ['the first save starts "Saving…"', START, { type: 'started' }, at(saving(1), open())],
  ['a save beside a running one counts it', at(saving(1), open()), { type: 'started' }, at(saving(2), open())],
  ['one of two ending keeps "Saving…"', at(saving(2), open()), { type: 'ended' }, at(saving(1), open())],
  ['the last ending stops it', at(saving(1), open()), { type: 'ended' }, at(IDLE, open())],
  ['an end with none running stays idle', START, { type: 'ended' }, START],
  ['a picked day is kept, open', START, { type: 'picked', date: '2026-01-05' }, at(IDLE, open('2026-01-05'))],
  ['a day picked after a commit leaves the commit\'s own day', at(IDLE, committed(TODAY)), { type: 'picked', date: '2026-01-05' }, at(IDLE, committed(TODAY, 1.2, '2026-01-05'))],
  ['the same day picked again changes nothing', at(IDLE, committed('2026-01-05', 1.2, '2026-01-05')), { type: 'picked', date: '2026-01-05' }, at(IDLE, committed('2026-01-05', 1.2, '2026-01-05'))],
  ['a cleared day is kept as cleared', at(IDLE, open('2026-01-05')), { type: 'picked', date: '' }, at(IDLE, open(''))],
  ['the row commits its value with the day picked', at(IDLE, open('2026-01-05')), commit(1.2), at(IDLE, committed('2026-01-05', 1.2, '2026-01-05'))],
  ['with no day picked, the row commits under today', START, commit(1.2), at(IDLE, committed(TODAY))],
  ['a commit while saving keeps the count', at(saving(1), open()), commit(1.2), at(saving(1), committed(TODAY))],
  ['the same commit again changes nothing', at(IDLE, committed(TODAY)), commit(1.2), at(IDLE, committed(TODAY))],
  ['a new commit replaces the one waiting', at(IDLE, committed(TODAY)), commit(2.5), at(IDLE, committed(TODAY, 2.5))],
  ['an empty box is no commit', at(IDLE, open('2026-01-05')), commit(undefined), at(IDLE, open('2026-01-05'))],
  ['a value out of range is no commit', START, commit(99999), START],
  ['a day after today is no commit; the day stays', at(IDLE, open('2026-03-01')), commit(1.2), at(IDLE, open('2026-03-01'))],
  ['a cleared day is no commit', at(IDLE, open('')), commit(1.2), at(IDLE, open(''))],
  ['an empty box withdraws a waiting commit, keeping the day picked', at(IDLE, committed('2026-01-05', 1.2, '2026-01-05')), commit(undefined), at(IDLE, open('2026-01-05'))],
  ['a value out of range withdraws a waiting commit', at(IDLE, committed(TODAY)), commit(99999), at(IDLE, open())],
  ['a day after today withdraws a waiting commit; the day stays', at(IDLE, committed(TODAY, 1.2, '2026-03-01')), commit(1.2), at(IDLE, open('2026-03-01'))],
  ['a form save or an erase spends the commit, keeping the day picked', at(saving(1), committed('2026-01-05', 1.2, '2026-01-05')), { type: 'taken' }, at(saving(1), open('2026-01-05'))],
  ['a form save with no commit changes nothing', at(IDLE, open('2026-01-05')), { type: 'taken' }, at(IDLE, open('2026-01-05'))],
  ['a kept PSA puts the day back to today', at(saving(1), open('2026-01-05')), { type: 'psaSaved', date: '2026-01-05' }, at(saving(1), open())],
  ['a kept PSA leaves a new commit standing', at(saving(1), committed('2026-01-05', 2.5, '2026-01-05')), { type: 'psaSaved', date: '2026-01-05' }, at(saving(1), committed('2026-01-05', 2.5))],
  ['a kept PSA with today shown changes nothing', START, { type: 'psaSaved', date: '2026-01-05' }, START],
];

describe('US-03 AC9, US-06 AC15: longitudinal save transitions', () => {
  it.each(rows)('%s', (_name, state, event, next) => {
    expect(transition(state, event)).toEqual(next);
  });

  it('a step that changes nothing returns the same state, so the page draws nothing new', () => {
    for (const [, state, event, next] of rows) if (JSON.stringify(state) === JSON.stringify(next)) expect(transition(state, event)).toBe(state);
  });
});
