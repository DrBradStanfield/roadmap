/**
 * US-12 AC20: a lab limit is written as an immutable row with its comparator;
 * a correction is an exact value; a move keeps the limit; Apple Health never
 * gets one.
 */
import { describe, expect, it } from 'vitest';
import { correctValue, moveBloodTest, sameLabQuantity } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { createEmptyFile, type FileLabValue, type FileMeasurement } from './roadmap-file';
import { deviceWrites } from './device-export';
import { readableView } from './readable-rows';

const NOW = '2026-10-21T08:00:00.000Z';
const empty = () => createEmptyFile({ deviceId: 'limits', now: '2026-10-01T00:00:00.000Z' });

function saved() {
  const result = bulkAppendValues(empty(), [
    { kind: 'measurement', metricType: 'lpa', value: 10, comparator: '<', recordedAt: '2026-10-10', source: 'lab_import' },
    { kind: 'measurement', metricType: 'hdl', value: 1.4, recordedAt: '2026-10-10', source: 'lab_import' },
    { kind: 'lab', metricName: 'egfr', value: 60, unit: 'mL/min/1.73m²', comparator: '>', recordedAt: '2026-10-10', source: 'lab_import' },
    { kind: 'lab', metricName: 'folate', value: 45, unit: 'nmol/L', comparator: '>', recordedAt: '2026-10-10', source: 'lab_import' },
  ], NOW);
  return result.file;
}

describe('US-12 AC20: writing a limit', () => {
  it('the bulk save keeps each comparator on its row, and writes none on an exact value', () => {
    const file = saved();
    // US-66 AC1: Lp(a) and HDL are core rows in labValues; nothing lands in measurements.
    expect(file.measurements).toEqual([]);
    expect(file.labValues.map((l) => [l.metricName, l.value, l.comparator, l.core])).toEqual([
      ['lpa', 10, '<', true], ['hdl', 1.4, undefined, true], ['egfr', 60, '>', undefined], ['folate', 45, '>', undefined],
    ]);
    expect('comparator' in file.labValues[1]).toBe(false);
  });

  // US-66 AC6 with US-12 AC20: the core Lp(a) row corrects as a measurement did, and drops its limit too.
  it('a correction of a limit is an exact value: the old row flips, the new one carries no comparator', () => {
    for (const pick of [(f: ReturnType<typeof saved>) => f.labValues[0] as FileMeasurement | FileLabValue, (f: ReturnType<typeof saved>) => f.labValues[2]]) {
      const file = saved();
      const old = pick(file);
      const result = correctValue(file, { id: old.id, newValue: 12, now: NOW });
      if (!result.ok) throw new Error(result.message);
      expect(result.row.comparator).toBeUndefined();
      expect('comparator' in result.row).toBe(false);
      expect(result.row.correctsId).toBe(old.id);
      const flipped = [...result.file.measurements, ...result.file.labValues].find((r) => r.id === old.id)!;
      expect(flipped).toMatchObject({ status: 'entered-in-error', comparator: old.comparator });
    }
  });

  it('a moved blood test keeps each limit', () => {
    const file = saved();
    const moved = moveBloodTest(file, {
      from: '2026-10-10', to: '2026-10-08', now: NOW, keep: {},
      expectedIds: [...file.measurements, ...file.labValues].map((r) => r.id),
    });
    if (!moved.ok) throw new Error(moved.message);
    expect(moved.rows.map((r) => r.comparator)).toEqual(['<', undefined, '>', '>']);
  });

  it('a limit and an exact value of one number are never the same result', () => {
    const exact = { name: 'folate', value: 45, unit: 'nmol/L' };
    expect(sameLabQuantity(exact, { ...exact, comparator: '>' })).toBe(false);
    expect(sameLabQuantity({ ...exact, comparator: '>' }, { ...exact, comparator: '>' })).toBe(true);
  });
});

describe('US-12 AC20: never to Apple Health', () => {
  it('a vital or blood pressure half printed as a limit is not written, and its day\'s pair is not either', () => {
    const result = bulkAppendValues(empty(), [
      { kind: 'measurement', metricType: 'weight', value: 150, comparator: '>', recordedAt: '2026-10-10', source: 'lab_import' },
      { kind: 'measurement', metricType: 'systolic_bp', value: 120, comparator: '<', recordedAt: '2026-10-10', source: 'lab_import' },
      { kind: 'measurement', metricType: 'diastolic_bp', value: 70, recordedAt: '2026-10-10', source: 'lab_import' },
      { kind: 'measurement', metricType: 'weight', value: 80, recordedAt: '2026-10-11', source: 'lab_import' },
    ], NOW);
    expect(deviceWrites(result.file, 'apple_health').map((w) => w.values)).toEqual([{ weight: 80 }]);
  });

  it('any comparator key keeps a row out, valid or not (null, "", 0, "≥"), with its blood pressure pair', () => {
    for (const comparator of [null, '', 0, '≥']) {
      const result = bulkAppendValues(empty(), [
        { kind: 'measurement', metricType: 'weight', value: 80, recordedAt: '2026-10-10', source: 'lab_import' },
        { kind: 'measurement', metricType: 'systolic_bp', value: 120, recordedAt: '2026-10-10', source: 'lab_import' },
        { kind: 'measurement', metricType: 'diastolic_bp', value: 70, recordedAt: '2026-10-10', source: 'lab_import' },
      ], NOW);
      const file = { ...result.file, measurements: result.file.measurements.map((m) => (m.metricType === 'systolic_bp' || m.metricType === 'weight' ? { ...m, comparator } : m)) } as typeof result.file;
      expect(deviceWrites(file, 'apple_health'), String(comparator)).toEqual([]);
    }
  });
});

