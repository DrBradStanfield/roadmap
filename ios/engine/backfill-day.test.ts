import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';

// 10:30 UTC on 21 Oct: 21 Oct or earlier from UTC-12 to UTC+13, and 22 Oct already in UTC+14.
const now = '2026-10-21T10:30:00.000Z';
const day = '2026-10-22';
const ahead = '2026-10-22T12:00:00.000Z';

it.each([
  { kind: 'add', metric: 'weight', value: 80, day },
  { kind: 'bloodPressure', systolic: 120, diastolic: 80, day },
  { kind: 'labAddName', name: 'Ferritin', value: 90, unit: 'ug/L', day },
] as const)('US-03 AC18: $kind accepts a later day only when saved', edit => {
  const empty = newRecord(now, 'phone', 'en-NZ', 'Pacific/Auckland');
  const saved = applyEdit(empty, { kind: 'add', metric: 'ldl', value: 3, day }, ahead);
  if (!saved.ok) throw new Error(saved.message);
  expect(applyEdit(empty, edit, now).ok).toBe(false);
  const result = applyEdit(saved.file, edit, now);
  if (!result.ok) throw new Error(result.message);
  expect([...result.file.measurements, ...result.file.labValues].map(r => r.recordedAt.slice(0, 10)))
    .toEqual(Array(edit.kind === 'bloodPressure' ? 3 : 2).fill(day));
});

it('US-03 AC18: chat adds a pair on a saved day across time zones', () => {
  const empty = newRecord(now, 'phone', 'en-NZ', 'Pacific/Auckland');
  const saved = applyEdit(empty, { kind: 'add', metric: 'ldl', value: 3, day }, ahead);
  if (!saved.ok) throw new Error(saved.message);
  const edits = ['systolicBp', 'diastolicBp'].map((field, i) =>
    parseProposedEdit('propose_field_edit', { field, value: [120, 80][i], unit: 'mmHg', date: day }));
  const result = applyEdit(saved.file, { kind: 'chatEdits', part: 'review', today: '2026-10-21', edits }, now);
  if (!result.ok) throw new Error(result.message);
  expect(result.file.measurements.map(row => row.recordedAt)).toEqual([day, day]);
});
