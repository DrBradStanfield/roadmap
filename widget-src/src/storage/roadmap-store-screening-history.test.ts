// US-77: the web reads a version-4 record, whose screeningHistory the iPhone writes, and keeps every history row
// through its own writes and the merge on save: an unrelated edit leaves the rows byte-identical and the version at 4.
// The web draws no screening history yet.
import { describe, expect, it } from 'vitest';
import { createEmptyFile, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { recordScreeningTest, correctScreeningTest } from '../../../packages/health-core/src/screening-history';
import { RoadmapStore } from './roadmap-store';

const NOW = '2026-12-10T09:00:00.000Z';

function versionFour(): RoadmapFile {
  let file = createEmptyFile({ deviceId: 'phone', now: NOW });
  Object.assign(file.profile, { sex: 'male', heightCm: 178, birthYear: 1970, birthMonth: 4, unitSystem: 'si' });
  file = recordScreeningTest(file, { screening: 'colorectal', method: 'fit_annual', date: '2024-09', result: 'normal' }, '2024-09-20T08:00:00.000Z');
  file = recordScreeningTest(file, { screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: 'normal' }, '2025-09-20T08:00:00.000Z');
  // A corrected row: the old one stays, entered-in-error.
  file = correctScreeningTest(file, file.screeningHistory[1].id, { screening: 'colorectal', method: 'fit_annual', date: '2025-10', result: 'normal' }, '2025-10-02T08:00:00.000Z');
  return file;
}

describe('the web keeps a version-4 record\'s screening history (US-77)', () => {
  it('an unrelated edit saves the history rows byte-identical and the version stays 4', async () => {
    const file = versionFour();
    expect(file.schemaVersion).toBe(4);
    expect(file.screeningHistory).toHaveLength(3);
    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    expect(store.addMeasurement('weight', 80, '2026-12-01', store.shownErase)).toMatchObject({ status: 'inserted' });
    await store.flush();

    const saved = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
    expect(saved.measurements.some((m) => m.metricType === 'weight' && m.value === 80)).toBe(true);
    // Each row byte for byte; the merge on save keeps its own deterministic order (by id), as for every row array.
    const byId = (rows: RoadmapFile['screeningHistory']) => [...rows].sort((a, b) => a.id.localeCompare(b.id)).map((r) => JSON.stringify(r));
    expect(byId(saved.screeningHistory)).toEqual(byId(file.screeningHistory));
    expect(saved.schemaVersion).toBe(4);
  });
});
