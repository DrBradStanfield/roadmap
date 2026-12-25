/**
 * US-65 AC2: the web's document commit pushes into the working copy in place.
 * While a hidden document is in the record, a new upload must still show at
 * once: the readers' view is made again when an array grows. Synthetic only.
 */
import { describe, it, expect } from 'vitest';
import { RoadmapStore } from './roadmap-store';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { uploadThrough } from '../testing/upload-save-kit';

const DAY = '2026-09-01T00:00:00.000Z';

describe('RoadmapStore — US-65 readers view', () => {
  it('an upload shows at once while a hidden document is in the record', async () => {
    const cloud = new MemoryCloud();
    const hidden = { id: 'd1', title: 'Synthetic', type: 7, date: null, fileRef: '', contentHash: '', mimeType: '', extractedText: '', addedAt: DAY };
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify({ ...createEmptyFile({ deviceId: 'w', now: DAY }), documents: [hidden] }), version: 1 });
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(store.loadLatestMeasurements().documents).toEqual([]);
    expect(store.unreadableCount).toBe(1);

    expect(await uploadThrough(store, [{
      documentType: 'clinic_letter', title: 'Heart clinic', documentDate: null,
      contentMd: '# Letter', metadata: {}, sourceFileName: 'letter.pdf',
      file: new Blob(['letter'], { type: 'application/pdf' }),
    }])).toMatchObject({ ok: true, outcome: { documents: 1 } });
    expect(store.loadLatestMeasurements().documents.map((d) => d.title)).toEqual(['Heart clinic']);
  });

  it.each(['loaded with the record', 'written later by another device'])('AC1b: a snapshot with no suggestions, %s: a weight still saves', async (when) => {
    const cloud = new MemoryCloud();
    const put = (snapshots: object[], version: number) => cloud.files.set(ROADMAP_FILE_NAME, {
      json: JSON.stringify({ ...createEmptyFile({ deviceId: 'w', now: DAY }), recommendationSnapshots: snapshots }), version });
    const bad = { date: '2026-05-01' };
    const good = { date: '2026-05-01', suggestions: [] };
    const later = when.startsWith('written');
    put([later ? good : bad], 1);
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    if (later) put([bad, { ...bad, date: '2026-05-02' }], 2);
    expect(store.addMeasurement('weight', 81, '2026-09-02T00:00:00.000Z', store.shownErase).status).toBe('inserted');
    await store.flush();
    const saved = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json);
    expect(saved.measurements).toHaveLength(1);
    expect(saved.recommendationSnapshots).toEqual(later ? [good, { ...bad, date: '2026-05-02' }] : [bad]);
  });
});
