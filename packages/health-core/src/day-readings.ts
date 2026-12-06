// A value's days as My data's rows and value pages read them (US-62 AC8, AC45), one copy for the
// web (MyDataRows.tsx, ValuePage.tsx) and the iPhone engine (ios/engine/my-data.ts): one active
// value per day, newest first, and a blood pressure as the days both halves were read. The input
// is what both stores hand their rows: `currentValueRows`, the web's as `valueView` rows.
// The plan reads its blood pressure here too (`planCurrentRows`, US-07 AC30), so no reader differs.

import { comparatorOf, type Comparator } from './lab-limits';
import { latestActivePerMetric } from './measurement-history';
import { rowIsNewer } from './merge-rows';
import { recentTrend } from './recent-trend';

/** A stored value as the rows read it: a measurement, or a core blood-test row shaped as one. */
export interface DayRow {
  id: string;
  metricType: string;
  value: number;
  recordedAt: string;
  createdAt?: string;
  status?: string | null;
  comparator?: unknown;
}

/** One day's active value: a metric's row, or a blood pressure's two halves. */
export interface DayReading {
  day: string; // yyyy-mm-dd
  id: string;
  value: number; // as stored: SI for a core metric, the systolic half of a pressure
  dia?: { id: string; value: number; comparator?: Comparator };
  /** Printed as a limit: `value` is its bound (US-12 AC20). */
  comparator?: Comparator;
}

/** A (day, metric) slot, as `activeBySlot` and the web's save path key it. */
export const slotOf = (day: string, metric: string) => `${day}|${metric}`;

/** The active row per (day, metric) slot, a row's day its recordedAt as written. A slot holding two
 *  active rows (a file not yet merged) keeps the one merge would keep (`rowIsNewer`, US-07 AC30).
 *  The one rule the rows below and the web's save path (matrix-save.ts `activeRowIndex`) read,
 *  so a correction targets the row shown (US-62 AC47). */
export function activeBySlot<R extends Pick<DayRow, 'id' | 'metricType' | 'recordedAt' | 'createdAt' | 'status'>>(rows: readonly R[]): Map<string, R> {
  const index = new Map<string, R>();
  const stamp = (row: R) => ({ id: row.id, createdAt: row.createdAt ?? '' });
  for (const row of rows) {
    if ((row.status ?? 'active') !== 'active') continue;
    const slot = slotOf(row.recordedAt.slice(0, 10), row.metricType);
    const held = index.get(slot);
    if (!held || rowIsNewer(stamp(row), stamp(held))) index.set(slot, row);
  }
  return index;
}

/** Every metric's active value per day (each slot's, `activeBySlot`), newest first, in one pass. */
export function dayReadings(rows: readonly DayRow[]): Map<string, DayReading[]> {
  const byMetric = new Map<string, DayReading[]>();
  for (const row of activeBySlot(rows).values()) {
    const day = row.recordedAt.slice(0, 10);
    const days = byMetric.get(row.metricType) ?? [];
    byMetric.set(row.metricType, days);
    days.push({ day, id: row.id, value: row.value, ...comparatorOf(row) });
  }
  // Code-unit order, as the engine sorted its days: the same on every host, whatever its locale.
  for (const days of byMetric.values()) days.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return byMetric;
}

/** The active value per day for `metric`, newest first. */
export function readingsOf(rows: readonly DayRow[], metric: string): DayReading[] {
  return dayReadings(rows.filter(row => row.metricType === metric)).get(metric) ?? [];
}

type SlotRow = Pick<DayRow, 'id' | 'metricType' | 'recordedAt' | 'createdAt' | 'status'>;

/** Each day both halves of a blood pressure were read, newest first: the day's active systolic and
 *  diastolic rows, each its slot's as `activeBySlot` picks it, returned as given. A half-pair is no
 *  reading (BP is atomic, `bpPairReady`), and halves from two days never make one (US-07 AC30). */
export function pressurePairs<R extends SlotRow>(rows: readonly R[]): Array<{ day: string; sys: R; dia: R }> {
  const slots = activeBySlot(rows);
  const pairs: Array<{ day: string; sys: R; dia: R }> = [];
  for (const sys of slots.values()) {
    if (sys.metricType !== 'systolic_bp') continue;
    const day = sys.recordedAt.slice(0, 10);
    const dia = slots.get(slotOf(day, 'diastolic_bp'));
    if (dia) pairs.push({ day, sys, dia });
  }
  return pairs.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}

/** The record's blood pressure (US-07 AC30): its newest complete reading, or null with none. */
export function currentPressure<R extends SlotRow>(rows: readonly R[]): { day: string; sys: R; dia: R } | null {
  return pressurePairs(rows)[0] ?? null;
}

/** The rows the plan reads (US-07 AC4, AC30): the newest active row per metric, and for blood
 *  pressure the two halves of the newest complete reading, or none. */
export function planCurrentRows<R extends SlotRow & { status?: string }>(rows: R[]): R[] {
  const pair = currentPressure(rows);
  const latest = latestActivePerMetric(rows).filter(r => r.metricType !== 'systolic_bp' && r.metricType !== 'diastolic_bp');
  return pair ? [...latest, pair.sys, pair.dia] : latest;
}

/** A blood pressure per day, both halves present, newest first (`pressurePairs`). */
export function pressureReadings(rows: readonly DayRow[]): DayReading[] {
  return pressurePairs(rows).map(({ day, sys, dia }) => ({
    day, id: sys.id, value: sys.value, ...comparatorOf(sys), dia: { id: dia.id, value: dia.value, ...comparatorOf(dia) },
  }));
}

/** A row's trend days (`recentTrend`), oldest first. `exactOnly`: a day printed as a limit is no
 *  point at all, as the iPhone draws it; else it stays, drawn hollow, as the web draws it (US-12 AC20). */
export function trendReadings(readings: DayReading[], now: Date, exactOnly: boolean): DayReading[] {
  return recentTrend(exactOnly ? readings.filter(r => !r.comparator) : readings, now);
}
