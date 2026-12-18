import { describe, it, expect } from 'vitest';
import { appendLabValue } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { base, NOW, ok } from './record-edits.test-helpers';
import { createMeasurement, type FileLabValue } from './roadmap-file';
import { isLabKeyWord, isLabUnitWord, PRODUCT_EVENT_NAMES } from './product-events';

describe('US-35 AC8 — bulkAppendValues is the review table’s save, as one pure rule', () => {
  const day = '2026-08-01';

  // c71d283c: a legacy row with no status is active: it takes its slot, and a correction may name it.
  it('US-35 AC8 — a legacy row with no status takes its slot, and a correctsId on it supersedes it', () => {
    const typed = ok(appendLabValue(base(), { metricName: 'tsh', value: 1.2, unit: 'mIU/L', recordedAt: day, now: NOW, source: 'manual' }));
    const { status: _s, ...legacy } = typed.file.labValues.at(-1)!;
    const file = { ...typed.file, labValues: [...typed.file.labValues.slice(0, -1), legacy as FileLabValue] };
    const row = { kind: 'lab' as const, metricName: 'tsh', value: 2.4, unit: 'mIU/L', recordedAt: day, source: 'lab_import' as const };
    const taken = bulkAppendValues(file, [row], NOW);
    expect(taken.saved).toEqual([]);
    expect(taken.skippedDuplicates).toBe(1);
    const fixed = bulkAppendValues(file, [{ ...row, correctsId: legacy.id }], NOW);
    expect(fixed.skippedDuplicates).toBe(0);
    expect(fixed.file.labValues.filter((l) => l.metricName === 'tsh').map((l) => [l.value, l.status, l.correctsId])).toEqual([
      [1.2, 'entered-in-error', null], [2.4, 'active', legacy.id],
    ]);
  });

  it('US-35 AC17 — refuses an invalid core correction without tombstoning the old row', () => {
    const file = base();
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: -1, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(result.saved).toEqual([]);
    expect(result.file).toBe(file);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.measurementRefusals).toEqual([
      { index: 0, metricType: 'ldl', reason: 'out-of-range', message: expect.any(String), bound: 'below' },
    ]);
  });

  // Brad 2026-10-20: the PSA ceiling is 10,000 ng/mL; the upload save keeps it.
  it('US-35 AC17 — saves an uploaded PSA of 9,999 and refuses 10,001, above the range, without the value', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'psa', value: 9999, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'psa', value: 10001, recordedAt: '2026-08-02', source: 'lab_import' },
    ], NOW);
    expect(result.saved.map(row => row.value)).toEqual([9999]);
    expect(result.measurementRefusals).toEqual([
      { index: 1, metricType: 'psa', reason: 'out-of-range', message: 'PSA must be at most 10,000 ng/mL', bound: 'above' },
    ]);
    expect(JSON.stringify(result.measurementRefusals)).not.toMatch(/10001|10,001/);
  });

  it.each([-1, 0, 19.99, 300.01, NaN, Infinity, -Infinity])('US-35 AC17 — refuses invalid weight %s without taking its slot', value => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'weight', value, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'weight', value: 70, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.measurementRefusals).toMatchObject([{ index: 0, metricType: 'weight', reason: Number.isFinite(value) ? 'out-of-range' : 'invalid-value' }]);
    expect(result.saved.map(row => row.value)).toEqual([70]);
    expect(result.skippedDuplicates).toBe(0);
  });

  it('US-35 AC17 — a refusal names the metric and the reason, never the value', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'weight', value: 987.65, recordedAt: day, source: 'lab_import' },
    ], NOW);
    const [refusal] = result.measurementRefusals;
    expect(refusal).toMatchObject({ metricType: 'weight', reason: 'out-of-range', bound: 'above' });
    expect(refusal.message).toMatch(/\S/);
    expect(JSON.stringify(result.measurementRefusals)).not.toMatch(/987/);
  });

  it.each([20, 300])('US-35 AC17 — accepts inclusive weight boundary %s', value => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'weight', value, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.measurementRefusals).toEqual([]);
    expect(result.saved.map(row => row.value)).toEqual([value]);
  });

  it.each(['unknown_metric', '__proto__', 'toString'])('US-35 AC17 — refuses unknown runtime metric %s without throwing', metricType => {
    const file = base();
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType, value: 70, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.file).toBe(file);
    expect(result.saved).toEqual([]);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.measurementRefusals).toMatchObject([{ index: 0, metricType, reason: 'unknown-metric' }]);
  });

  it('US-35 AC17 — a refused correction does not block a later valid correction of the same row', () => {
    const file = base();
    const before = structuredClone(file);
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: Infinity, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
      { kind: 'measurement', metricType: 'ldl', value: 3, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(result.measurementRefusals).toMatchObject([{ index: 0, reason: 'invalid-value' }]);
    expect(result.saved).toMatchObject([{ value: 3, correctsId: 'm1', recordedAt: '2026-07-14' }]);
    expect(result.file.labValues.find(row => row.id === 'm1')?.status).toBe('entered-in-error');
    expect(result.skippedDuplicates).toBe(0);
    expect(file).toEqual(before);
  });

  it('appends free slots, skips taken ones, and never mutates the input', () => {
    const file = base();
    const before = JSON.stringify(file);
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'ldl', value: 3.1, recordedAt: '2026-07-14', source: 'lab_import' }, // m1 holds it
      { kind: 'lab', metricName: 'tsh', value: 1.2, unit: 'mIU/L', recordedAt: day, source: 'lab_import' },
      { kind: 'lab', metricName: 'Ferritin', value: 1, unit: 'ug/L', recordedAt: '2026-07-14', source: 'lab_import' }, // l1 holds it
    ], NOW);
    expect(JSON.stringify(file)).toBe(before);
    expect(result.saved.map((r) => r.source)).toEqual(['lab_import', 'lab_import']);
    expect(result.skippedDuplicates).toBe(2);
    expect(result.file.measurements).toHaveLength(0);
    expect(result.file.labValues).toHaveLength(4);
    expect(result.file.meta.updatedAt).toBe(NOW);
  });

  it('US-21 AC7 — no printed unit: an uncatalogued test (INR, a ratio) is kept unitless; a catalogued one is refused and shown', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'lab', metricName: 'INR', value: 1.1, unit: '', recordedAt: day, source: 'lab_import' },
      { kind: 'lab', metricName: 'ferritin', value: 150, unit: '', recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.saved).toEqual([expect.objectContaining({ metricName: 'INR', value: 1.1, unit: '' })]);
    expect(result.refused).toEqual([expect.objectContaining({ key: 'ferritin', unit: '' })]);
  });

  it('a second row of the batch on the same slot is skipped, not doubled', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'hdl', value: 1.4, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'hdl', value: 1.5, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.saved).toHaveLength(1);
    expect(result.skippedDuplicates).toBe(1);
  });

  it('correctsId supersedes the row while it still holds the slot: flip, append on the OLD date, once', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
      { kind: 'measurement', metricType: 'ldl', value: 2.9, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' }, // stale by now
      { kind: 'lab', metricName: 'ferritin', value: 190, unit: 'ug/L', recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'l1' },
    ], NOW);
    expect(result.saved).toHaveLength(2);
    expect(result.skippedDuplicates).toBe(1);
    const m = result.file.labValues;
    expect(m.find((r) => r.id === 'm1')!.status).toBe('entered-in-error');
    const fresh = m.find((r) => r.correctsId === 'm1')!;
    expect(fresh.value).toBe(3.0);
    expect(fresh.recordedAt).toBe('2026-07-14');
    expect(m.filter((r) => r.status === 'active' && r.metricName === 'ldl')).toHaveLength(1);
    const l = result.file.labValues;
    expect(l.find((r) => r.id === 'l1')!.status).toBe('entered-in-error');
    expect(l.find((r) => r.correctsId === 'l1')!.value).toBe(190);
  });

  it('a correctsId naming a row in another slot, or an inactive one, is skipped', () => {
    const wrongSlot = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: '2026-08-01', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(wrongSlot.saved).toHaveLength(0);
    expect(wrongSlot.skippedDuplicates).toBe(1);
    const flipped = base();
    flipped.labValues[0].status = 'entered-in-error';
    const inactive = bulkAppendValues(flipped, [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(inactive.saved).toHaveLength(0);
  });

  it('a correctsId of the other kind is skipped, never resolved against the wrong list (US-35 AC8)', () => {
    // w0 is measurements[0]; a lab row naming it must not flip labValues[0].
    const file = base();
    file.measurements.push(createMeasurement({ id: 'w0', metricType: 'weight', value: 80, recordedAt: '2026-07-14', createdAt: '2026-07-14T08:00:00Z' }));
    const crossed = bulkAppendValues(file, [
      { kind: 'lab', metricName: 'ferritin', value: 190, unit: 'ug/L', recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'w0' },
      { kind: 'measurement', metricType: 'weight', value: 81, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'l1' },
    ], NOW);
    expect(crossed.saved).toHaveLength(0);
    expect(crossed.skippedDuplicates).toBe(2);
    expect(crossed.file.labValues.every((l) => l.status === 'active')).toBe(true);
    expect(crossed.file.measurements.every((m) => m.status === 'active')).toBe(true);
  });

  it('writes nothing and keeps the clock when every row is skipped', () => {
    const file = base();
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: 3.1, recordedAt: '2026-07-14', source: 'lab_import' },
    ], NOW);
    expect(result.file).toBe(file);
  });
});

