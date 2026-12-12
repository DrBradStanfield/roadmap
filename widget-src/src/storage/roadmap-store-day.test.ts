import { expect, it, vi } from 'vitest';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { RoadmapStore } from './roadmap-store';

it('US-03 AC18: single and bulk saves accept the saved day and refuse a new later day', async () => {
  const store = await RoadmapStore.create(new MemoryAdapter());
  const erase = store.shownErase;
  const saved = '2026-10-22T00:00:00.000Z';
  const later = '2026-10-23T00:00:00.000Z';
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-10-22T12:00:00.000Z'));
    expect(store.addMeasurement('ldl', 3, saved, erase).status).toBe('inserted');
    // 21 Oct or earlier from UTC-12 to UTC+13; 22 Oct already in UTC+14.
    vi.setSystemTime(new Date('2026-10-21T10:30:00.000Z'));
    expect(store.addMeasurement('weight', 80, later, erase).status).toBe('invalid');
    expect(store.addMeasurement('weight', 80, saved, erase).status).toBe('inserted');
    const batch = store.bulkSaveMeasurements([later, saved].map(recordedAt => ({
      metricType: 'waist', value: 90, recordedAt, source: 'manual',
    })), erase);
    expect(batch.errorCount).toBe(1);
    expect(batch.saved.map(r => r.recordedAt)).toEqual([saved]);
    expect(store.file.measurements.map(r => r.recordedAt)).toEqual([saved, saved]);
  } finally {
    vi.useRealTimers();
  }
});
