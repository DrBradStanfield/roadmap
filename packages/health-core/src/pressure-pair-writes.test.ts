/**
 * US-02 AC16 (Brad 2026-12-04): a blood pressure is saved as both numbers.
 * After any write, each day it touches holds both active halves or neither.
 * A lone half is refused with the iPhone's words; completing a day that holds
 * one half (saved before the rule) and correcting one half of a pair stay
 * allowed. Every door reaches these: the single append (agents, CLI, the
 * iPhone's add door, the web store), the pair writer, the batch (uploads,
 * imports) and a device import.
 */
import { describe, it, expect } from 'vitest';
import { appendMeasurement, correctValue, placeMeasurement } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { appendPressurePair } from './record-edits-pressure';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import { importDeviceSamples } from './device-import';
import { PRESSURE_ORDER } from './validation';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const NOW = '2026-12-04T09:00:00Z';
const DAY = '2026-12-01';
const OTHER_DAY = '2026-12-02';

function withRows(...rows: Array<[string, string, number, string?]>): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'us02_ac16', now: NOW });
  for (const [id, metricType, value, day = DAY] of rows) {
    file.measurements.push(createMeasurement({ id, metricType, value, recordedAt: day, createdAt: '2026-12-01T08:00:00Z' }));
  }
  return file;
}

const needsBoth = { ok: false, reason: 'invalid-value', message: PRESSURE_NEEDS_BOTH };
const bp = (file: RoadmapFile) => file.measurements.filter((m) => m.status === 'active' && m.metricType.endsWith('_bp')).map((m) => [m.metricType, m.value, m.recordedAt.slice(0, 10)]);

describe('US-02 AC16: one half alone', () => {
  it('appendMeasurement refuses a lone half on a day holding neither, either half, and writes nothing', () => {
    const file = withRows();
    expect(appendMeasurement(file, { metricType: 'systolic_bp', value: 120, recordedAt: DAY, now: NOW })).toEqual(needsBoth);
    expect(appendMeasurement(file, { metricType: 'diastolic_bp', value: 80, recordedAt: DAY, now: NOW })).toEqual(needsBoth);
    expect(file.measurements).toEqual([]);
  });

  it('the web store\'s door (placeMeasurement) refuses the same', () => {
    expect(placeMeasurement(withRows(), { metricType: 'systolic_bp', value: 120, recordedAt: `${DAY}T00:00:00.000Z`, now: NOW })).toEqual(needsBoth);
  });

  it('a half on another day is another reading: refused alone there', () => {
    const file = withRows(['s', 'systolic_bp', 120], ['d', 'diastolic_bp', 80]);
    expect(appendMeasurement(file, { metricType: 'diastolic_bp', value: 85, recordedAt: OTHER_DAY, now: NOW })).toEqual(needsBoth);
  });

  it('an entered-in-error half is no half: the other half alone is refused', () => {
    const file = withRows(['s', 'systolic_bp', 120]);
    file.measurements[0] = { ...file.measurements[0], status: 'entered-in-error' };
    expect(appendMeasurement(file, { metricType: 'diastolic_bp', value: 80, recordedAt: DAY, now: NOW })).toEqual(needsBoth);
  });

  it('completing a day that holds one half (saved before the rule) is allowed', () => {
    const result = appendMeasurement(withRows(['s', 'systolic_bp', 120]), { metricType: 'diastolic_bp', value: 80, recordedAt: DAY, now: NOW });
    expect(result.ok && bp(result.file)).toEqual([['systolic_bp', 120, DAY], ['diastolic_bp', 80, DAY]]);
  });

  it('correcting one half of a pair is allowed: the day still holds two', () => {
    const result = correctValue(withRows(['s', 'systolic_bp', 120], ['d', 'diastolic_bp', 80]), { id: 's', newValue: 125, now: NOW });
    expect(result.ok && bp(result.file)).toEqual([['diastolic_bp', 80, DAY], ['systolic_bp', 125, DAY]]);
  });

  it('correcting a lone half saved before the rule is allowed: the day is no worse', () => {
    const result = correctValue(withRows(['s', 'systolic_bp', 120]), { id: 's', newValue: 125, now: NOW });
    expect(result.ok && bp(result.file)).toEqual([['systolic_bp', 125, DAY]]);
  });
});

