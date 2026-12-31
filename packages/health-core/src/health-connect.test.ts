import { readFileSync } from 'node:fs';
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

for (const source of stores) {
  const other = source === 'apple_health' ? 'health_connect' : 'apple_health';
  const first = importDeviceSamples(empty, pair(earlier, true, 'first'), { now: earlier, source }).file;
  const copy = pair('2026-12-30T09:00:59+01:00', true, 'copy').reverse();
  const read = (file: RoadmapFile, samples = copy, store: DeviceSource = other) =>
    importDeviceSamples(file, samples, { now, source: store });
  const second = read(empty).file;
  const corrected = saved(correctValue(first, { id: topId(first), newValue: 125, now }));
  const removed = saved(removeValues(first, ids(first), now));
  const later = pair(now, false, 'later');
  const replaced = read(first, later, source).file;
  const loser = merge(first, read(empty, pair(now, true, 'winner'), source).file);

  it.each([
    ['corrected', corrected], ['removed', removed], ['replaced', replaced], ['merge loser', loser],
  ] as const)(`US-72 AC24 ${source} %s leaves out the other store’s pair`, (_, file) => {
    expect(read(file).file === file).toBe(true);
    for (const merged of [merge(file, second), merge(second, file)]) {
      expect(ids(merged)).toEqual(ids(file));
      expect(merged.measurements).toHaveLength(file.measurements.length + 2);
      expect(merge(merged, second).measurements).toEqual(merged.measurements);
      expect(read(merged).file).toBe(merged);
    }
  });

  it(`US-72 AC24 ${source} keeps the active rules and a different crisis pair`, () => {
    expect(active(corrected).map(row => row.source)).toEqual(['manual_correction', 'manual_correction']);
    expect(ids(merge(corrected, read(empty, pair(earlier, true, 'first'), source).file))).toEqual(ids(corrected));
    expect(read(first).replaced).toBe(2);
    const both = merge(first, second);
    expect(ids(both)).toEqual(ids(second));
    expect(ids(merge(both, second))).toEqual(ids(second));
    expect(read(removed, copy, source).added).toBe(2);
    expect(read(removed, copy, 'fitbit').added).toBe(2);
    for (const samples of [pair('2026-12-30T08:01:00Z', true, 'next'),
      ...copy.map(half => copy.map(row => row === half ? { ...row, value: row.value + 1 } : row))]) {
      expect(read(corrected, samples).replaced).toBe(2);
      const fresh = read(empty, samples).file;
      expect(ids(merge(corrected, fresh))).toEqual(ids(fresh));
      expect(ids(merge(fresh, corrected))).toEqual(ids(fresh));
    }
  });

  it(`US-72 AC24 ${source} replaced earlier in the batch stays out`, () => {
    const fresh = pair('2026-12-30T07:59:59Z', true, 'fresh');
    const result = read(first, [...copy, ...fresh]);
    expect(result.replaced).toBe(2);
    expect(active(result.file).map(row => row.externalId)).toEqual(fresh.map(row => row.externalId));
  });

  it(`US-72 AC24 ${source} never combines halves of different inactive pairs`, () => {
    const next = pair('2026-12-30T08:00:30Z', true, 'next');
    next[0].value++;
    next[1].value++;
    const history = read(empty, [...pair(earlier, true, 'first'), ...next], source).file;
    const deleted = saved(removeValues(history, ids(history), now));
    const distinct = pair(earlier, true, 'distinct');
    distinct[1].value++;
    expect(read(deleted, distinct).added).toBe(2);
    expect(ids(merge(deleted, read(empty, distinct).file))).toHaveLength(2);
  });

  it(`US-72 AC24 ${source} removed non-crisis pair stays out on replay`, () => {
    const original = read(empty, pair(earlier, false, 'first'), source).file;
    const deleted = saved(removeValues(original, ids(original), now));
    const samples = pair(earlier, false, 'copy');
    expect(read(deleted, samples).added).toBe(0);
    expect(ids(merge(deleted, read(empty, samples).file))).toEqual([]);
  });
}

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

it('US-72 AC24 names all three stores in the blood pressure rule', () => {
  const algorithm = readFileSync(new URL('../../../health_roadmap_algorithm.md', import.meta.url), 'utf8');
  expect(algorithm.includes('Apple Health, Health Connect or Fitbit brought another')).toBe(true);
});
