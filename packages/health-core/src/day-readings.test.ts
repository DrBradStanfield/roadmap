// US-62 AC45: the days My data's rows read, one copy for the web and the iPhone engine.
import { describe, expect, it } from 'vitest';
import { currentPressure, dayReadings, planCurrentRows, pressureReadings, readingsOf, trendReadings, type DayRow } from './day-readings';

const row = (id: string, metricType: string, value: number, recordedAt: string, extra: Partial<DayRow> = {}): DayRow =>
  ({ id, metricType, value, recordedAt, ...extra });

describe('day-readings (US-62 AC45)', () => {
  it('one active value per day, the one merge keeps (later createdAt; US-07 AC30), newest day first; a struck row is no value', () => {
    const rows = [
      row('a', 'weight', 80, '2026-01-01T09:00:00Z'),
      row('x', 'weight', 99, '2026-03-01', { status: 'entered-in-error' }),
      row('b', 'weight', 79, '2026-03-01', { createdAt: '2026-03-01T09:00:00Z' }),
      row('c', 'weight', 70, '2026-03-01T20:00:00Z', { createdAt: '2026-03-02T09:00:00Z' }),
      row('d', 'ldl', 2.5, '2026-02-01', { comparator: '<' }),
    ];
    expect(readingsOf(rows, 'weight')).toEqual([{ day: '2026-03-01', id: 'c', value: 70 }, { day: '2026-01-01', id: 'a', value: 80 }]);
    expect(dayReadings(rows).get('ldl')).toEqual([{ day: '2026-02-01', id: 'd', value: 2.5, comparator: '<' }]);
    expect(readingsOf(rows, 'hdl')).toEqual([]);
  });

  it('days sort in code-unit order, as the engine sorted them, whatever the host locale', () => {
    const rows = [row('a', 'weight', 80, '2026-01-10'), row('b', 'weight', 75, '2025_12_01'), row('c', 'weight', 70, '20251201')];
    expect(readingsOf(rows, 'weight').map(r => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('a blood pressure is a day with both halves; a half-pair is no reading', () => {
    const rows = [
      row('s1', 'systolic_bp', 120, '2026-01-01'), row('d1', 'diastolic_bp', 70, '2026-01-01', { comparator: '<' }),
      row('s2', 'systolic_bp', 138, '2026-01-05'),
    ];
    expect(pressureReadings(rows)).toEqual([{ day: '2026-01-01', id: 's1', value: 120, dia: { id: 'd1', value: 70, comparator: '<' } }]);
  });

  it('the trend keeps a limit day for the web and drops it for the iPhone', () => {
    const readings = [
      { day: '2026-01-20', id: 'c', value: 3 }, { day: '2026-01-15', id: 'b', value: 2, comparator: '<' as const }, { day: '2026-01-10', id: 'a', value: 1 },
    ];
    const now = new Date('2026-01-21T12:00:00Z');
    expect(trendReadings(readings, now, false).map(r => r.id)).toEqual(['a', 'b', 'c']);
    expect(trendReadings(readings, now, true).map(r => r.id)).toEqual(['a', 'c']);
  });
});

describe('the record\'s current blood pressure (US-07 AC30)', () => {
  const sys = (id: string, value: number, day: string, extra: Partial<DayRow> = {}) => row(id, 'systolic_bp', value, day, extra);
  const dia = (id: string, value: number, day: string, extra: Partial<DayRow> = {}) => row(id, 'diastolic_bp', value, day, extra);
  const ids = (rows: readonly DayRow[]) => rows.map(r => r.id).sort();
  // The records' rows: a status is a string or absent, never null.
  const plan = (rows: DayRow[]) => planCurrentRows(rows as Array<DayRow & { status?: string }>);

  it('US-07 AC30: halves from different days never combine: no complete day, no blood pressure', () => {
    const rows = [sys('s1', 150, '2026-10-26'), dia('d1', 95, '2026-10-27')];
    expect(currentPressure(rows)).toBeNull();
    expect(ids(plan(rows))).toEqual([]);
  });

  it('US-07 AC30: the newest complete day wins over a newer lone half, and the other metrics keep their newest row', () => {
    const rows = [
      sys('s1', 150, '2026-10-26'), dia('d1', 95, '2026-10-26'),
      sys('s2', 118, '2026-10-28'), row('w1', 'weight', 80, '2026-10-01'), row('w2', 'weight', 79, '2026-10-29'),
    ];
    expect(currentPressure(rows)).toEqual({ day: '2026-10-26', sys: rows[0], dia: rows[1] });
    expect(ids(plan(rows))).toEqual(['d1', 's1', 'w2']);
    // The rows' own readings agree with it.
    expect(pressureReadings(rows)[0]).toMatchObject({ day: '2026-10-26', id: 's1', dia: { id: 'd1' } });
  });

  it('US-07 AC30: a struck half is no half; the pair is each slot\'s row as merge keeps it (with no createdAt, the larger id), returned as given', () => {
    const rows = [
      sys('s9', 140, '2026-10-28', { status: 'entered-in-error' }), dia('d9', 90, '2026-10-28'),
      sys('s1', 122, '2026-10-20T07:00:00Z'), dia('d1', 78, '2026-10-20T07:00:00Z'), sys('s2', 130, '2026-10-20T19:00:00Z'),
    ];
    const pair = currentPressure(rows);
    expect(pair?.day).toBe('2026-10-20');
    expect(pair?.sys).toBe(rows[4]);
    expect(pair?.dia).toBe(rows[3]);
  });

  it('US-07 AC30: an inverted complete day is still the reading the plan judges (US-02 AC8 then leaves it out)', () => {
    const rows = [sys('s1', 120, '2026-10-20'), dia('d1', 80, '2026-10-20'), sys('s2', 98, '2026-10-27'), dia('d2', 100, '2026-10-27')];
    expect(currentPressure(rows)).toMatchObject({ day: '2026-10-27', sys: { id: 's2' }, dia: { id: 'd2' } });
  });
});
