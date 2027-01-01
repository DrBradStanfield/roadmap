import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as fc from 'fast-check';
import { it } from 'vitest';
import { copies, history, merge } from './merge-generators';
import type { RoadmapFile } from './roadmap-file';

const cwd = fileURLToPath(new URL('../../../proofs/', import.meta.url));
const cached = join(homedir(), 'Library/Caches/lean-pilot/lean-4.37.1-darwin_aarch64/bin/lean');
const lean = process.env.LEAN_BIN ?? (existsSync(cached) ? cached : 'lean');
const installed = spawnSync(lean, ['--version'], {
  cwd, encoding: 'utf8', env: { ...process.env, ELAN_NO_INSTALL: '1' },
}).stdout?.includes('version 4.37.1,');
const count = 10_000;

function example([a, b]: RoadmapFile[]) {
  const rows = [...a.measurements, ...b.measurements];
  const ids = [...new Set(rows.map(r => r.id))].sort();
  const targets = [...new Set([...ids, ...rows.map(r => r.correctsId)])];
  const roots = [...new Set([...ids, ...(a.erasedRows?.ids ?? []), ...(b.erasedRows?.ids ?? [])])].sort();
  const slots = new Map<string, number>();
  const catalog = ids.map(id => {
    const row = rows.find(r => r.id === id)!;
    const key = row.metricType + '@' + row.recordedAt.slice(0, 10);
    if (!slots.has(key)) slots.set(key, slots.size);
    return { root: roots.indexOf(id), slot: slots.get(key), created: Date.parse(row.createdAt),
      correctsId: row.correctsId === null ? null : targets.indexOf(row.correctsId), source: null };
  });

  function snapshot(file: RoadmapFile) {
    const epoch = file.meta.eraseEpoch ?? 0;
    return {
      states: ids.map(id => {
        const row = file.measurements.find(r => r.id === id);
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
    ...rows.find(r => r.id === id), status: expected.states[i] === 1 ? 'active' : 'entered-in-error',
  }] : []);
  const actual = [...result.measurements].sort((x, y) => x.id < y.id ? -1 : 1);
  if (!isDeepStrictEqual(rebuilt, actual)) throw new Error('Unexpected measurement content');
  return { input: { catalog, roots: roots.length, left: snapshot(a), right: snapshot(b) }, expected };
}

it.skipIf(!installed)(`Lean 4.37.1 merge model matches ${count} histories (skips without Lean 4.37.1)`, async () => {
  const examples = Array.from(await fc.sample(history, { seed: 6411, numRuns: count }), h => example(copies(h)));
  const run = spawnSync(lean, ['--run', 'Merge.lean'], {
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
