import { expect, it } from 'vitest';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { bridgeId } from './contract-swift';
import { healthWritesJson, mergeJson } from './entry';

const now = '2026-12-31T12:00:00.000Z';
const empty = { ...createEmptyFile({ deviceId: 'phone', now }), schemaVersion: 5 };
const record = (source: 'manual' | 'health_connect', hour: string) => JSON.stringify({
  ...empty, measurements: [createMeasurement({ id: source, source, metricType: 'weight', recordedAt: now, createdAt: now.replace('T12', 'T' + hour), value: 80 })],
});
const active = (json: string) => (JSON.parse(json) as RoadmapFile).measurements.filter(row => row.status === 'active').map(row => row.source);

it('US-72 AC24 keeps the bridge and reads Health Connect without writing it to Apple Health', () => {
  expect(bridgeId()).toBe('7f19eeb6cad4bb11');
  const file = record('health_connect', '10');
  expect(active(mergeJson(file, record('manual', '09'), now, 'phone'))).toEqual(['manual']);
  expect(JSON.parse(healthWritesJson(file, now, 'phone'))).toEqual([]);
});
