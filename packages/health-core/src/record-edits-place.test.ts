/**
 * placeMeasurement (D4b 3/5): rule 3's slot and the row, shared by
 * appendMeasurement and the web form (US-29 AC4a). The form’s
 * timestamp is stored as given and no range refusal applies.
 */
import { describe, expect, it } from 'vitest';
import { appendPressurePair } from './record-edits-pressure';
import { appendLabValue, appendMeasurement, bulkAppendValues, placeMeasurement } from './record-edits';
import { createEmptyFile } from './roadmap-file';

const NOW = '2026-10-21T10:00:00.000Z';
const empty = () => createEmptyFile({ deviceId: 'd', now: '2026-10-01T00:00:00.000Z' });

describe('placeMeasurement', () => {
  it('stores the timestamp it is given, stamps the file clock, and leaves the input alone', () => {
    const before = empty();
    const snapshot = structuredClone(before);
    const result = placeMeasurement(before, { metricType: 'weight', value: 80, recordedAt: '2026-10-20T00:00:00.000Z', now: NOW });
    expect(before).toEqual(snapshot);
    if (!result.ok) throw new Error('refused');
    expect(result.row).toMatchObject({ metricType: 'weight', value: 80, recordedAt: '2026-10-20T00:00:00.000Z', createdAt: NOW, status: 'active', source: 'manual' });
    expect(result.file.measurements).toEqual([result.row]);
    expect(result.file.meta.updatedAt).toBe(NOW);
  });

  it('refuses a slot an active row holds on the same day, whatever the time or spelling (rule 3)', () => {
    const first = placeMeasurement(empty(), { metricType: 'weight', value: 80, recordedAt: '2026-10-20', now: NOW });
    if (!first.ok) throw new Error('refused');
    const again = placeMeasurement(first.file, { metricType: 'weight', value: 81, recordedAt: '2026-10-20T00:00:00.000Z', now: NOW });
    expect(again).toMatchObject({ ok: false, reason: 'slot-occupied', existing: { id: first.row.id } });
    expect(placeMeasurement(first.file, { metricType: 'ldl', value: 3, recordedAt: '2026-10-20', now: NOW }).ok).toBe(true);
    expect(placeMeasurement(first.file, { metricType: 'weight', value: 81, recordedAt: '2026-10-21', now: NOW }).ok).toBe(true);
  });

  it('applies no range check; appendMeasurement still does (MCP, CLI, iOS)', () => {
    expect(placeMeasurement(empty(), { metricType: 'weight', value: 9999, recordedAt: '2026-10-20', now: NOW }).ok).toBe(true);
    expect(appendMeasurement(empty(), { metricType: 'weight', value: 9999, recordedAt: '2026-10-20', now: NOW })).toMatchObject({ ok: false, reason: 'out-of-range' });
  });
});

describe('US-03 AC18: the record keeps its saved days across time zones', () => {
  const latestDay = '2026-10-19';
  const day = '2026-10-20';
  const row = { kind: 'measurement', metricType: 'weight', value: 80, recordedAt: day, source: 'manual' } as const;

  it('uses the caller’s limit for each bulk row and the original record for backfills', () => {
    const lab = { kind: 'lab', metricName: 'ferritin', unit: 'ug/L', value: 90, recordedAt: day, source: 'manual' } as const;
    expect(placeMeasurement(empty(), { ...row, now: NOW, latestDay })).toMatchObject({ ok: false, reason: 'future-date' });
    const batch = bulkAppendValues(empty(), [lab, row, { ...row, recordedAt: latestDay }], NOW, latestDay);
    expect(batch.outcomes).toEqual(['refused', 'refused', 'written']);
    expect(batch.file.measurements.map(r => r.recordedAt)).toEqual([latestDay]);
    expect(batch.file.labValues).toEqual([]);
    const held = bulkAppendValues(empty(), [lab], NOW, day).file;
    expect(bulkAppendValues(held, [row], NOW, latestDay).outcomes).toEqual(['written']);
    expect(appendMeasurement(held, { ...row, now: NOW, latestDay }).ok).toBe(true);
  });

  it('adds a lab or a pair to a saved vital day and honors a later caller limit for a new pair', () => {
    const held = bulkAppendValues(empty(), [row], NOW, day).file;
    const pair = { systolic: 120, diastolic: 80, recordedAt: day, now: NOW, latestDay };
    expect(appendLabValue(held, { ...pair, metricName: 'ferritin', value: 90, unit: 'ug/L' }).ok).toBe(true);
    expect(appendPressurePair(held, pair).ok).toBe(true);
    expect(appendPressurePair(empty(), pair)).toMatchObject({ ok: false, reason: 'future-date' });
    expect(appendPressurePair(empty(), { ...pair, recordedAt: '2026-10-23', latestDay: '2026-10-23' }).ok).toBe(true);
  });
});
