import * as fc from 'fast-check';
import { buildErasedFile } from './erase';
import { mergeFiles } from './merge';
import { appendMeasurement, correctValue, findActiveInSlot } from './record-edits';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { UNIT_DEFS } from './units';

type Generated<A> = A extends fc.Arbitrary<infer T> ? T : never;
const write = fc.record({
  metricType: fc.constantFrom('weight', 'waist', 'hdl', 'ldl'),
  day: fc.integer({ min: 1, max: 3 }),
  fraction: fc.integer({ min: 1, max: 100 }),
});
const edits = fc.array(fc.option(write), { maxLength: 9 });
export const history = fc.record({
  first: write,
  shared: edits,
  skew: fc.integer({ min: 1, max: 86_400 }),
  left: edits,
  right: edits,
});

function context(branch: number, tick: number) {
  return { deviceId: String(branch), now: new Date(Date.UTC(2026, 0, 8, 0, 0, tick)).toISOString() };
}

function apply(file: RoadmapFile, steps: Generated<typeof edits>, branch: number, offset: number) {
  return steps.reduce((own, edit, index) => {
    const ctx = context(branch, offset + index);
    if (!edit) return buildErasedFile({ own, stored: own, device: null, ctx });
    const { metricType, day, fraction } = edit;
    const recordedAt = '2026-01-0' + day;
    const { min, max } = UNIT_DEFS[metricType].validationRange.si;
    const value = min + (max - min) * fraction / 101;
    const old = findActiveInSlot(own, 'measurement', metricType, recordedAt);
    const result = old
      ? correctValue(own, { id: old.id, newValue: value, now: ctx.now })
      : appendMeasurement(own, { metricType, recordedAt, value, now: ctx.now });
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
