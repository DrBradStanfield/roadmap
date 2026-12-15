// US-78 AC2-5, AC14 and AC19. Compare whole files at a common clock and author.
import { expect, it } from 'vitest';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { mergeFiles } from './merge';
import { migrateFile } from './migrate';
import { buildErasedFile } from './erase';
import { MemoryAdapter } from './memory-adapter';
import { recordSync } from './roadmap-doc';
import { concurrentRows, ctx, decision, expectedRows, provider, versionFive } from './medication-record.fixtures';

const merge = (a: RoadmapFile, b: RoadmapFile) => mergeFiles(a, b, ctx);
const earlier = '2026-08-01T13:00:00+02:00';
const later = '2026-08-01T13:00:00.000Z';
const error = 'entered-in-error' as const;

it('concurrent imports keep the latest instant, smallest link and permanent error independently', () => {
  const a = versionFive();
  const b = versionFive();
  Object.assign(a.medicationRecords[0], { correctsId: 'z', createdAt: earlier });
  Object.assign(b.medicationRecords[0], { correctsId: 'a', status: error });
  b.medicationDecisions.push(...concurrentRows().medicationDecisions);
  const result = merge(a, b);
  expect(result).toEqual(merge(b, a));
  expect(result.medicationRecords).toEqual([{ ...provider, correctsId: 'a', status: error }]);
  expect(result.medicationDecisions).toEqual(expectedRows().medicationDecisions);
  for (const again of [merge(result, result), merge(result, versionFive())]) {
    expect(again.medicationRecords).toEqual(result.medicationRecords);
    expect(again.medicationDecisions).toEqual(result.medicationDecisions);
  }
  expect(a.medicationRecords[0].status).toBe('active');
});

it('quarantines reused ids for every immutable field, preserving the base and both decisions', () => {
  const changes = {
    externalId: 'other', sourceId: 'other', resourceType: 'MedicationOrder', fhirId: 'b', fhirVersion: 'other',
    lastUpdated: earlier, versionId: '2', displayName: null, codes: [], providerStatus: null, dates: [],
    directions: [...provider.directions].reverse(), qualifiers: [],
  };
  for (const [key, value] of Object.entries(changes)) {
    const a = versionFive();
    const b = versionFive();
    Object.assign(b.medicationRecords[0], { [key]: value });
    b.medicationDecisions[0].action = 'removed';
    const both = merge(a, b);
    expect(both).toEqual(merge(b, a));
    for (const rows of [both.medicationRecords, both.medicationDecisions]) {
      expect(rows).toHaveLength(2);
      expect(rows[1].id).toMatch(new RegExp('^' + rows[0].id + '#dup-[a-f0-9]{8}$'));
    }
    expect(both.medicationRecords[0].id).toBe(provider.id);
    expect(both.medicationDecisions[0].id).toBe(decision.id);
    expect(merge(both, b)).toMatchObject({ medicationRecords: both.medicationRecords, medicationDecisions: both.medicationDecisions });
  }
});

it.each([false, true])('verify-after-write retains different ids for one external version in either save order (reverse %s)', async (reverse) => {
  const sync = recordSync(new MemoryAdapter(), ctx.deviceId, ctx.now);
  const copies = [versionFive(), { ...versionFive(), ...concurrentRows() }];
  if (reverse) copies.reverse();
  await sync.save(copies[0]);
  const saved = await sync.save(copies[1]);
  expect(saved.attempts).toBe(0);
  expect(saved.verified).toMatchObject(expectedRows());
  expect(await sync.load()).toMatchObject(expectedRows());
});

it('drops listed roots and descendants on load and on both sides even after a fresh timestamp', () => {
  const stale = versionFive();
  const erased = buildErasedFile({ own: stale, stored: null, device: null, ctx });
  for (const row of [...stale.medicationRecords, ...stale.medicationDecisions]) {
    row.id += '#dup-00000001';
    row.createdAt = later;
  }
  const dirty = { ...stale, meta: erased.meta, erasedRows: erased.erasedRows };
  for (const file of [migrateFile(dirty, ctx), merge(dirty, stale), merge(stale, dirty)]) {
    expect(file.medicationRecords).toEqual([]);
    expect(file.medicationDecisions).toEqual([]);
  }
});

