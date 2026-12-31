import { expect, it } from 'vitest';
import { deviceWrites } from './device-export';
import { importDeviceSamples } from './device-import';
import { mergeFiles } from './merge';
import { migrateFile } from './migrate';
import { correctValue } from './record-edits';
import { removeValues } from './record-remove';
import { createEmptyFile, createMeasurement, CURRENT_SCHEMA_VERSION, type RoadmapFile } from './roadmap-file';
import { healthStoreName, MEASUREMENT_SOURCES, type DeviceSource } from './validation';

const now = '2026-12-30T12:00:00.000Z';
const ctx = { deviceId: 'phone', now };
const empty = createEmptyFile(ctx);
const merge = (a: RoadmapFile, b: RoadmapFile) => mergeFiles(a, b, ctx);
const active = (file: RoadmapFile) => file.measurements.filter(row => row.status === 'active');
const ids = (file: RoadmapFile) => active(file).map(row => row.id).sort();
const saved = (result: { ok: true; file: RoadmapFile } | { ok: false }) => {
  if (!result.ok) throw Error('edit refused');
  return result.file;
};
const earlier = '2026-12-30T08:00:00.000Z';
const pair = (measuredAt: string, crisis: boolean, key: string) => ['systolic_bp', 'diastolic_bp'].map((metricType, i) => ({
  metricType, value: i ? 80 : crisis ? 185 : 130, measuredAt, pairId: key, externalId: key + i,
}));
const stores = ['apple_health', 'health_connect'] as const;
const cases = stores.flatMap(a => stores.flatMap(b => [true, false].flatMap(sameDay => [true, false].flatMap(crisis =>
  ['store', 'typed', 'corrected', 'removed', 'erased'].map(state => ({ a, b, sameDay, crisis, state }))))));

it.each(cases)('US-72 AC24 $a $state then $b, same day $sameDay, crisis $crisis', ({ a, b, sameDay, crisis, state }) => {
  const first = pair(earlier, false, 'a');
  const original = importDeviceSamples(empty, first, { now: earlier, source: a }).file;
  const typed = { ...empty, measurements: first.map(({ metricType, value }) =>
    createMeasurement({ id: metricType, metricType, value, createdAt: earlier, recordedAt: earlier })) };
  const erased = { ...empty, meta: { ...empty.meta, eraseEpoch: 1, erasedAt: now } };
  const left = state === 'typed' ? typed
    : state === 'corrected' ? saved(correctValue(original, { id: topId(original), newValue: 135, now: earlier }))
    : state === 'removed' ? saved(removeValues(original, ids(original), now))
    : state === 'erased' ? erased : original;
  const next = pair(sameDay ? now : '2026-12-29T12:00:00.000Z', crisis, 'b');
  const right = importDeviceSamples(empty, next, { now, source: b }).file;
  expect(ids(right)).toHaveLength(2);
  const held = sameDay && !crisis && (state === 'typed' || state === 'corrected');
  const expected = !sameDay ? [...ids(left), ...ids(right)].sort() : ids(held ? left : right);
  const merged = merge(left, right);
  expect(ids(merged)).toEqual(expected);
  expect(merge(right, left).measurements).toEqual(merged.measurements);
  const typedFirst = merge(left, merge(right, typed));
  if (state !== 'erased') expect(merge(merged, typed).measurements).toEqual(typedFirst.measurements);
  expect(merge(merge(left, typed), right).measurements).toEqual(merge(merged, typed).measurements);
  expect(merge(merged, merged).measurements).toEqual(merged.measurements);
  if (state === 'store') {
    for (const order of [[left, right, typed], [left, typed, right], [typed, right, left]]) {
      const once = order.reduce(merge);
      expect(once.measurements).toEqual(typedFirst.measurements);
      expect(order.reduce(merge, once).measurements).toEqual(once.measurements);
    }
  }

  const read = importDeviceSamples(left, next, { source: b, now });
  const blocked = held || (state === 'store' && sameDay && a !== b && !crisis);
  expect(read.skipped.held).toBe(blocked ? 2 : 0);
  expect(read.added + read.replaced).toBe(blocked ? 0 : 2);
  if (blocked) expect(read.file).toBe(left);
  else expect(active(read.file).filter(row => row.recordedAt === next[0].measuredAt).map(row => row.correctsId))
    .toEqual(state === 'store' && sameDay && a === b ? original.measurements.map(row => row.id) : [null, null]);
  if (state === 'corrected' || state === 'removed' || state === 'erased') {
    expect(ids(merge(left, original))).toEqual(ids(left));
    expect(ids(merge(original, left))).toEqual(ids(left));
    if (state !== 'erased') expect(importDeviceSamples(left, first, { source: a, now }).skipped.known).toBe(2);
  }
  expect(deviceWrites(left, 'apple_health')).toHaveLength(state === 'typed' ? 1 : 0);
});

