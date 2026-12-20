import { pressureReadings, readingsOf, type DayReading, type DayRow } from './day-readings';
import type { LabSeries } from './lab-series';

/** The active history shown on a value page, newest first, including printed limits. */
export function valueReadings(history: readonly DayRow[] | LabSeries | undefined, metric: string): DayReading[] {
  if (!history) return [];
  if ('points' in history) return [...history.points].reverse().map(p => ({ day: p.recordedAt.slice(0, 10), id: p.id, value: p.value, comparator: p.comparator }));
  return metric === 'blood_pressure' ? pressureReadings(history) : readingsOf(history, metric);
}

/** US-77 AC47. A hollow limit marker alone adds no trend day. Pressure readings already pair both halves. */
export function chartState(readings: readonly Pick<DayReading, 'day' | 'comparator'>[], metric: string, mixedUnits = false) {
  const days = new Set<string>();
  if (!mixedUnits) for (const r of readings) {
    if (metric === 'blood_pressure' || !r.comparator) days.add(r.day);
  }
  if (!days.size) return { kind: 'empty' } as const;
  if (days.size > 1) return { kind: 'chart' } as const;
  const word = metric === 'blood_pressure' ? 'reading' : 'value';
  return { kind: 'single', line: `A trend shows once there is another ${word}.` } as const;
}
