// US-79 AC34. Regenerate with UPDATE_SCREENING_ROWS=1 on this test.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { screeningForm } from './input-form';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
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
const test = (month: string, resultLabel: string | null): Extract<ScreeningRowSummary, { kind: 'test' }> => ({ kind: 'test', methodLabel, month, resultLabel });
const answer: ScreeningRowSummary = { kind: 'answer', valueKind: 'text', value: methodLabel };
function row(name: string, file: RoadmapFile, expected: ScreeningRowSummary, id: 'colorectal' | 'dexa' = 'colorectal') {
  const group = screeningForm(68, 'female', file.screenings).flatMap(s => s.groups).find(g => g.id === id)!;
  const history = screeningHistory(file, id).map((entry, i) => ({ ...entry, id: entry.id && String(i) }));
  return { name, group, history, expected };
}
const cases = [
  row('method and dated letter', letter(started), test('2025-10', null)),
  row('result and later dated letter', letter(normal), test('2025-10', 'Normal')),
  row('month alone dates the test', normal, test('2025-09', 'Normal')),
  row('newer normal after abnormal', fit(fit(empty, '2024-09', 'abnormal'), '2025-09', 'normal'), test('2025-09', 'Normal')),
  row('current test after a newer entry in the list', { ...fit(normal, '2025-11', 'abnormal'), screenings: normal.screenings },
    test('2025-09', 'Normal')),
  row('first answer without current test', { ...normal, screenings: started.screenings }, answer),
  row('nothing answered', empty, null),
  row('one method', { ...empty, screenings: { ...empty.screenings, dexaScreening: 'dexa_scan', dexaLastDate: '2025-09' } },
    { ...test('2025-09', null), methodLabel: null }, 'dexa'),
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
