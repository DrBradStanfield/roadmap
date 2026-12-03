// A value's days as My data's rows and value pages read them (US-62 AC8, AC45), one copy for the
// web (MyDataRows.tsx, ValuePage.tsx) and the iPhone engine (ios/engine/my-data.ts): one active
// value per day, newest first, and a blood pressure as the days both halves were read. The input
// is what both stores hand their rows: `currentValueRows`, the web's as `valueView` rows.

import { comparatorOf, type Comparator } from './lab-limits';
import { recentTrend } from './recent-trend';

/** A stored value as the rows read it: a measurement, or a core blood-test row shaped as one. */
export interface DayRow {
  id: string;
  metricType: string;
  value: number;
  recordedAt: string;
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

/** The active row per (day, metric) slot: the slot's first in array order, a row's day its
 *  recordedAt as written. The one rule the rows below and the web's save path
 *  (matrix-save.ts `activeRowIndex`) read, so a correction targets the row shown (US-62 AC47). */
export function activeBySlot<R extends Pick<DayRow, 'metricType' | 'recordedAt' | 'status'>>(rows: readonly R[]): Map<string, R> {
  const index = new Map<string, R>();
  for (const row of rows) {
    if ((row.status ?? 'active') !== 'active') continue;
    const slot = slotOf(row.recordedAt.slice(0, 10), row.metricType);
    if (!index.has(slot)) index.set(slot, row);
  }
  return index;
}

/** Every metric's active value per day (the slot's first, as the matrices and findActiveInSlot
 *  read it), newest first, in one pass. */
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

/** A blood pressure per day, both halves present (a half-pair is no reading:
 *  BP is atomic, `bpPairReady`), newest first. */
export function pressureReadings(rows: readonly DayRow[]): DayReading[] {
  const dia = new Map(readingsOf(rows, 'diastolic_bp').map(r => [r.day, r]));
  return readingsOf(rows, 'systolic_bp').flatMap(sys => {
    const d = dia.get(sys.day);
    return d ? [{ ...sys, dia: { id: d.id, value: d.value, ...comparatorOf(d) } }] : [];
  });
}

/** A row's trend days (`recentTrend`), oldest first. `exactOnly`: a day printed as a limit is no
 *  point at all, as the iPhone draws it; else it stays, drawn hollow, as the web draws it (US-12 AC20). */
export function trendReadings(readings: DayReading[], now: Date, exactOnly: boolean): DayReading[] {
  return recentTrend(exactOnly ? readings.filter(r => !r.comparator) : readings, now);
}
