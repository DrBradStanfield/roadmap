import { it } from 'vitest';
import * as fc from 'fast-check';
import { deepStrictEqual, ok } from 'node:assert';
import { isImported, rowIsNewer } from './merge-rows';
import type { RoadmapFile } from './roadmap-file';
import { copies, history, importConflict, importKind, merge, rows, slot, type Row } from './merge-generators.test-helpers';

const epoch = (file: RoadmapFile) => file.meta.eraseEpoch ?? 0;
const start = (file: RoadmapFile) => file.erasedRows?.fromEpoch ?? epoch(file) + 1;
const numRuns = process.env.CI ? 1000 : Number(process.env.PROOF_RUNS ?? 1000);
if (!Number.isSafeInteger(numRuns) || numRuns < 1) throw new Error('Invalid PROOF_RUNS');

function admitted(a: RoadmapFile, b: RoadmapFile, merged: RoadmapFile) {
  const [high, low] = epoch(a) >= epoch(b) ? [a, b] : [b, a];
  deepStrictEqual(epoch(merged), epoch(high));
  const listed = new Set([...(a.erasedRows?.ids ?? []), ...(b.erasedRows?.ids ?? [])]);
  deepStrictEqual(merged.erasedRows?.ids ?? [], [...listed].sort());
  deepStrictEqual(start(merged), epoch(a) === epoch(b) ? Math.max(start(a), start(b)) : start(high));

  const covered = epoch(low) + 1 >= start(high);
  const stamp = high.meta.erasedAt;
  const kept = rows(low).filter(r => covered || (stamp && r.createdAt >= stamp));
  return [...rows(high), ...kept].filter(r => !listed.has(r.id));
}

function checkRows(pool: Row[], result: Row[]) {
  const crisis = importKind(pool) === 'crisis';
  function wins(row: Row, held: Row) {
    if (isImported(row) !== isImported(held)) return isImported(row) === crisis;
    return row.createdAt === held.createdAt ? row.id > held.id : row.createdAt > held.createdAt;
  }
  const marked = new Set(pool.filter(r => r.status === 'entered-in-error').map(r => r.id));
  const winners = new Map<string, Row>();
  for (const row of pool) {
    if (marked.has(row.id)) continue;
    const held = winners.get(slot(row));
    if (!held || wins(row, held)) {
      winners.set(slot(row), row);
    }
  }
  const sources = new Map(pool.map(r => [r.id, r]));
  deepStrictEqual(result.map(r => r.id).sort(), [...sources.keys()].sort(), 'US-11 admitted rows');
  for (const row of result) {
    const source = sources.get(row.id)!;
    const status = winners.get(slot(source))?.id === row.id ? 'active' : 'entered-in-error';
    deepStrictEqual(row, { ...source, status }, 'source content and slot winner');
  }
}

function projection(file: RoadmapFile) {
  return { rows: rows(file).sort((x, y) => x.id < y.id ? -1 : 1), erasedRows: file.erasedRows };
}

function coverage() {
  const counts = { conflict: 0, corrected: 0, tie: 0, leftWins: 0, dated: 0, undated: 0, ordinary: 0, crisis: 0 };
  function count(a: RoadmapFile, b: RoadmapFile, result: Row[]) {
    if (epoch(a) !== epoch(b)) {
      const high = epoch(a) > epoch(b) ? a : b;
      if (!high.erasedRows) counts[high.meta.erasedAt ? 'dated' : 'undated']++;
      return;
    }
    const kind = importConflict(result);
    if (kind) counts[kind]++;
    for (const left of rows(a)) {
      if (left.status !== 'active' || !left.id.startsWith('1-')) continue;
      const right = rows(b).find(r => r.status === 'active' && r.id.startsWith('2-') && slot(r) === slot(left));
      if (!right) continue;
      counts.conflict++;
      if (left.correctsId && left.correctsId === right.correctsId) counts.corrected++;
      if (left.createdAt === right.createdAt) counts.tie++;
      if (result.some(r => r.id === left.id && r.status === 'active')) counts.leftWins++;
    }
  }
  return { counts, count };
}

it('US-64 checks two copies, their erase lists and both ways to merge again', async () => {
  const { counts, count } = coverage();
  await fc.assert(fc.property(history, input => {
    const [a, b] = copies(input);
    const merged = merge(a, b);
    deepStrictEqual(merged, merge(b, a), 'merge order');
    ok(merged.profile.updatedAt, 'required profile timestamp');
    checkRows(admitted(a, b, merged), rows(merged));
    count(a, b, rows(merged));
    const expected = projection(merged);
    for (const copy of [a, b]) {
      deepStrictEqual(projection(merge(merged, copy)), expected, 'repeat on right');
      deepStrictEqual(projection(merge(copy, merged)), expected, 'repeat on left');
    }
  }), { seed: 6411, numRuns });
  if (numRuns >= 1000) for (const [name, hits] of Object.entries(counts)) ok(hits, name);
}, Math.max(30_000, numRuns * 5));

it('equal creation times favour the greater id in either order', () => {
  const a = { id: 'a', createdAt: '2026-01-01' };
  const b = { ...a, id: 'b' };
  ok(rowIsNewer(b, a));
  ok(!rowIsNewer(a, b));
});