describe('US-21 phase 3 — every catalogued lab value is stored in SI', () => {
  it('US-21 phase 3 — the bulk save converts too, and hands back the rows it refused', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'lab', metricName: 'Vitamin D', value: 32, unit: 'ng/mL', referenceLow: 30, referenceHigh: 100, recordedAt: '2026-08-14', source: 'lab_import' },
      { kind: 'lab', metricName: 'ferritin', value: 210, unit: 'pmol/L', recordedAt: '2026-08-14', source: 'lab_import' },
      { kind: 'lab', metricName: 'Plateletcrit', value: 44, unit: 'U/mL', recordedAt: '2026-08-14', source: 'lab_import' },
    ], NOW);
    expect(result.saved).toHaveLength(2);
    expect(result.saved[0]).toMatchObject({ metricName: 'Vitamin D', unit: 'nmol/L', value: 79.872, referenceLow: 74.88 });
    expect(result.saved[1]).toMatchObject({ metricName: 'Plateletcrit', unit: 'U/mL', value: 44 });
    expect(result.refused).toEqual([{ key: 'ferritin', unit: 'pmol/L', message: expect.stringContaining('µg/L') }]);
    // The usage signal's two words, and nothing else: `lab_unit_refused` counts
    // which spelling to add next, never the number that was refused.
    expect(isLabKeyWord(result.refused[0].key)).toBe(true);
    expect(isLabUnitWord(result.refused[0].unit)).toBe(true);
    expect(isLabUnitWord('210')).toBe(false);
    expect(PRODUCT_EVENT_NAMES).toContain('lab_unit_refused');
    // A refused row is not a duplicate: the two counters answer different questions.
    expect(result.skippedDuplicates).toBe(0);
    // Nothing of the refused row reached the record — not even its slot.
    expect(result.file.labValues.some((l) => l.metricName === 'ferritin' && l.recordedAt === '2026-08-14')).toBe(false);
  });
});

