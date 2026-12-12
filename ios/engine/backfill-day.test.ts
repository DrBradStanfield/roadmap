import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';

// 10:30 UTC on 21 Oct: 21 Oct or earlier from UTC-12 to UTC+13, and 22 Oct, the latest day on Earth, in UTC+14.
const now = '2026-10-21T10:30:00.000Z';
const day = '2026-10-22';
const later = '2026-10-23';
const empty = () => newRecord(now, 'phone', 'en-NZ', 'Pacific/Auckland');

it.each([
  { kind: 'add', metric: 'weight', value: 80 },
  { kind: 'bloodPressure', systolic: 120, diastolic: 80 },
  { kind: 'labAddName', name: 'Ferritin', value: 90, unit: 'ug/L' },
] as const)('US-03 AC18: $kind takes the latest day on Earth and refuses a later one', (edit) => {
  const result = applyEdit(empty(), { ...edit, day }, now);
  if (!result.ok) throw new Error(result.message);
  expect([...result.file.measurements, ...result.file.labValues].map((r) => r.recordedAt.slice(0, 10)))
    .toEqual(Array(edit.kind === 'bloodPressure' ? 2 : 1).fill(day));
  expect(applyEdit(empty(), { ...edit, day: later }, now).ok).toBe(false);
});

it('US-03 AC18, US-67 AC4: a chat edit keeps the phone\'s own today as its limit, above the record\'s rule', () => {
  const edits = (date: string) => ['systolicBp', 'diastolicBp'].map((field, i) =>
    parseProposedEdit('propose_field_edit', { field, value: [120, 80][i], unit: 'mmHg', date }));
  const review = (date: string, today: string) => applyEdit(empty(), { kind: 'chatEdits', part: 'review', today, edits: edits(date) }, now);
  expect(review(day, '2026-10-21')).toMatchObject({ ok: false });
  const result = review(day, day);
  if (!result.ok) throw new Error(result.message);
  expect(result.file.measurements.map((row) => row.recordedAt)).toEqual([day, day]);
});
