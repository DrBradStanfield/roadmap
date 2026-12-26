// US-79 AC34. Regenerate with UPDATE_SCREENING_ROWS=1 on this test.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { screeningForm } from './input-form';
import { createEmptyFile, type RoadmapFile, type ScreeningTestId } from './roadmap-file';
import { recordScreeningTest, screeningHistory } from './screening-history';
import { screeningRowLine, screeningRowSummary, type ScreeningRowSummary } from './screening-row';
import { writeScreeningDates } from './upload-screening';

const now = '2026-01-01T00:00:00.000Z';
const empty = createEmptyFile({ deviceId: 'test', now });
const method = 'fit_annual';
const methodLabel = 'FIT test (annual)';
const fit = (file: RoadmapFile, date: string, result: string | null) =>
  recordScreeningTest(file, { screening: 'colorectal', method, date, result }, now);
const letter = (file: RoadmapFile) => writeScreeningDates(file, [['colorectal_last_date', '2025-10-15']], now).file;
const started = { ...empty, screenings: { ...empty.screenings, colorectalMethod: method } } as const;
const normal = fit(empty, '2025-09', 'normal');
const cervical = recordScreeningTest(empty, { screening: 'cervical', method: 'hpv_every_5yr', date: '2025-09', result: 'normal' }, now);
const lung = recordScreeningTest({ ...empty, screenings: { ...empty.screenings, lungSmokingHistory: 'former_smoker', lungPackYears: 25 } },
  { screening: 'lung', method: 'annual_ldct', date: '2025-09', result: 'normal' }, now);
const test = (month: string, ...parts: string[]): ScreeningRowSummary => ({ kind: 'test', month, parts });
const answer: ScreeningRowSummary = { kind: 'answer', valueKind: 'text', value: methodLabel };
function row(name: string, file: RoadmapFile, expected: ScreeningRowSummary, id: ScreeningTestId = 'colorectal', age = 68) {
  const group = screeningForm(age, 'female', file.screenings).flatMap(s => s.groups).find(g => g.id === id)!;
  const history = screeningHistory(file, id).map((entry, i) => ({ ...entry, id: entry.id && String(i) }));
  return { name, group, history, expected };
}
// A form that asks nothing past the upper age, as before US-07 AC1g kept the questions for a stored answer.
const asksNothing = (r: ReturnType<typeof row>) => ({ ...r, group: { ...r.group, fields: [] } });
const unlisted = createEmptyFile({ deviceId: 'test', now });
Object.assign(unlisted.screenings, { colorectalMethod: 'unlisted_method' });
const cases = [
  row('method and dated letter', letter(started), test('2025-10', methodLabel, '2025-10')),
  row('result and later dated letter', letter(normal), test('2025-10', methodLabel, '2025-10', 'Normal')),
  row('month alone dates the test', normal, test('2025-09', methodLabel, '2025-09', 'Normal')),
  row('newer normal after abnormal', fit(fit(empty, '2024-09', 'abnormal'), '2025-09', 'normal'), test('2025-09', methodLabel, '2025-09', 'Normal')),
  row('current test after a newer entry in the list', { ...fit(normal, '2025-11', 'abnormal'), screenings: normal.screenings },
    test('2025-09', methodLabel, '2025-09', 'Normal')),
  row('first answer without current test', { ...normal, screenings: started.screenings }, answer),
  row('colorectal names the method past the ask age', normal, test('2025-09', methodLabel, '2025-09', 'Normal'), 'colorectal', 80),
  asksNothing(row('cervical names the method past the ask age', cervical,
    test('2025-09', 'HPV test every 5 years (preferred)', '2025-09', 'Normal'), 'cervical')),
  row('current lung test after choosing Never smoked', { ...lung, screenings: { ...lung.screenings, lungSmokingHistory: 'never_smoked' } },
    test('2025-09', '2025-09', 'Normal'), 'lung'),
  row('a choice without a matching option has no summary',
    unlisted, null),
  row('nothing answered', empty, null),
  row('one method', { ...empty, screenings: { ...empty.screenings, dexaScreening: 'dexa_scan', dexaLastDate: '2025-09' } },
    test('2025-09', '2025-09'), 'dexa'),
];
const lines = [
  ['screening-lung', 'Title'],
  ['screening-lung-upcoming', 'Description'],
  ['screening-lung-overdue', 'Description'],
].map(([id, text]) => ({
  suggestion: { id, title: 'Title', description: 'Description', authority: 'Authority' },
  expected: { text, authority: 'Authority' },
}));

it.each(cases)('US-79 AC34 $name', ({ group, history, expected }) => {
  expect(screeningRowSummary(group, history)).toEqual(expected);
  expect(screeningRowSummary(group, history, group.fields)).toEqual(expected);
});
it.each(lines)('US-79 AC34 $suggestion.id', ({ suggestion, expected }) => {
  expect(screeningRowLine(suggestion)).toEqual(expected);
});
it('US-79 AC34 shows only labels and the month for a test with an unlisted result', () => {
  const { group, history } = cases[2];
  const entry = { ...history[0], result: 'unlisted_result', resultLabel: 'unlisted_result' };
  expect(screeningRowSummary(group, [entry])).toEqual(test('2025-09', methodLabel, '2025-09'));
});
it('US-79 AC34 follows edits by month, method and result', () => {
  const { group, history, expected } = cases[1];
  const edit = (key: string, value: string) => screeningRowSummary(group, history,
    group.fields.map(f => 'key' in f && f.key === key ? { ...f, value } : f));
  expect(edit('colorectal_last_date', '2025-10-01')).toEqual(expected);
  expect(edit('colorectal_last_date', '2025-11')).toEqual(answer);
  expect(edit('colorectal_last_date', '')).toEqual(answer);
  expect(edit('colorectal_result', 'abnormal')).toEqual(answer);
  expect(edit('colorectal_method', '')).toEqual({ kind: 'answer', valueKind: 'month', value: '2025-10' });
});
it('US-79 AC34 publishes the row table for replay', () => {
  const path = join(__dirname, '__fixtures__/screening-row-cases.json');
  const table = JSON.stringify({ reference: 'US-79 AC34 screeningRowSummary and screeningRowLine', cases, lines }, null, 2) + '\n';
  if (process.env.UPDATE_SCREENING_ROWS) writeFileSync(path, table);
  expect(readFileSync(path, 'utf8')).toBe(table);
});
