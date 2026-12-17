import { expect, it } from 'vitest';
import { createCoreRow } from './blood-tests';
import { canMove, moveAnswers, moveTestView, refusalText } from './move-test-view';
import { planBloodTestMove } from './record-edits';
import { createEmptyFile, createLabValue } from './roadmap-file';

const from = '2024-03-12';
const to = '2024-02-21';
const now = '2026-10-21T08:00:00Z';
const context = { from, unitOf: () => 'si' as const };
const first = createCoreRow({ id: 'a', metric: 'ldl', value: 3.2, recordedAt: from, createdAt: now });
const other = createLabValue({ id: 'c', metricName: 'ferritin', value: 5, unit: 'µg/L', comparator: '<=', recordedAt: from, createdAt: now });
const held = { ...first, id: 'b', recordedAt: to };
const ldl = { id: 'a', text: 'LDL cholesterol 3.2 mmol/L' };
const clash = { heldId: 'b', heading: "LDL cholesterol on 21 Feb '24:", held: 'keep 2.9 mmol/L (already there)', moving: 'use 3.2 mmol/L (moving)' };

it.each([
  { name: 'one', labs: [first], count: '1 value moves.', rows: [ldl], clashes: [] },
  { name: 'match', labs: [first, held], count: '1 value moves.', rows: [{ ...ldl, text: ldl.text + ' (already there, same value)' }], clashes: [] },
  { name: 'limit and clash', labs: [first, other, { ...held, value: 2.9 }], count: '2 values move.',
    rows: [ldl, { id: 'c', text: 'Ferritin ≤ 5 µg/L' }], clashes: [clash] },
])('US-04 AC10 previews $name and submits only current choices', ({ labs, count, rows, clashes }) => {
  const file = createEmptyFile({ now, deviceId: 'web' });
  file.labValues = labs;
  const plan = planBloodTestMove(file, from, to, { now });
  if (!('rows' in plan)) throw new Error(refusalText(plan));
  expect(moveTestView(plan, context)).toEqual({
    from, to, question: "Move the blood test from 12 Mar '24 to 21 Feb '24? " + count,
    rows, clashes, success: "Moved to 21 Feb '24.",
  });
  expect(canMove(plan, {}, false)).toBe(!clashes.length);
  expect(canMove(plan, { b: 'held' }, true)).toBe(false);
  expect(canMove(plan, { b: 'held' }, false)).toBe(true);
  expect(moveAnswers(plan, { b: 'held', old: 'moving' })).toEqual(clashes.length ? { b: 'held' } : {});
});
