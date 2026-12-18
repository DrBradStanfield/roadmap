/**
 * US-07 AC30, the writers' half: a slot holding two active rows (a file not yet merged) is read by every
 * writer as the row merge keeps (`rowIsNewer`: later createdAt, then the larger id), the row the plan
 * reads (`activeBySlot`), never by file order or by the time of day. So a correction, a replace and the
 * pair rules (US-02 AC8, AC16) act on the reading the person sees.
 */
import { describe, expect, it } from 'vitest';
import { correctValue, findActiveInSlot } from './record-edits';
import { slotKey } from './record-edit-rules';
import { slotIndex } from './record-edits-bulk';
import { pressureAppendFault } from './pressure-halves';
import { currentPressure } from './day-readings';
import { importDeviceSamples } from './device-import';
import { createEmptyFile, createMeasurement, type FileMeasurement, type RoadmapFile } from './roadmap-file';

const NOW = '2026-12-04T09:00:00Z';
const DAY = '2026-10-02';
const row = (id: string, metricType: string, value: number, time: string, createdAt: string): FileMeasurement =>
  createMeasurement({ id, metricType, value, recordedAt: `${DAY}T${time}`, createdAt });
const fileOf = (rows: FileMeasurement[]): RoadmapFile => ({ ...createEmptyFile({ deviceId: 'ac30', now: NOW }), measurements: rows });

/** Plain duplicate day: 118/76 first in the file, 150/95 written later. */
const a = [row('a-sys', 'systolic_bp', 118, '07:00:00Z', '2026-10-02T07:00:00Z'), row('a-dia', 'diastolic_bp', 76, '07:00:00Z', '2026-10-02T07:00:00Z')];
const b = [row('b-sys', 'systolic_bp', 150, '19:00:00Z', '2026-10-21T08:00:00Z'), row('b-dia', 'diastolic_bp', 95, '19:00:00Z', '2026-10-21T08:00:00Z')];
/** p is measured later in the day; q was written later. q is the row merge keeps. */
const p = [row('p-sys', 'systolic_bp', 150, '20:00:00Z', '2026-10-02T20:00:00Z'), row('p-dia', 'diastolic_bp', 95, '20:00:00Z', '2026-10-02T20:00:00Z')];
const q = [row('q-sys', 'systolic_bp', 118, '07:00:00Z', '2026-10-05T08:00:00Z'), row('q-dia', 'diastolic_bp', 76, '07:00:00Z', '2026-10-05T08:00:00Z')];

const picks = (file: RoadmapFile) => ({
  find: (['systolic_bp', 'diastolic_bp'] as const).map((m) => findActiveInSlot(file, 'measurement', m, DAY)?.id),
  index: (['systolic_bp', 'diastolic_bp'] as const).map((m) => slotIndex(file).get(slotKey('measurement', m, DAY))?.id),
  plan: (({ sys, dia } = currentPressure(file.measurements)!) => [sys.id, dia.id])(),
});

describe('US-07 AC30: the writers read a duplicate slot as merge keeps it, as the plan does', () => {
  it('a plain duplicate day: the newer write, 150/95, though 118/76 comes first in the file', () => {
    const file = fileOf([...a, ...b]);
    expect(picks(file)).toEqual({ find: ['b-sys', 'b-dia'], index: ['b-sys', 'b-dia'], plan: ['b-sys', 'b-dia'] });
  });

  it('later createdAt wins over a later time of day, in either file order', () => {
    for (const rows of [[...p, ...q], [...q, ...p]]) {
      expect(picks(fileOf(rows))).toEqual({ find: ['q-sys', 'q-dia'], index: ['q-sys', 'q-dia'], plan: ['q-sys', 'q-dia'] });
    }
  });

  it('a correction of the shown pair\'s bottom number is judged against its own top number (US-02 AC8)', () => {
    // Against the 118 merge does not keep, 130 would read as inverted; against the kept 150 it is fine.
    const corrected = correctValue(fileOf([...a, ...b]), { id: 'b-dia', newValue: 130, now: NOW });
    expect(corrected.ok).toBe(true);
    expect(correctValue(fileOf([...q, ...p]), { id: 'q-dia', newValue: 125, now: NOW })).toMatchObject({ ok: false, reason: 'out-of-range' });
  });

  it('the pair rules read the kept half too', () => {
    // The kept systolic is 150: a diastolic of 140 is the right way up against it, though not against 118.
    const file = fileOf([a[0], b[0]]);
    expect(pressureAppendFault(file, 'diastolic_bp', 140, DAY)).toBeNull();
  });

  it('an Apple Health reading that replaces a duplicate day replaces the pair merge keeps', () => {
    const own = (rows: FileMeasurement[]) => rows.map((r) => ({ ...r, source: 'apple_health' as const, recordedAt: `${DAY}T${r.recordedAt.slice(11, 19)}.000+00:00` }));
    for (const rows of [[...own(p), ...own(q)], [...own(q), ...own(p)]]) {
      const result = importDeviceSamples(fileOf(rows), [
        { metricType: 'systolic_bp', value: 128, measuredAt: `${DAY}T23:00:00+00:00`, externalId: 'hk-s', pairId: 'x' },
        { metricType: 'diastolic_bp', value: 82, measuredAt: `${DAY}T23:00:00+00:00`, externalId: 'hk-d', pairId: 'x' },
      ], { now: NOW, source: 'apple_health' });
      expect(result.file.measurements.filter((m) => m.correctsId).map((m) => m.correctsId).sort()).toEqual(['q-dia', 'q-sys']);
    }
  });
});
