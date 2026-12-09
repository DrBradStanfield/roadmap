/**
 * The screening history floor (record demo, 10 Dec): a record holding a
 * `screeningHistory` row is schemaVersion 4, so an app from before the array
 * refuses it and writes nothing, rather than save its stale copy over newer
 * rows. A record with no history row keeps its version. Synthetic records only.
 */
import { describe, expect, it, vi } from 'vitest';
import { ROADMAP_FILE_NAME } from './adapter';
import { buildErasedFile } from './erase';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { mergeFiles } from './merge';
import { migrateFile, SchemaTooNewError } from './migrate';
import { appendMeasurement } from './record-edits';
import { ROADMAP_DOC } from './roadmap-doc';
import {
  CURRENT_SCHEMA_VERSION, SCREENING_HISTORY_SCHEMA_VERSION, createEmptyFile, createMeasurement, recordSchemaVersion, type RoadmapFile,
} from './roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest } from './screening-history';
import { SyncManager } from './sync-manager';

const CTX = { deviceId: 'dev_v4', now: '2026-12-10T10:00:00.000Z' };
const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';
const fit = (date: string, result = 'normal') => ({ screening: 'colorectal' as const, method: 'fit_annual', date, result });
const raw = (f: RoadmapFile): unknown => JSON.parse(JSON.stringify(f));
const weight = (id: string) => createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: '2026-10-01', createdAt: '2026-10-01T08:00:00.000Z' });

function plain(version = 1): RoadmapFile {
  const f = createEmptyFile(CTX);
  f.schemaVersion = version;
  f.measurements = [weight('w1')];
  return f;
}
const withHistory = () => recordScreeningTest(plain(), fit('2025-09'), T1);

/** Load `migrate` and `sync-manager` as a reader that understands only version 3 would. */
async function preFloorReader() {
  vi.resetModules();
  vi.doMock('./roadmap-file', async (original) => ({ ...(await original<typeof import('./roadmap-file')>()), CURRENT_SCHEMA_VERSION: 3 }));
  return { migrate: await import('./migrate'), sync: await import('./sync-manager'), doc: await import('./roadmap-doc') };
}
function restore() {
  vi.doUnmock('./roadmap-file');
  vi.resetModules();
}

describe('the version constants', () => {
  it('names 4 for history rows; the app reads 4', () => {
    expect([SCREENING_HISTORY_SCHEMA_VERSION, CURRENT_SCHEMA_VERSION]).toEqual([4, 4]);
  });
});

describe('recordSchemaVersion with history rows', () => {
  it('is 4 with a row of any status, and keeps the stated version with none', () => {
    const f = withHistory();
    expect(recordSchemaVersion(f)).toBe(4);
    expect(recordSchemaVersion({ ...f, screeningHistory: f.screeningHistory.map((r) => ({ ...r, status: 'entered-in-error' as const })) })).toBe(4);
    expect(recordSchemaVersion(plain(1))).toBe(1);
    expect(recordSchemaVersion(plain(3))).toBe(3);
    expect(recordSchemaVersion({ schemaVersion: 2 })).toBe(2); // absent array reads as none
  });
});

describe('each history writer lifts the copy to 4 before any save', () => {
  it('recordScreeningTest, correctScreeningTest and retractScreeningTest', () => {
    const recorded = withHistory();
    expect(recorded.schemaVersion).toBe(4);
    const id = recorded.screeningHistory[0].id;
    const corrected = correctScreeningTest(recorded, id, fit('2025-09', 'abnormal'), T2);
    expect(corrected.schemaVersion).toBe(4);
    expect(corrected.screeningHistory).toHaveLength(2);
    expect(retractScreeningTest(corrected, 'colorectal', corrected.screeningHistory[1].id, T2).schemaVersion).toBe(4);
  });

  it('the first test over a v3 copy lifts it from 3 to 4', () => {
    expect(recordScreeningTest(plain(3), fit('2025-09'), T1).schemaVersion).toBe(4);
  });
});

describe('a reader from before the floor', () => {
  it('refuses a file with history rows with SchemaTooNewError and writes nothing', async () => {
    const cloud = new MemoryCloud();
    const stored = JSON.stringify(withHistory());
    cloud.files.set(ROADMAP_FILE_NAME, { json: stored, version: 7 });
    const old = await preFloorReader();
    try {
      expect(() => old.migrate.migrateFile(JSON.parse(stored), CTX)).toThrow(old.migrate.SchemaTooNewError);
      const sync = new old.sync.SyncManager(new MemoryAdapter(cloud), CTX.deviceId, old.doc.ROADMAP_DOC, { now: () => CTX.now });
      await expect(sync.load()).rejects.toBeInstanceOf(old.migrate.SchemaTooNewError);
      await expect(sync.save(plain(3))).rejects.toBeInstanceOf(old.migrate.SchemaTooNewError);
      expect(cloud.files.get(ROADMAP_FILE_NAME)).toEqual({ json: stored, version: 7 });
    } finally {
      restore();
    }
  });

  it('still reads a record with no history row', async () => {
    const old = await preFloorReader();
    try {
      expect(old.migrate.migrateFile(raw(migrateFile(raw(plain(3)), CTX)), CTX).measurements).toHaveLength(1);
    } finally {
      restore();
    }
  });
});

