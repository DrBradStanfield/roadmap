import { describe, expect, it, vi } from 'vitest';
import { createEmptyFile, createLabValue, createMeasurement, type RoadmapFile } from './roadmap-file';
import { removeValues } from './record-remove';
import { mergeFiles } from './merge';
import { recordSync } from './roadmap-doc';
import { MemoryAdapter } from './memory-adapter';
import { pressureHistory } from './record-pressure-history';
import { importDeviceSamples } from './device-import';
import { deviceWrites } from './device-export';
import { computePlan } from './plan';
import { groupLabValues } from './lab-series';
import { redactRecord } from './mcp-read-tools';
import { addLabValue } from './record-edits';

const day = '2026-10-01';
const createdAt = day + 'T09:00:00.000Z';
const now = '2026-10-02T09:00:00.000Z';
const ctx = { deviceId: 'phone', now };
const empty = () => createEmptyFile({ ...ctx, now: createdAt });
const row = (metricType: string, value: number) => createMeasurement({ id: metricType, metricType, value, recordedAt: day, createdAt });
const weight = row('weight', 80);
const sys = row('systolic_bp', 120);
const dia = row('diastolic_bp', 75);
const lab = { metricName: 'Ferritin', unit: 'µg/L', value: 90 };
const original = () => ({
  ...empty(), measurements: [weight],
  labValues: [createLabValue({ ...lab, id: 'lab', recordedAt: day, createdAt, correctsId: 'prior' })],
});

function removed(file: RoadmapFile, ...ids: string[]) {
  const out = removeValues(file, ids, now);
  if (!out.ok) throw Error(out.reason);
  return out.file;
}

describe('US-04 AC12', () => {
  it('changes only status and the file stamp, including on a higher schema', () => {
    const file = { ...original(), schemaVersion: 99, erasedRows: { fromEpoch: 1, ids: ['gone'] } };
    const before = structuredClone(file);
    expect(removed(file, 'lab')).toStrictEqual({
      ...before, meta: { ...before.meta, updatedAt: now }, labValues: [{ ...before.labValues[0], status: 'entered-in-error' }],
    });
    expect(file).toStrictEqual(before);
  });

  it('keeps the removal in both merge orders with an older copy, without forking', () => {
    const old = original();
    const next = removed(old, 'weight', 'lab');
    for (const merged of [mergeFiles(old, next, ctx), mergeFiles(next, old, ctx)]) {
      expect(merged.measurements).toEqual([{ ...weight, status: 'entered-in-error' }]);
      expect(merged.labValues).toEqual([{ ...old.labValues[0], status: 'entered-in-error' }]);
    }
  });

  it('accepts the identical value on the same day in an empty series', () => {
    const file = removed(original(), 'lab');
    const out = addLabValue(file, { ...lab, day, existingSeries: true }, now);
    if (!out.ok) throw Error(out.reason);
    expect(out.file.labValues).toEqual([file.labValues[0], expect.objectContaining({ status: 'active', value: lab.value, correctsId: null })]);
    expect(out.row.id).not.toBe('lab');
  });

  it.each(['weight', 'lab'])('retries a stale overwrite of %s before verification and misses one after it', async id => {
    const adapter = new MemoryAdapter();
    const sync = recordSync(adapter, ctx.deviceId, now);
    const stale = original();
    const write = adapter.write.bind(adapter);
    const writes = vi.spyOn(adapter, 'write').mockImplementationOnce(async (...args) => {
      const saved = await write(...args);
      await write(args[0], { ...args[1], measurements: stale.measurements, labValues: stale.labValues }, saved.version);
      return saved;
    });
    const saved = await sync.save(removed(stale, id));
    expect(writes).toHaveBeenCalledTimes(2);
    const statuses = async () => {
      const file = await sync.load();
      return [...file.measurements, ...file.labValues].find(r => r.id === id)?.status;
    };
    expect(await statuses()).toBe('entered-in-error');
    await write(writes.mock.calls[0][0], stale, saved.version);
    expect(await statuses()).toBe('active');
  });

  it('requires exactly the active halves, and refuses stale, missing and inactive ids atomically', () => {
    const file = { ...original(), measurements: [sys, dia, weight] };
    const before = structuredClone(file);
    const changed = { ...file, measurements: [sys, { ...dia, status: 'entered-in-error' as const }, { ...dia, id: 'replacement' }] };
    for (const ids of [[sys.id], [dia.id, sys.id, 'weight'], ['weight', 'missing'], []]) {
      expect(removeValues(file, ids, now)).toMatchObject({ ok: false, reason: 'record-changed' });
    }
    expect(removeValues(changed, [sys.id, dia.id], now)).toMatchObject({ ok: false, reason: 'record-changed' });
    expect(changed.measurements[0].status).toBe('active');
    expect(file).toEqual(before);
    expect(removed(file, dia.id, sys.id).measurements.map(r => r.status)).toEqual(['entered-in-error', 'entered-in-error', 'active']);
  });

  it.each(['weight', 'lab'])('refuses %s once another device has corrected it, changing nothing', id => {
    const file = original();
    const corrected = removed(file, id);
    expect(removeValues(corrected, ['weight', 'lab'], now)).toMatchObject({ ok: false, reason: 'record-changed' });
    expect(removeValues(corrected, [id], now)).toMatchObject({ ok: false, reason: 'record-changed' });
  });

  it('removes one day of blood pressure and leaves the other day', () => {
    const later = [sys, dia].map(half => ({ ...half, id: half.id + '-2', recordedAt: '2026-10-02' }));
    const file = { ...empty(), measurements: [sys, dia, ...later] };
    expect(removed(file, sys.id, dia.id).measurements.map(r => r.status)).toEqual(['entered-in-error', 'entered-in-error', 'active', 'active']);
  });

  it('shows and removes a lone active half without reviving its partner', () => {
    const file = { ...empty(), measurements: [sys, { ...dia, status: 'entered-in-error' as const }] };
    expect(pressureHistory(file, []).rows[0]).toMatchObject({ status: 'active', systolicValue: sys.value, diastolic: null, pairIds: [sys.id] });
    expect(removed(file, sys.id).measurements.every(r => r.status === 'entered-in-error')).toBe(true);
  });

  it('skips the same Apple Health id, accepts a new reading and accepts a rewrite under a new id', () => {
    const sample = { externalId: 'one', measuredAt: createdAt, metricType: 'weight' as const, value: 80 };
    const options = { now, source: 'apple_health' as const };
    const first = importDeviceSamples(empty(), [sample], options).file;
    const file = removed(first, first.measurements[0].id);
    for (const value of [sample.value, 81]) {
      const out = importDeviceSamples(file, [sample, { ...sample, value, externalId: 'two' }], options);
      expect(out.file.measurements.map(r => [r.externalId, r.status])).toEqual([['one', 'entered-in-error'], ['two', 'active']]);
    }
  });

  it('excludes mistakes from Apple Health writes, plan, PDF groups and read_record current rows', () => {
    const file = original();
    Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
    const outputs = (f: RoadmapFile) => {
      const record = redactRecord(f);
      return [deviceWrites(f, 'apple_health'), computePlan(f, new Date(now)).currentRows, groupLabValues(f.labValues),
        record.measurements.filter(r => r.current), record.labValues.filter(r => r.current)];
    };
    expect(outputs(file).every(rows => rows.length > 0)).toBe(true);
    expect(outputs(removed(file, 'weight', 'lab'))).toEqual([[], [], [], [], []]);
  });
});