describe('US-03 AC7 — the record refuses 0 for lipids and ApoB, and takes it for PSA and Lp(a)', () => {
  it('an upload save (bulkAppendValues) refuses LDL 0 below the range and saves PSA and Lp(a) 0', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'ldl', value: 0, recordedAt: '2026-08-01', source: 'lab_import' },
      { kind: 'measurement', metricType: 'psa', value: 0, recordedAt: '2026-08-01', source: 'lab_import' },
      { kind: 'measurement', metricType: 'lpa', value: 0, recordedAt: '2026-08-01', source: 'lab_import' },
    ], NOW);
    expect(result.measurementRefusals).toEqual([
      { index: 0, metricType: 'ldl', reason: 'out-of-range', message: 'LDL-c must be above 0', bound: 'below' },
    ]);
    expect(result.saved.map(row => ['metricName' in row && row.metricName, row.value])).toEqual([['psa', 0], ['lpa', 0]]);
  });
});

// Mount 3a (US-29 AC4a): a bare day and ISO midnight name one slot, so an append in one form onto an active row held in
// the other is skipped as the same slot, for a core value and for another lab, both ways.
describe('bulkAppendValues: a bare day and ISO midnight are one slot', () => {
  const ISO = '2025-09-02T00:00:00.000Z';
  const DAY = '2025-09-02';
  it.each([
    ['a core value, ISO held, bare day appended', 'measurement', ISO, DAY],
    ['a core value, bare day held, ISO appended', 'measurement', DAY, ISO],
    ['another lab, ISO held, bare day appended', 'lab', ISO, DAY],
    ['another lab, bare day held, ISO appended', 'lab', DAY, ISO],
  ] as const)('%s: skipped, no second active row', (_case, kind, held, appended) => {
    const row = (recordedAt: string, value: number) => (kind === 'measurement'
      ? { kind, metricType: 'ldl', value, recordedAt, source: 'lab_import' as const }
      : { kind, metricName: 'ferritin', value, unit: 'µg/L', recordedAt, source: 'lab_import' as const });
    const first = bulkAppendValues(base(), [row(held, 2.8)], NOW);
    expect(first.saved).toHaveLength(1);
    const second = bulkAppendValues(first.file, [row(appended, 3.1)], NOW);
    expect(second.saved).toEqual([]);
    expect(second.skippedDuplicates).toBe(1);
    const name = kind === 'measurement' ? 'ldl' : 'ferritin';
    expect(second.file.labValues.filter((l) => l.metricName === name && l.status === 'active' && l.recordedAt.startsWith(DAY))).toHaveLength(1);
  });
});
