import { it } from 'vitest';
import * as fc from 'fast-check';
import { isDeepStrictEqual } from 'node:util';
import type { RoadmapFile } from './roadmap-file';
import { copies, history, merge } from './merge-generators';

const rows = (file: RoadmapFile) => [...file.measurements, ...file.labValues];
const epoch = (file: RoadmapFile) => file.meta.eraseEpoch ?? 0;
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
