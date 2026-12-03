// US-07 AC28: the web's plan, chat and localStorage mirror read the store's `previousMeasurements`,
// so its blood pressure is the record's newest complete reading, as the plan's is.
import { describe, it, expect } from 'vitest';
import { createEmptyFile, createMeasurement } from '@roadmap/health-core/roadmap-file';
import { computePlan } from '@roadmap/health-core/plan';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { RoadmapStore } from './roadmap-store';

const NOW = '2026-10-30T12:00:00.000Z';

async function storeWith(rows: Array<[string, number, string]>) {
  const file = createEmptyFile({ deviceId: 'bp_store', now: NOW });
  Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  file.measurements = rows.map(([metricType, value, day], i) => createMeasurement({
    id: `m${i}`, metricType, value, recordedAt: `${day}T08:00:00.000Z`, createdAt: `${day}T08:00:00.000Z`,
  }));
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  return { file, store: await RoadmapStore.create(new MemoryAdapter(cloud)) };
}

const bpOf = (store: RoadmapStore) => store.loadLatestMeasurements().previousMeasurements
  .filter((m) => m.metricType.endsWith('_bp')).map((m) => [m.metricType, m.value]).sort();

describe('RoadmapStore: the blood pressure the web plans from (US-07 AC28)', () => {
  it('US-07 AC28: the newest complete day wins over a newer lone half, as the plan reads it', async () => {
    const { file, store } = await storeWith([
      ['systolic_bp', 150, '2026-10-26'], ['diastolic_bp', 95, '2026-10-26'], ['systolic_bp', 118, '2026-10-28'],
    ]);
    expect(bpOf(store)).toEqual([['diastolic_bp', 95], ['systolic_bp', 150]]);
    expect(computePlan(file, new Date(NOW)).inputs).toMatchObject({ systolicBp: 150, diastolicBp: 95 });
  });

  it('US-07 AC28: halves from different days are no reading: no blood pressure row at all', async () => {
    const { store } = await storeWith([['systolic_bp', 150, '2026-10-26'], ['diastolic_bp', 95, '2026-10-27'], ['weight', 80, '2026-10-27']]);
    expect(bpOf(store)).toEqual([]);
    expect(store.loadLatestMeasurements().previousMeasurements.map((m) => m.metricType)).toEqual(['weight']);
  });
});