describe('US-02 AC16: the pair writer (appendPressurePair)', () => {
  it('writes both halves on a free day, in mmHg', () => {
    const result = appendPressurePair(withRows(), { systolic: 120, diastolic: 80, unit: 'mmHg', recordedAt: DAY, now: NOW });
    expect(result.ok && bp(result.file)).toEqual([['systolic_bp', 120, DAY], ['diastolic_bp', 80, DAY]]);
    expect(result.ok && result.rows.map((r) => 'metricType' in r && r.source)).toEqual(['manual', 'manual']);
  });

  it('refuses a pair the wrong way up, and writes nothing', () => {
    expect(appendPressurePair(withRows(), { systolic: 80, diastolic: 120, recordedAt: DAY, now: NOW })).toEqual({ ok: false, reason: 'out-of-range', message: PRESSURE_ORDER });
  });

  it('refuses when either slot is held (correct it instead), naming the held row', () => {
    const result = appendPressurePair(withRows(['d', 'diastolic_bp', 80]), { systolic: 120, diastolic: 80, recordedAt: DAY, now: NOW });
    expect(result.ok === false && [result.reason, result.existing?.id]).toEqual(['slot-occupied', 'd']);
  });

  it('refuses a half out of range in the single write\'s own words, and a future day', () => {
    const range = appendPressurePair(withRows(), { systolic: 120, diastolic: 20, recordedAt: DAY, now: NOW });
    expect(range.ok === false && range.reason).toBe('out-of-range');
    const future = appendPressurePair(withRows(), { systolic: 120, diastolic: 80, recordedAt: '2027-01-01', now: NOW });
    expect(future.ok === false && future.reason).toBe('future-date');
  });
});

describe('US-02 AC16: a batch (uploads, the connector\'s import commit)', () => {
  const row = (metricType: string, value: number, recordedAt = DAY, extra: Record<string, unknown> = {}) =>
    ({ kind: 'measurement' as const, metricType, value, recordedAt, source: 'lab_import' as const, ...extra });

  it('judges each day alone, as an inverted day is: a complete pair saves, a lone half on another day is refused', () => {
    const result = bulkAppendValues(withRows(), [row('systolic_bp', 120), row('diastolic_bp', 80), row('systolic_bp', 130, OTHER_DAY), row('weight', 80)], NOW);
    expect(bp(result.file)).toEqual([['systolic_bp', 120, DAY], ['diastolic_bp', 80, DAY]]);
    expect(result.measurementRefusals).toEqual([{ index: 2, metricType: 'systolic_bp', reason: 'invalid-value', message: PRESSURE_NEEDS_BOTH }]);
    expect(result.outcomes).toEqual(['written', 'written', 'refused', 'written']);
  });

  it('a half whose other half is refused for its number is refused too', () => {
    const result = bulkAppendValues(withRows(), [row('systolic_bp', 120), row('diastolic_bp', 20)], NOW);
    expect(bp(result.file)).toEqual([]);
    expect(result.measurementRefusals.map((r) => [r.metricType, r.message === PRESSURE_NEEDS_BOTH])).toEqual([['systolic_bp', true], ['diastolic_bp', false]]);
  });

  it('completing a held half, and correcting one half of a pair, are allowed', () => {
    const completed = bulkAppendValues(withRows(['s', 'systolic_bp', 120]), [row('diastolic_bp', 80)], NOW);
    expect(bp(completed.file)).toEqual([['systolic_bp', 120, DAY], ['diastolic_bp', 80, DAY]]);
    const corrected = bulkAppendValues(withRows(['s', 'systolic_bp', 120], ['d', 'diastolic_bp', 80]), [row('systolic_bp', 125, DAY, { correctsId: 's' })], NOW);
    expect(bp(corrected.file)).toEqual([['diastolic_bp', 80, DAY], ['systolic_bp', 125, DAY]]);
  });
});

describe('US-02 AC16: a device import (Apple Health)', () => {
  const sample = (metricType: string, value: number, extra: Record<string, unknown> = {}) =>
    ({ metricType, value, measuredAt: `${DAY}T08:00:00Z`, externalId: `hk-${metricType}`, ...extra });

  it('a blood pressure sample with no pairId is invalid, and nothing is written', () => {
    const result = importDeviceSamples(withRows(), [sample('systolic_bp', 120)], { now: NOW, source: 'apple_health' });
    expect([result.added, result.skipped.invalid, result.file.measurements.length]).toEqual([0, 1, 0]);
  });

  it('a pair whose halves fall on two calendar days is invalid, both halves, and nothing is written', () => {
    const result = importDeviceSamples(withRows(), [
      sample('systolic_bp', 120, { pairId: 'p', measuredAt: '2026-10-20T23:59:59+13:00' }),
      sample('diastolic_bp', 80, { pairId: 'p', measuredAt: '2026-10-21T00:00:01+13:00' }),
    ], { now: NOW, source: 'apple_health' });
    expect([result.added, result.skipped.invalid, result.file.measurements.length]).toEqual([0, 2, 0]);
  });

  it('a paired reading still imports, both halves', () => {
    const result = importDeviceSamples(withRows(), [sample('systolic_bp', 120, { pairId: 'p' }), sample('diastolic_bp', 80, { pairId: 'p' })], { now: NOW, source: 'apple_health' });
    expect(result.added).toBe(2);
  });
});
