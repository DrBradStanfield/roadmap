import { expect, it } from 'vitest';
import { matrixSaveLine } from './matrix-save-line';

it.each([
  [false, false, false, 'clear', false],
  [false, false, true, 'refused', false],
  [false, true, false, 'invalid', false],
  [false, true, true, 'invalid', false],
  [true, false, false, 'clear', true],
  [true, false, true, 'refused', true],
  [true, true, false, 'invalid', true],
  [true, true, true, 'invalid', true],
] as const)('US-03 AC4 AC5 save line for ready=%s invalid=%s refused=%s', (ready, invalid, refused, kind, tick) => {
  expect(matrixSaveLine(false, ready, invalid, refused)).toEqual({ kind, tick });
  expect(matrixSaveLine(true, ready, invalid, refused)).toEqual({ kind: 'saving', tick: false });
});
