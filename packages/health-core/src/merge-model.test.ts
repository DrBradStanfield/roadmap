import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as fc from 'fast-check';
import { it } from 'vitest';
import { copies, history, importConflict, merge, rows, slot } from './merge-generators.test-helpers';
import { isImported } from './merge-rows';
import { BP_THRESHOLDS } from './units';
import type { RoadmapFile } from './roadmap-file';

const cwd = fileURLToPath(new URL('../../../proofs/', import.meta.url));
const lean = process.env.LEAN_BIN;
const count = 20_000;

function keys() {
  const ids = new Map<string, number>();
  return (...parts: string[]) => {
    const key = JSON.stringify(parts);
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  };
}

function example([a, b]: RoadmapFile[]) {
  const sources = [...rows(a), ...rows(b)];
  const ids = [...new Set(sources.map(r => r.id))].sort();
  const targets = [...new Set([...ids, ...sources.map(r => r.correctsId)])];
  const roots = [...new Set([...ids, ...(a.erasedRows?.ids ?? []), ...(b.erasedRows?.ids ?? [])])].sort();
  const slotId = keys();
  const reading = keys();
  const pair = keys();
  const catalog = ids.map(id => {
    const row = sources.find(r => r.id === id)!;
    const top = 'metricType' in row && row.metricType === 'systolic_bp';
    const source = 'metricType' in row && isImported(row) ? {
      reading: reading(row.source, row.externalId ?? row.id),
      pair: pair(row.source, row.createdAt, row.recordedAt),
      half: top ? 1 : 2,
      high: row.value >= (top ? BP_THRESHOLDS.crisisSys : BP_THRESHOLDS.crisisDia),
    } : null;
    return { root: roots.indexOf(id), slot: slotId(slot(row)), created: Date.parse(row.createdAt),
      correctsId: row.correctsId === null ? null : targets.indexOf(row.correctsId), source };
  });

  function snapshot(file: RoadmapFile) {
    const all = rows(file);
    const epoch = file.meta.eraseEpoch ?? 0;
    return {
      states: ids.map(id => {
        const row = all.find(r => r.id === id);
        return !row ? 0 : row.status === 'active' ? 1 : 2;
      }),
      erased: (file.erasedRows?.ids ?? []).map(id => roots.indexOf(id)),
      gate: { epoch, start: file.erasedRows?.fromEpoch ?? epoch + 1,
        stamp: file.meta.erasedAt ? Date.parse(file.meta.erasedAt) : 0 },
      clock: file.meta.lamport,
    };
  }
  const result = merge(a, b);
  const expected = snapshot(result);
  const rebuilt = ids.flatMap((id, i) => expected.states[i] ? [{
    ...sources.find(r => r.id === id), status: expected.states[i] === 1 ? 'active' : 'entered-in-error',
  }] : []);
  const actual = rows(result).sort((x, y) => x.id < y.id ? -1 : 1);
  if (!isDeepStrictEqual(rebuilt, actual)) throw new Error('Unexpected row content');
  const kind = importConflict(actual);
  return { kind, input: { catalog, roots: roots.length, left: snapshot(a), right: snapshot(b) }, expected };
}

it.skipIf(!lean)(`US-64 Lean merge model matches ${count} histories with LEAN_BIN`, async () => {
  const examples = Array.from(await fc.sample(history, { seed: 6411, numRuns: count }), h => example(copies(h)));
  for (const kind of ['ordinary', 'crisis']) {
    if (!examples.some(e => e.kind === kind)) throw new Error(`No ${kind} import conflicts`);
  }
  const run = spawnSync(lean!, ['--run', 'Merge.lean'], {
    cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    input: examples.map(e => JSON.stringify(e.input)).join('\n') + '\n',
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(run.stderr || run.stdout.slice(0, 500));
  const lines = run.stdout.trim().split('\n');
  if (lines.length !== count) throw new Error(`Received ${lines.length} answers`);
  examples.forEach(({ expected }, i) => {
    if (!isDeepStrictEqual(JSON.parse(lines[i]), expected)) throw new Error(`Merge differs at case ${i}`);
  });
}, 180_000);
