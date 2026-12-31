import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { expect, it } from 'vitest';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { bridgeId } from './contract-swift';
import { healthWritesJson, mergeJson } from './entry';

const now = '2026-12-31T12:00:00.000Z';
const empty = { ...createEmptyFile({ deviceId: 'phone', now }), schemaVersion: 5 };
const record = (source: 'manual' | 'apple_health' | 'health_connect', hour: string, pressure = false) => JSON.stringify({
  ...empty, measurements: (pressure ? ['systolic_bp', 'diastolic_bp'] : ['weight']).map(metricType => createMeasurement({
    id: source + metricType, source, metricType, recordedAt: now, createdAt: now.replace('T12', 'T' + hour),
    value: metricType === 'systolic_bp' ? (source === 'manual' ? 130 : 185) : 80,
  })),
});
const active = (json: string) => (JSON.parse(json) as RoadmapFile).measurements.filter(row => row.status === 'active').map(row => row.source);

it('US-72 AC24 keeps the bridge and reads Health Connect without writing it to Apple Health', () => {
  expect(bridgeId()).toBe('7f19eeb6cad4bb11');
  const file = record('health_connect', '10');
  expect(active(mergeJson(file, record('manual', '09'), now, 'phone'))).toEqual(['manual']);
  expect(JSON.parse(healthWritesJson(file, now, 'phone'))).toEqual([]);
});

it('US-72 AC24 engine 202612311015 keeps the unknown source through migration and merge but ranks it as typed', () => {
  const path = join(__dirname, '../engine-release/bridge-7f19eeb6cad4bb11/fcd56056500716b95cd14b45879da841f78628f7411c22c2dc05b63e0ca98b6d.js');
  const context = vm.createContext({ crypto: webcrypto });
  vm.runInContext(readFileSync(path, 'utf8'), context);
  const engine = context.HealthEngine as Record<'mergeJson' | 'healthWritesJson', (...args: string[]) => { value: string }>;
  const merge = (a: string, b: string) => engine.mergeJson(a, b, now, 'old').value;
  const file = record('health_connect', '10');
  expect(JSON.parse(merge(file, JSON.stringify(empty))).measurements).toEqual(JSON.parse(file).measurements);
  expect(active(merge(file, record('manual', '09')))).toEqual(['health_connect']);
  expect(active(merge(file, record('manual', '11')))).toEqual(['manual']);
  expect(active(merge(file, record('apple_health', '11')))).toEqual(['health_connect']);
  expect(active(merge(record('health_connect', '10', true), record('manual', '11', true)))).toEqual(['manual', 'manual']);
  expect(JSON.parse(engine.healthWritesJson(file, now, 'old').value)).toHaveLength(1);
});
