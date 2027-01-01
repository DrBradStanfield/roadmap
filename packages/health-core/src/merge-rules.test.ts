import { it } from 'vitest';
import * as fc from 'fast-check';
import { isDeepStrictEqual } from 'node:util';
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
const history = fc.record({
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

const merge = (a: RoadmapFile, b: RoadmapFile) => mergeFiles(a, b, context(4, 0));
const rows = (file: RoadmapFile) => [...file.measurements, ...file.labValues];
const epoch = (file: RoadmapFile) => file.meta.eraseEpoch ?? 0;
function copies({ first, shared, skew, left, right }: Generated<typeof history>) {
  const base = apply(createEmptyFile(context(0, -100)), [first, ...shared], 0, -99);
  return [apply(base, left, 1, -skew), apply(base, right, 2, skew)];
}

const numRuns = Number(process.env.PROOF_RUNS ?? 100);
if (!Number.isSafeInteger(numRuns) || numRuns < 1) throw new Error('Invalid PROOF_RUNS');

type Rule = (a: RoadmapFile, b: RoadmapFile, merged: RoadmapFile) => boolean;

function rule(name: string, check: Rule) {
  it(name, async () => {
    await fc.assert(fc.property(history, (input) => {
      const [a, b] = copies(input);
      return check(a, b, merge(a, b));
    }), { seed: 6411, numRuns });
  }, 60_000 + numRuns * 20);
}

rule('mergeFiles chooses the same record in either order', (a, b, merged) =>
  isDeepStrictEqual(merged, merge(b, a)));

rule('US-11 keeps unseen rows and drops every listed row', (a, b, merged) => {
  const listed = new Set([...(a.erasedRows?.ids ?? []), ...(b.erasedRows?.ids ?? [])]);
  const expected = new Set([...rows(a), ...rows(b)].map(r => r.id).filter(id => !listed.has(id)));
  return isDeepStrictEqual(new Set(rows(merged).map(r => r.id)), expected);
});

rule('US-11 eraseEpoch keeps the higher epoch', (a, b, merged) =>
  epoch(merged) === Math.max(epoch(a), epoch(b)));

rule('mergeSlotted never reverses entered-in-error', (a, b, merged) => {
  const marked = new Set([...rows(a), ...rows(b)].filter(r => r.status === 'entered-in-error').map(r => r.id));
  return rows(merged).every(r => !marked.has(r.id) || r.status === 'entered-in-error');
});

rule('mergeSlotted leaves at most one active row per metric and day', (_, __, merged) => {
  const active = rows(merged).filter(r => r.status === 'active');
  const slots = active.map(r => ['metricType' in r ? r.metricType : r.metricName, r.recordedAt].join('@'));
  return new Set(slots).size === active.length;
});
