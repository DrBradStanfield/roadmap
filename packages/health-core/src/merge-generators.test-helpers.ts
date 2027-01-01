import * as fc from 'fast-check';
import { buildErasedFile } from './erase';
import { resolveLabCatalogEntry } from './lab-catalog';
import { mergeFiles } from './merge';
import { appendLabValue, appendMeasurement, correctValue, findActiveInSlot } from './record-edits';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { UNIT_DEFS } from './units';

type Generated<A> = A extends fc.Arbitrary<infer T> ? T : never;
const write = fc.record({
  metricType: fc.constantFrom('weight', 'waist', 'hdl', 'ldl', 'ferritin', 'transferrin'),
  day: fc.integer({ min: 1, max: 3 }),
  fraction: fc.integer({ min: 1, max: 100 }),
});
const edits = fc.array(fc.oneof(
  { weight: 10, arbitrary: write },
  { weight: 2, arbitrary: fc.constant('listed' as const) },
  { weight: 1, arbitrary: fc.constantFrom('dated', 'undated') },
), { maxLength: 9 });
export const history = fc.record({
  first: write,
  shared: edits,
  skew: fc.oneof(fc.constant(0), fc.integer({ min: -86_400, max: 86_400 })),
  left: edits,
  right: edits,
});

function context(branch: number, tick: number) {
  return { deviceId: String(branch), now: new Date(Date.UTC(2026, 0, 8, 0, 0, tick)).toISOString() };
}

function apply(file: RoadmapFile, steps: Generated<typeof edits>, branch: number, offset: number) {
  return steps.reduce((own, edit, index) => {
    const ctx = context(branch, offset + index);
    if (typeof edit === 'string') {
      const erased = buildErasedFile({ own, stored: own, device: null, ctx });
      if (edit !== 'listed') delete erased.erasedRows;
      if (edit === 'undated') delete erased.meta.erasedAt;
      return erased;
    }
    const { metricType, day, fraction } = edit;
    const recordedAt = '2026-01-0' + day;
    const lab = metricType === 'ferritin' || metricType === 'transferrin';
    const range = lab ? null : UNIT_DEFS[metricType].validationRange.si;
    const value = range ? range.min + (range.max - range.min) * fraction / 101 : fraction;
    const old = findActiveInSlot(own, lab ? 'lab' : 'measurement', metricType, recordedAt);
    const fields = { recordedAt, value, now: ctx.now };
    const result = old
      ? correctValue(own, { id: old.id, newValue: value, now: ctx.now })
      : lab
        ? appendLabValue(own, { ...fields, metricName: metricType, unit: resolveLabCatalogEntry(metricType)!.unit })
        : appendMeasurement(own, { ...fields, metricType });
    if (!result.ok) throw new Error(result.reason);
    // A random UUID would change the tie-break on replay.
    result.row.id = [branch, 9 - index].join('-');
    return result.file;
  }, file);
}

export const merge = (a: RoadmapFile, b: RoadmapFile) => mergeFiles(a, b, context(4, 0));
export function copies({ first, shared, skew, left, right }: Generated<typeof history>) {
  const base = apply(createEmptyFile(context(0, -100)), [first, ...shared], 0, -99);
  return [apply(base, left, 1, -skew), apply(base, right, 2, skew)];
}

export const rows = (file: RoadmapFile) => [...file.measurements, ...file.labValues];
export type Row = ReturnType<typeof rows>[number];
export const slot = (row: Row) =>
  ('metricType' in row ? row.metricType : row.metricName) + '@' + row.recordedAt.slice(0, 10);
