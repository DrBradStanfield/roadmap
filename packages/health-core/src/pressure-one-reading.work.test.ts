/**
 * US-13 AC27: what one change in the upload review costs, counted and not timed. The pairing runs once for each lab
 * report, however many rows it has. A row reads the additional list at its own place, so the reads of a row do not
 * grow with the list. Mutation: `valueAt` building the whole offered list fails the second test. Synthetic values only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnifiedExtractionResult } from './lab-extraction';
import { pressureMates } from './pressure-readings';
import { extracted, holding, NOW, opened } from './pressure-one-reading.test-helpers';
import { transition } from './upload-flow';
import { uploadList } from './upload-list';
import { uploadReview } from './upload-review';
import { uploadView } from './upload-view';

vi.mock('./pressure-readings', async (original) => {
  const real = await original<typeof import('./pressure-readings')>();
  return { ...real, pressureMates: vi.fn(real.pressureMates) };
});

const reads = { names: 0 };
/** A pressure pair in `values` and `count` other tests in the additional list, each counting how often its name is read. */
function report(count: number): UnifiedExtractionResult {
  const additionalValues = Array.from({ length: count }, (_, i) => ({
    get name() { reads.names++; return `test_${i}`; }, value: i + 1, unit: 'U/L', comparator: undefined,
  }));
  return { ...extracted({ values: 'S120 D80' }), additionalValues: additionalValues as unknown as UnifiedExtractionResult['additionalValues'] };
}

/** One edit, then what both clients draw from it. */
function changeOnce(count: number, files = 2) {
  const s = opened(Array.from({ length: files }, () => ({})), 'web', () => report(count));
  vi.mocked(pressureMates).mockClear();
  reads.names = 0;
  const changed = transition(s, { type: 'chose', id: 'f0', change: { edit: 'v0', value: 130 }, now: NOW }).state;
  const record = holding('/');
  const review = uploadReview(changed, record, NOW);
  uploadView(changed, record, NOW, review, false, () => 'si');
  const { rows } = uploadList(changed, record, NOW, review, () => 'si');
  return { rows: rows.length, pairings: vi.mocked(pressureMates).mock.calls.length, readsPerRow: reads.names / (files * count) };
}

describe('US-13 AC27: one change in a review with many rows', () => {
  beforeEach(() => { reads.names = 0; });

  it('pairs each report once', () => {
    expect(changeOnce(40)).toMatchObject({ rows: 84, pairings: 2 });
    expect(changeOnce(160, 3)).toMatchObject({ rows: 486, pairings: 3 });
  });

  it('reads a row no more often when the list is four times as long', () => {
    expect(changeOnce(160).readsPerRow).toBe(changeOnce(40).readsPerRow);
  });
});
