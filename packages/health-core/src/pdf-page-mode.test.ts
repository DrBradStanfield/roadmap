import { expect, it } from 'vitest';
import { pdfPageMode } from './upload-rules';

it.each([
  [0, 0, 'image'],
  [50, 1, 'image'],
  [51, 0, 'text'],
  [84, 0.099, 'text'],
  [84, 0.10, 'both'],
  [1000, 1, 'both'],
] as const)('US-12: %i characters and image share %f give %s', (length, share, mode) => {
  expect(pdfPageMode(length, share)).toBe(mode);
});