function topId(file: RoadmapFile) {
  return file.measurements.find(row => row.metricType === 'systolic_bp')!.id;
}

it.each(stores)('US-72 AC24 a corrected crisis from %s cannot suppress the other store’s identical reading', source => {
  const samples = pair(earlier, true, 'same');
  const read = (file: RoadmapFile, store: DeviceSource) => importDeviceSamples(file, samples, { now, source: store }).file;
  const first = read(empty, source);
  const corrected = saved(correctValue(first, { id: topId(first), newValue: 125, now }));
  expect(active(corrected).map(row => row.source)).toEqual(['manual_correction', 'manual_correction']);
  const other = source === 'apple_health' ? 'health_connect' : 'apple_health';
  const second = read(empty, other);
  for (const file of [read(corrected, other), merge(corrected, second), merge(second, corrected)]) {
    expect(active(file).map(row => row.source)).toEqual([other, other]);
    expect(file.measurements).toHaveLength(6);
  }
  expect(ids(merge(corrected, read(empty, source)))).toEqual(ids(corrected));
});

it.each(stores)('US-72 AC24 %s and its correction chain never go to Apple Health', source => {
  const sample = { measuredAt: earlier, metricType: 'weight', externalId: 'one', value: 80 };
  const file = importDeviceSamples(empty, [sample], { source, now }).file;
  expect(migrateFile(file, ctx).measurements).toEqual(file.measurements);
  const fix = (f: RoadmapFile, newValue: number) => saved(correctValue(f, { id: ids(f)[0], newValue, now }));
  const fixed = fix(file, 81);
  const linked = { ...file, measurements: [createMeasurement({ ...file.measurements[0], id: 'typed', source: 'manual', status: 'entered-in-error' }),
    { ...file.measurements[0], correctsId: 'typed' }] };
  for (const f of [file, fixed, fix(fixed, 82), linked]) expect(deviceWrites(f, 'apple_health')).toEqual([]);
  const removed = saved(removeValues(file, ids(file), now));
  const other = source === 'apple_health' ? 'health_connect' : 'apple_health';
  expect(importDeviceSamples(removed, [sample], { source: other, now }).added).toBe(1);
  expect(importDeviceSamples(removed, [sample], { source, now }).skipped.known).toBe(1);
});

it('US-72 AC24 a chain longer than the export walk cannot hide a store root', () => {
  const measurements = Array.from({ length: 1001 }, (_, i) => createMeasurement({
    metricType: 'weight', recordedAt: earlier, createdAt: now, value: 80, id: String(i),
    source: i ? 'manual_correction' : 'health_connect', correctsId: i ? String(i - 1) : null,
    status: i === 1000 ? 'active' : 'entered-in-error',
  }));
  expect(deviceWrites({ ...empty, measurements }, 'apple_health')).toEqual([]);
});

it('US-72 AC24 names the store in version 5', () => {
  expect(CURRENT_SCHEMA_VERSION).toBe(5);
  expect(MEASUREMENT_SOURCES).toContain('health_connect');
  expect(healthStoreName('health_connect')).toBe('Health Connect');
  expect(healthStoreName('apple_health')).toBe('Apple Health');
  expect(healthStoreName('toString')).toBeUndefined();
});