it('rescues unseen rows across a covered erase; past an erase with no list only decisions made after it stay', () => {
  const erased = buildErasedFile({ own: createEmptyFile(ctx), stored: null, device: null, ctx });
  const stale = versionFive();
  expect(merge(stale, erased).medicationRecords).toEqual([provider]);
  expect(merge(stale, erased).medicationDecisions).toEqual([decision]);
  delete erased.erasedRows;
  erased.meta.erasedAt = ctx.now;
  stale.medicationRecords.push({ ...provider, id: 'before', createdAt: earlier, lastUpdated: later });
  stale.medicationDecisions.push({ ...decision, id: 'before-d', createdAt: earlier });
  expect(merge(stale, erased)).toMatchObject({ medicationRecords: [], medicationDecisions: [decision] });
  delete erased.meta.erasedAt;
  expect(merge(erased, stale)).toMatchObject({ medicationRecords: [], medicationDecisions: [] });
});

function groupings(a: RoadmapFile, b: RoadmapFile, c: RoadmapFile) {
  return [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]
    .flatMap(([x, y, z]) => [merge(merge(x, y), z), merge(x, merge(y, z))]);
}

it('all orders agree on concurrent imports, withdrawal and reconnect across two partial erase lists', () => {
  const a = versionFive();
  const b = versionFive();
  const offline = versionFive();
  for (const copy of [a, b]) Object.assign(copy.meta, { eraseEpoch: 1, erasedAt: earlier });
  a.erasedRows = { fromEpoch: 1, ids: ['r2'] };
  b.erasedRows = { fromEpoch: 1, ids: ['d2'] };
  Object.assign(a.medicationRecords[0], { createdAt: later, correctsId: 'a' });
  Object.assign(b.medicationRecords[0], { status: error, correctsId: 'b' });
  b.medicationRecords.push({ ...provider, id: 'withdrawn', status: error, externalId: 'version-b', displayName: null, providerStatus: error });
  b.medicationDecisions.push(...concurrentRows().medicationDecisions);
  offline.medicationRecords.push(...concurrentRows().medicationRecords);
  offline.medicationDecisions.push({ ...decision, id: 'unseen' });
  const results = groupings(a, b, offline);
  expect(results[0]).toMatchObject({
    medicationRecords: [{ ...provider, status: error, correctsId: 'a', createdAt: later }, b.medicationRecords[1]],
    medicationDecisions: [decision, offline.medicationDecisions[1]], erasedRows: { fromEpoch: 1, ids: ['d2', 'r2'] },
  });
  for (const result of results) expect(result).toEqual(results[0]);
});

it('all orders agree when two imports of one id, differing in status and link, straddle an erase without a list', () => {
  const imported = (createdAt: string, status: 'active' | typeof error, correctsId: string): RoadmapFile => ({
    ...createEmptyFile(ctx), schemaVersion: 5, medicationRecords: [{ ...provider, createdAt, status, correctsId }],
  });
  const erased = createEmptyFile(ctx);
  erased.meta.eraseEpoch = 1;
  erased.meta.erasedAt = '2026-08-01T12:00:00.000Z';
  const results = groupings(imported(earlier, error, 'a'), imported(later, 'active', 'b'), erased);
  // No import time rescues a provider row past an erase that listed nothing: every order ends empty.
  expect(results[0].medicationRecords).toEqual([]);
  for (const result of results) expect(result).toEqual(results[0]);
  // Without the erase the two copies still fold to one row.
  expect(merge(imported(earlier, error, 'a'), imported(later, 'active', 'b')).medicationRecords)
    .toEqual([{ ...provider, createdAt: later, status: error, correctsId: 'a' }]);
});
