import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { RoadmapStore } from '../storage/roadmap-store';
import { subjectKey } from '../lib/my-data-rows';
import { recordRows } from './MyDataRows';
import { TILE_PAGES } from '@roadmap/health-core/plan-rows';
import { NOW, RECORDS } from './plan-records.fixture';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

/** Each topic's rows as the web draws them, and the tiles each row's page shows. */
async function drawnRows(file: RoadmapFile) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const screen = store.recordScreen(new Date(NOW), {});
  const rows = recordRows(screen, store.loadDerivedSeries({}), false);
  return { rows, screen };
}

describe('US-79 AC29: page destinations and plain rows', () => {
  it.each(Object.keys(RECORDS))('%s', async name => {
    const { rows, screen } = await drawnRows(RECORDS[name]());
    const { planRows, egfr } = screen.myData;
    expect(rows.weight?.length).toBeGreaterThan(0);
    expect(rows.bloodTests?.length).toBeGreaterThan(0);
    for (const row of Object.values(rows).flat()) {
      expect(row.label).toBeTruthy();
      expect(row).not.toHaveProperty('status');
      expect(row).not.toHaveProperty('graded');
      const page = subjectKey(row.subject);
      expect(page).toBeTruthy();
      if (row.key === 'egfr') {
        expect(page).toBe(planRows.egfrOpens);
        expect(row.latest).toBe(egfr?.value);
      }
      if (row.key === 'nonHdl') expect(page).toBe(planRows.nonHdlOpens);
      if (planRows.tilePages[page]) expect(TILE_PAGES[page]).toEqual(planRows.tilePages[page]);
    }
  });
});
