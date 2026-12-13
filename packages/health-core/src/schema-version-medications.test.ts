// US-78 AC1, AC5, AC19-21
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { expect, it, vi } from 'vitest';
import { createEmptyFile, recordSchemaVersion } from './roadmap-file';
import { mergeFiles } from './merge';
import { migrateFile } from './migrate';
import { isReadableRow, readableView } from './readable-rows';
import { MemoryAdapter } from './memory-adapter';
import { ROADMAP_FILE_NAME } from './adapter';
import { ctx, versionFive, provider, decision } from './medication-record.fixtures';

const schema = JSON.parse(readFileSync(new URL('../../../docs/health-roadmap-file.schema.json', import.meta.url), 'utf8'));
const valid = new Ajv2020({ validateFormats: false }).compile(schema);

it.each([1, 2, 3, 4, 5])('empty arrays preserve version %i through creation, migration and merge', (schemaVersion) => {
  const empty = createEmptyFile(ctx);
  const { medicationRecords, medicationDecisions, ...old } = { ...empty, schemaVersion };
  expect([medicationRecords, medicationDecisions]).toEqual([[], []]);
  expect(valid(old)).toBe(true);
  const file = migrateFile(old, ctx);
  expect(file).toMatchObject({ schemaVersion, medicationRecords: [], medicationDecisions: [] });
  expect(mergeFiles(file, empty, ctx).schemaVersion).toBe(schemaVersion);
});

for (const key of ['medicationRecords', 'medicationDecisions'] as const) {
  const row = versionFive()[key][0];
  it(key + ' alone supplies both missing clocks and raises every earlier floor', () => {
    const file = migrateFile({ [key]: [row] }, { ...ctx, now: '2026-12-01T00:00:00Z' });
    expect(file.meta).toMatchObject({ createdAt: ctx.now, updatedAt: ctx.now });
    expect(file.schemaVersion).toBe(5);
    expect(file[key]).toEqual([row]);
    expect(valid(file)).toBe(true);
    for (const schemaVersion of [1, 2, 3, 4]) {
      const low = { ...file, schemaVersion };
      expect(valid(low)).toBe(false);
      expect(recordSchemaVersion(low)).toBe(5);
      expect(mergeFiles(low, createEmptyFile(ctx), ctx).schemaVersion).toBe(5);
    }
  });

  it(key + ' requires every field and preserves extensions on read', () => {
    const file = versionFive();
    expect(valid(file)).toBe(true);
    expect(isReadableRow(key, row)).toBe(true);
    for (const field of Object.keys(row)) {
      const partial = { ...row } as Record<string, unknown>;
      delete partial[field];
      expect(valid({ ...file, [key]: [partial] }), field).toBe(false);
      if (field !== 'id') expect(isReadableRow(key, partial), field).toBe(false);
      expect(migrateFile({ ...file, [key]: [partial] }, ctx)[key]).toEqual(field === 'id' ? [] : [partial]);
    }
    const extra = { ...row, future: true };
    expect(valid({ ...file, [key]: [extra] })).toBe(true);
    expect(readableView(migrateFile({ ...file, [key]: [extra] }, ctx)).file[key]).toEqual([extra]);
  });
}

it('an error alone raises the floor and malformed nested fields stay off screen', () => {
  const file = { ...versionFive(), medicationRecords: [{ ...provider, status: 'entered-in-error' }], medicationDecisions: [] };
  expect(valid(file)).toBe(true);
  expect(valid({ ...file, schemaVersion: 4 })).toBe(false);
  expect(migrateFile({ ...file, schemaVersion: 1 }, ctx).schemaVersion).toBe(5);
  for (const patch of [{ codes: [{ code: null }] }, { dates: [null] }, { directions: [{ path: 'a', value: {} }] },
    { qualifiers: [false] }, { status: 'other' }, { source: 'other' }, { resourceType: 'other' }]) {
    const raw = { ...file, medicationRecords: [{ ...provider, ...patch }] };
    expect(valid(raw)).toBe(false);
    expect(readableView(migrateFile(raw, ctx)).file.medicationRecords).toEqual([]);
  }
  const invalid = { ...file, medicationDecisions: [{ ...decision, action: 'other' }] };
  expect(valid(invalid)).toBe(false);
  expect(readableView(migrateFile(invalid, ctx)).file.medicationDecisions).toEqual([]);
});

it('a version 4 reader refuses both load and save without touching the file', async () => {
  const adapter = new MemoryAdapter();
  const stored = { json: JSON.stringify(versionFive()), version: 1 };
  adapter.cloud.files.set(ROADMAP_FILE_NAME, stored);
  vi.resetModules();
  vi.doMock('./roadmap-file', async (original) => ({ ...(await original<typeof import('./roadmap-file')>()), CURRENT_SCHEMA_VERSION: 4 }));
  try {
    const { recordSync } = await import('./roadmap-doc');
    const { SchemaTooNewError } = await import('./migrate');
    const sync = recordSync(adapter, ctx.deviceId, ctx.now);
    await expect(sync.load()).rejects.toBeInstanceOf(SchemaTooNewError);
    await expect(sync.save(createEmptyFile(ctx))).rejects.toBeInstanceOf(SchemaTooNewError);
    expect(adapter.cloud.files.get(ROADMAP_FILE_NAME)).toEqual(stored);
  } finally {
    vi.doUnmock('./roadmap-file');
    vi.resetModules();
  }
});

it('the published floor composes with every earlier rule', () => {
  const file = createEmptyFile(ctx);
  const token = { status: 'active', token: 'test-token', email: 'a@example.com', provider: 'dropbox', updatedAt: ctx.now };
  const cases = [
    { erasedRows: { fromEpoch: 1, ids: [] } },
    { reminderOptIn: { ...token, tokens: [token] } },
    { labValues: [{ id: 'lab', metricName: 'ldl', value: 2, unit: 'mmol/L', referenceLow: null, referenceHigh: null,
      recordedAt: '2026-08-01', createdAt: ctx.now, source: 'manual', status: 'active', correctsId: null, core: true }] },
    { screeningHistory: [{ id: 's', screening: 'breast', method: 'test', date: '2026-08', result: null,
      createdAt: ctx.now, status: 'active', correctsId: null }] },
  ];
  for (const [index, rows] of cases.entries()) {
    const floor = [2, 2, 3, 4][index];
    for (const schemaVersion of [1, 2, 3, 4, 5]) {
      expect(valid({ ...file, ...rows, schemaVersion })).toBe(schemaVersion >= floor);
      expect(valid({ ...versionFive(), ...rows, schemaVersion })).toBe(schemaVersion === 5);
    }
  }
});
