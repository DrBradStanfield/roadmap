/**
 * US-03 AC8, AC10, AC13; US-16 AC2a; US-05 AC2: the value page's Add form draft, one named state.
 * Each row names a state, an event, and the state that follows. The rows are written to
 * `__fixtures__/value-entry-draft-cases.json` (generated: `npx vitest run <this file> -u`), so
 * the iPhone's ValueEntrySheet can replay the same table later. Synthetic values.
 */
import { describe, expect, it } from 'vitest';
import type { ApiMeasurement } from './mappings';
import type { DayReading } from './day-readings';
import { draftOn, transition, typedInOther, type DraftEntry, type DraftEvent, type Frozen, type ValueEntryDraft } from './value-entry-draft';

const A = '2026-08-02';
const B = '2026-08-01';
const T = '2026-08-10';
const row = (id: string, metricType: string, day: string): ApiMeasurement =>
  ({ id, metricType, value: 1, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, status: 'active' });
const RA = [row('sa', 'systolic_bp', A), row('da', 'diastolic_bp', A)];
const RA2 = [row('sa2', 'systolic_bp', A), row('da2', 'diastolic_bp', A)];
const RB = [row('sb', 'systolic_bp', B), row('db', 'diastolic_bp', B)];
const NONE = [null, null];
const readingA: DayReading = { day: A, id: 'sa', value: 1, dia: { id: 'da', value: 1 } };
const readingA2: DayReading = { ...readingA }; // the same reading, read again
const readingB: DayReading = { day: B, id: 'sb', value: 1, dia: { id: 'db', value: 1 } };

const frozen = (day: string, rows: Array<ApiMeasurement | null>, erase: string): Frozen => ({ day, rows, erase });
const draft = (entry: DraftEntry, opened: DayReading | null = null, form = 0, press = 0): ValueEntryDraft => ({ opened, form, press, entry });
const blank = (day = T) => ({ phase: 'blank', day }) as const;
const seen = (s: Frozen) => ({ phase: 'seen', seen: s }) as const;
const typed = (s: Frozen, text: string | null, dia: string | null, typedIn: 'si' | 'conventional' = 'si') => ({ phase: 'typed', seen: s, text, dia, typedIn }) as const;

const atA = frozen(A, RA, 'e1');
const atB = frozen(B, RB, 'e1');
const CLOSED = draftOn(T);
const OPEN_A = draft(seen(atA), readingA, 1, 1);
const TYPED_A = draft(typed(atA, '125', null), readingA, 1, 1);

