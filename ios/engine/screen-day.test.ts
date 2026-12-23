process.env.TZ = 'America/Los_Angeles';

import { expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';

// The record allows the latest day on Earth. Screens stop at the phone's today.
const now = '2026-10-22T03:00:00.000Z';
const today = '2026-10-21';
const tomorrow = '2026-10-22';
const empty = () => newRecord(now, 'phone', 'en-US', 'America/Los_Angeles');

it.each([
  { kind: 'add', metric: 'weight', value: 80 },
  { kind: 'bloodPressure', systolic: 120, diastolic: 80 },
  { kind: 'labAddName', name: 'Ferritin', value: 90, unit: 'ug/L' },
] as const)('US-03 AC18: $kind takes the phone\'s today and refuses its tomorrow', (edit) => {
  expect(applyEdit(empty(), { ...edit, day: today }, now).ok).toBe(true);
  expect(applyEdit(empty(), { ...edit, day: tomorrow }, now).ok).toBe(false);
});

it('US-03 AC18: a supplement starting tomorrow is refused, as before', () => {
  const supplement = { kind: 'supplement', supplementKey: 'omega3', supplementName: 'Omega-3', status: 'active' } as const;
  expect(applyEdit(empty(), { ...supplement, startedAt: today }, now).ok).toBe(true);
  expect(applyEdit(empty(), { ...supplement, startedAt: tomorrow }, now)).toMatchObject({ ok: false, reason: 'invalid-date' });
});
