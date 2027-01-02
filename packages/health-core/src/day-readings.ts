
import { comparatorOf, type Comparator } from './lab-limits';
import { latestActivePerMetric } from './measurement-history';
import { rowIsNewer } from './merge-rows';
import { recentTrend } from './recent-trend';

export interface DayRow {
  id: string;
  metricType: string;
  value: number;
  recordedAt: string;
  createdAt?: string;
  status?: string | null;
  comparator?: unknown;
}

export interface DayReading {
  day: string;
  id: string;
  value: number; // SI for a core metric, systolic for blood pressure.
  dia?: { id: string; value: number; comparator?: Comparator };
  // For a limit, `value` is its bound.
  comparator?: Comparator | undefined;
}

export const slotOf = (day: string, metric: string) => `${day}|${metric}`;

// Use the day as written and the row merge would keep so a correction targets the row shown.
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

export function dayReadings(rows: readonly DayRow[]): Map<string, DayReading[]> {
  const byMetric = new Map<string, DayReading[]>();
  for (const row of activeBySlot(rows).values()) {
    const day = row.recordedAt.slice(0, 10);
    const days = byMetric.get(row.metricType) ?? [];
    byMetric.set(row.metricType, days);
    days.push({ day, id: row.id, value: row.value, ...comparatorOf(row) });
  }
  for (const days of byMetric.values()) days.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return byMetric;
}

export function readingsOf(rows: readonly DayRow[], metric: string): DayReading[] {
  return dayReadings(rows.filter(row => row.metricType === metric)).get(metric) ?? [];
}

type SlotRow = Pick<DayRow, 'id' | 'metricType' | 'recordedAt' | 'createdAt' | 'status'>;

// A half-pair is no reading. Never combine halves from different days.
function pressurePairs<R extends SlotRow>(rows: readonly R[]): Array<{ day: string; sys: R; dia: R }> {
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

export function currentPressure<R extends SlotRow>(rows: readonly R[]): { day: string; sys: R; dia: R } | null {
  return pressurePairs(rows)[0] ?? null;
}

export function planCurrentRows<R extends SlotRow & { status?: string }>(rows: R[]): R[] {
  const pair = currentPressure(rows);
  const latest = latestActivePerMetric(rows).filter(r => r.metricType !== 'systolic_bp' && r.metricType !== 'diastolic_bp');
  return pair ? [...latest, pair.sys, pair.dia] : latest;
}

export function pressureReadings(rows: readonly DayRow[]): DayReading[] {
  return pressurePairs(rows).map(({ day, sys, dia }) => ({
    day, id: sys.id, value: sys.value, ...comparatorOf(sys), dia: { id: dia.id, value: dia.value, ...comparatorOf(dia) },
  }));
}

// Trend days run oldest first. With exactOnly, limits are omitted.
export function trendReadings(readings: DayReading[], now: Date, exactOnly: boolean): DayReading[] {
  return recentTrend(exactOnly ? readings.filter(r => !r.comparator && !r.dia?.comparator) : readings, now);
}