// Adversary review of 0a2b89b0 (R1): a build before AC20 corrected a lab row by
// copying it, so "> 60" corrected to 85 was written as "> 85". Readers repair it.
describe('US-12 AC20: an older build\'s correction of a limit is read as exact', () => {
  const lab = (id: string, value: number, extra: Record<string, unknown> = {}) => ({
    id, metricName: 'egfr', value, unit: 'mL/min/1.73m²', referenceLow: null, referenceHigh: null,
    recordedAt: '2026-10-10', createdAt: NOW, source: 'lab_import', status: 'active', correctsId: null, ...extra,
  });
  const fileWith = (...rows: ReturnType<typeof lab>[]) => ({ ...empty(), labValues: rows } as unknown as ReturnType<typeof empty>);

  it('a manual correction that changed the value and kept the comparator reads without it; the file is unchanged', () => {
    const file = fileWith(lab('a', 60, { comparator: '>', status: 'entered-in-error' }), lab('b', 85, { comparator: '>', correctsId: 'a', source: 'manual_correction' }));
    const view = readableView(file);
    expect(view.file.labValues.find((l) => l.id === 'b')).not.toHaveProperty('comparator');
    expect(view.count).toBe(0);
    expect(file.labValues[1].comparator).toBe('>');
  });

  it('a move (same value) and an import\'s Replace (lab_import) keep their comparator', () => {
    const moved = fileWith(lab('a', 60, { comparator: '>', status: 'entered-in-error' }), lab('b', 60, { comparator: '>', correctsId: 'a', source: 'manual_correction', recordedAt: '2026-10-08' }));
    expect(readableView(moved).file.labValues.find((l) => l.id === 'b')?.comparator).toBe('>');
    const replaced = fileWith(lab('a', 75, { status: 'entered-in-error' }), lab('b', 60, { comparator: '>', correctsId: 'a' }));
    expect(readableView(replaced).file.labValues.find((l) => l.id === 'b')?.comparator).toBe('>');
  });

  // Re-check of c4db4745 (both reviewers): a move must not undo the repair.
  const move = (file: ReturnType<typeof fileWith>, from: string, to: string) => {
    const result = moveBloodTest(file, { from, to, now: NOW, keep: {}, expectedIds: file.labValues.filter((l) => l.status === 'active' && l.recordedAt.startsWith(from)).map((l) => l.id) });
    if (!result.ok) throw new Error(result.message);
    return result;
  };

  it('a repaired row moved on this build stays exact, in the view and in the row it writes', () => {
    const file = fileWith(lab('a', 60, { comparator: '>', status: 'entered-in-error' }), lab('b', 85, { comparator: '>', correctsId: 'a', source: 'manual_correction' }));
    const moved = move(file, '2026-10-10', '2026-10-08');
    expect(moved.rows[0]).toMatchObject({ value: 85, correctsId: 'b' });
    expect(moved.rows[0]).not.toHaveProperty('comparator');
    expect(readableView(moved.file).file.labValues.find((l) => l.status === 'active')).not.toHaveProperty('comparator');
  });

  it('an older build\'s chain (its correction, then its move copying the row) reads exact', () => {
    const file = fileWith(
      lab('a', 60, { comparator: '>', status: 'entered-in-error' }),
      lab('b', 85, { comparator: '>', correctsId: 'a', source: 'manual_correction', status: 'entered-in-error' }),
      lab('c', 85, { comparator: '>', correctsId: 'b', source: 'manual_correction', recordedAt: '2026-10-08' }),
    );
    expect(readableView(file).file.labValues.find((l) => l.id === 'c')).not.toHaveProperty('comparator');
  });

  // The repair walks each row's chain through one index of the array per read, not one per row.
  it('a long record with 200 chains: each older-build correction reads exact, each move keeps its symbol', () => {
    const rows = Array.from({ length: 3650 }, (_, i) => lab(`r${i}`, 50 + (i % 40)));
    for (let k = 0; k < 200; k++) {
      const parent = lab(`p${k}`, 60, { comparator: '>', status: 'entered-in-error' });
      // Even k: an older build's correction (value changed, comparator kept). Odd k: a move (same value).
      rows.push(parent, lab(`c${k}`, k % 2 === 0 ? 85 : 60, { comparator: '>', correctsId: parent.id, source: 'manual_correction' }));
    }
    // A chain whose parent a reader cannot read: the walk stops there, so the symbol stays.
    rows.push(lab('bad', 'synthetic' as unknown as number, { comparator: '>', status: 'entered-in-error' }), lab('orphan', 85, { comparator: '>', correctsId: 'bad', source: 'manual_correction' }));
    const file = fileWith(...rows);
    const view = readableView(file).file.labValues;
    const byId = new Map(view.map((l) => [l.id, l]));
    for (let k = 0; k < 200; k++) expect(byId.get(`c${k}`)?.comparator, `c${k}`).toBe(k % 2 === 0 ? undefined : '>');
    expect(byId.get('orphan')?.comparator).toBe('>');
    expect(byId.has('bad')).toBe(false);
    expect(view).toHaveLength(rows.length - 1);
    expect(file.labValues.filter((l) => l.comparator === '>')).toHaveLength(402);
  });

  it('a genuine limit moved twice keeps its symbol', () => {
    const once = move(fileWith(lab('a', 60, { comparator: '>' })), '2026-10-10', '2026-10-08');
    const twice = move(once.file, '2026-10-08', '2026-10-06');
    expect(twice.rows[0]).toMatchObject({ value: 60, comparator: '>' });
    expect(readableView(twice.file).file.labValues.find((l) => l.status === 'active')?.comparator).toBe('>');
  });
});