interface Row { name: string; state: ValueEntryDraft; event: DraftEvent; next: ValueEntryDraft | 'same' }
const ROWS: Row[] = [
  // opened
  { name: 'Correct from a closed form opens the day, frozen', state: CLOSED, event: { type: 'opened', reading: readingA, rows: RA, erase: 'e1' }, next: OPEN_A },
  { name: 'Correct from a closed form with typing drops it', state: draft(typed(frozen(T, NONE, 'e0'), '120', null)), event: { type: 'opened', reading: readingA, rows: RA, erase: 'e1' }, next: OPEN_A },
  { name: 'another reading\'s Correct builds a new form on it', state: TYPED_A, event: { type: 'opened', reading: readingB, rows: RB, erase: 'e2' }, next: draft(seen(frozen(B, RB, 'e2')), readingB, 2, 2) },
  { name: 'the same reading\'s Correct keeps the form and the typing', state: TYPED_A, event: { type: 'opened', reading: readingA2, rows: RA2, erase: 'e2' }, next: draft(typed(atA, '125', null), readingA2, 1, 2) },
  // dayPicked
  { name: 'a day picked on a closed form freezes its rows and the erase', state: CLOSED, event: { type: 'dayPicked', day: B, rows: RB, erase: 'e1' }, next: draft(seen(atB)) },
  { name: 'another day picked keeps the erase begun under', state: OPEN_A, event: { type: 'dayPicked', day: B, rows: RB, erase: 'e9' }, next: draft(seen(atB), readingA, 1, 1) },
  { name: 'the same day picked changes nothing', state: OPEN_A, event: { type: 'dayPicked', day: A, rows: RA2, erase: 'e9' }, next: 'same' },
  { name: 'a day picked with one box typed empties its partner', state: TYPED_A, event: { type: 'dayPicked', day: B, rows: RB, erase: 'e9' }, next: draft(typed(atB, '125', ''), readingA, 1, 1) },
  { name: 'a day picked with both boxes typed keeps both', state: draft(typed(atA, '125', '80')), event: { type: 'dayPicked', day: B, rows: RB, erase: 'e9' }, next: draft(typed(atB, '125', '80')) },
  { name: 'a day picked with one box typed, the same day: the partner still empties', state: TYPED_A, event: { type: 'dayPicked', day: A, rows: RA2, erase: 'e9' }, next: draft(typed(atA, '125', ''), readingA, 1, 1) },
  // typed
  { name: 'the first keystroke on a closed form freezes the day\'s rows, the erase and the unit', state: CLOSED, event: { type: 'typed', box: 'text', value: '1', rows: NONE, erase: 'e2', unit: 'si' }, next: draft(typed(frozen(T, NONE, 'e2'), '1', null)) },
  { name: 'a keystroke on an open form keeps its frozen rows', state: OPEN_A, event: { type: 'typed', box: 'dia', value: '8', rows: RA2, erase: 'e9', unit: 'conventional' }, next: draft(typed(atA, null, '8', 'conventional'), readingA, 1, 1) },
  { name: 'more typing keeps the unit it began in', state: TYPED_A, event: { type: 'typed', box: 'dia', value: '80', rows: RA2, erase: 'e9', unit: 'conventional' }, next: draft(typed(atA, '125', '80'), readingA, 1, 1) },
  // unitChanged
  { name: 'a unit change under typing clears it; the rows stay frozen', state: TYPED_A, event: { type: 'unitChanged', unit: 'conventional' }, next: OPEN_A },
  { name: 'a unit change back to the typing\'s unit changes nothing', state: TYPED_A, event: { type: 'unitChanged', unit: 'si' }, next: 'same' },
  { name: 'a unit change with nothing typed changes nothing', state: OPEN_A, event: { type: 'unitChanged', unit: 'conventional' }, next: 'same' },
  // refused (changed)
  { name: 'a changed refusal reads the rows again and keeps the typing and the erase', state: TYPED_A, event: { type: 'refused', form: 1, rows: RA2, erase: 'e9' }, next: draft(typed(frozen(A, RA2, 'e1'), '125', null), readingA, 1, 1) },
  { name: 'a changed refusal on an untouched closed form freezes the rows read and the erase shown', state: CLOSED, event: { type: 'refused', form: 0, rows: RA, erase: 'e3' }, next: draft(seen(frozen(T, RA, 'e3'))) },
  { name: 'a refusal from a form since replaced changes nothing', state: draft(seen(atB), readingB, 2, 2), event: { type: 'refused', form: 1, rows: RA2, erase: 'e9' }, next: 'same' },
  // saved
  { name: 'an ok save from a Correct closes the form on today, built again', state: TYPED_A, event: { type: 'saved', form: 1, press: 1, today: T }, next: draft(blank(), null, 2, 1) },
  { name: 'an ok save from a closed form clears it on today, the same form', state: draft(typed(atB, '120', '80')), event: { type: 'saved', form: 0, press: 0, today: T }, next: draft(blank()) },
  { name: 'US-03 AC15: an ok save landing after the same reading\'s Correct again closes the form too, built again', state: draft(typed(atA, '125', null), readingA2, 1, 2), event: { type: 'saved', form: 1, press: 1, today: T }, next: draft(blank(), null, 2, 2) },
  { name: 'an ok save from a form since replaced changes nothing', state: draft(seen(atB), readingB, 2, 2), event: { type: 'saved', form: 1, press: 1, today: T }, next: 'same' },
  { name: 'an ok save from a closed form landing after a Correct changes nothing', state: OPEN_A, event: { type: 'saved', form: 0, press: 0, today: T }, next: 'same' },
];

describe('value-entry-draft transition: the table', () => {
  it.each(ROWS)('$name', ({ state, event, next }) => {
    const after = transition(state, event);
    if (next === 'same') expect(after).toBe(state);
    else expect(after).toEqual(next);
  });

  it('typedInOther is true only for text typed in another unit', () => {
    expect(typedInOther(TYPED_A.entry, 'conventional')).toBe(true);
    expect(typedInOther(TYPED_A.entry, 'si')).toBe(false);
    expect(typedInOther(OPEN_A.entry, 'conventional')).toBe(false);
  });

  it('the table the iPhone replays equals the committed fixture', async () => {
    const cases = ROWS.map(({ name, state, event }) => ({ name, state, event, next: transition(state, event) }));
    const table = { reference: 'packages/health-core/src/value-entry-draft.ts transition', cases };
    await expect(`${JSON.stringify(table, null, 1)}\n`).toMatchFileSnapshot('./__fixtures__/value-entry-draft-cases.json');
  });
});