describe('a current client', () => {
  it('reads a file with history and saves it at 4 with every row', async () => {
    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(withHistory()), version: 1 });
    const sync = new SyncManager(new MemoryAdapter(cloud), CTX.deviceId, ROADMAP_DOC, { now: () => CTX.now });
    const loaded = await sync.load();
    expect(loaded.schemaVersion).toBe(4);
    await sync.save(recordScreeningTest(loaded, fit('2026-11'), CTX.now));
    const saved = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
    expect(saved.schemaVersion).toBe(4);
    expect(saved.screeningHistory.map((r) => r.date).sort()).toEqual(['2025-09', '2026-11']);
  });

  it('saves a record with no history row at its own version', async () => {
    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(plain(1)), version: 1 });
    const sync = new SyncManager(new MemoryAdapter(cloud), CTX.deviceId, ROADMAP_DOC, { now: () => CTX.now });
    const edit = appendMeasurement(await sync.load(), { metricType: 'weight', value: 81, recordedAt: '2026-10-02', now: CTX.now });
    if (!edit.ok) throw new Error(edit.message);
    await sync.save(edit.file);
    expect(JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json).schemaVersion).toBe(1);
  });

  it('migration round-trip: 4 stays 4 with its rows; an old v1 file migrates forward and stays 1', () => {
    const f = withHistory();
    const back = migrateFile(raw(migrateFile(raw(f), CTX)), CTX);
    expect(back.schemaVersion).toBe(4);
    expect(back.screeningHistory).toEqual(f.screeningHistory);
    const old = raw(plain(1)) as Record<string, unknown>;
    delete old.screeningHistory;
    const migrated = migrateFile(old, CTX);
    expect(migrated.screeningHistory).toEqual([]);
    expect(migrated.schemaVersion).toBe(1);
  });

  it('refuses a version 5 file', () => {
    expect(() => migrateFile({ ...(raw(plain()) as object), schemaVersion: 5 }, CTX)).toThrow(SchemaTooNewError);
  });
});

describe('mergeFiles and the version', () => {
  const v1 = () => migrateFile(raw(plain(1)), CTX);
  const v3 = () => migrateFile(raw(plain(3)), CTX);
  const a = () => recordScreeningTest(v1(), fit('2025-09'), T1);
  const b = () => recordScreeningTest(v3(), fit('2024-03'), T2);

  it('old + new is the max, 4, in both orders, and keeps every history row', () => {
    for (const [l, r] of [[v1(), a()], [a(), v1()], [v3(), b()], [b(), v3()]]) {
      const m = mergeFiles(l, r, CTX);
      expect(m.schemaVersion).toBe(4);
      expect(m.screeningHistory).toHaveLength(1);
    }
    const both = mergeFiles(a(), b(), CTX);
    expect(both.schemaVersion).toBe(4);
    expect(both.screeningHistory.map((r) => r.date).sort()).toEqual(['2024-03', '2025-09']);
  });

  it('is commutative and idempotent on the version', () => {
    for (const [l, r] of [[v1(), v3()], [v1(), a()], [v3(), b()], [a(), b()]]) {
      expect(mergeFiles(l, r, CTX).schemaVersion).toBe(mergeFiles(r, l, CTX).schemaVersion);
      const once = mergeFiles(l, r, CTX);
      expect(mergeFiles(once, once, CTX).schemaVersion).toBe(once.schemaVersion);
      expect(mergeFiles(once, r, CTX).schemaVersion).toBe(once.schemaVersion);
    }
  });

  it('leaves the rows themselves unchanged', () => {
    const left = a();
    const before = raw(left);
    mergeFiles(left, b(), CTX);
    expect(raw(left)).toEqual(before);
  });
});

describe('an erase of a version 4 file', () => {
  it('is the erase list version, 2, with no history; a stale v4 copy merged in loses its listed rows and keeps 4', () => {
    const stale = withHistory();
    const erased = buildErasedFile({ stored: stale, own: stale, device: null, ctx: CTX });
    expect(erased.screeningHistory).toEqual([]);
    expect(erased.schemaVersion).toBe(2);
    expect(erased.erasedRows?.ids).toContain(stale.screeningHistory[0].id);
    for (const m of [mergeFiles(erased, stale, CTX), mergeFiles(stale, erased, CTX)]) {
      expect(m.screeningHistory).toEqual([]);
      expect(m.schemaVersion).toBe(4);
    }
  });
});
