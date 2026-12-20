import { pressureReadings, readingsOf, type DayReading, type DayRow } from './day-readings';
import type { LabSeries } from './lab-series';

/** The active history shown on a value page, newest first, including printed limits. */
export function valueReadings(history: readonly DayRow[] | LabSeries | undefined, metric: string): DayReading[] {
  if (!history) return [];
  if ('points' in history) return [...history.points].reverse().map(p => ({ day: p.recordedAt.slice(0, 10), id: p.id, value: p.value, comparator: p.comparator }));
  return metric === 'blood_pressure' ? pressureReadings(history) : readingsOf(history, metric);
}

/** US-77 AC47. Limits plot at their bounds. The phone also lists unpaired pressure halves for editing. */
export function chartState(readings: readonly Pick<DayReading, 'day'>[], metric: string, mixedUnits = false, hasActiveRow = false) {
  if (mixedUnits || (!readings.length && !hasActiveRow)) return { kind: 'empty' } as const;
  if (new Set(readings.map(r => r.day)).size > 1) return { kind: 'chart' } as const;
  const word = metric === 'blood_pressure' ? 'reading' : 'value';
  const line = `A trend shows once there is another ${word}.`;
  return readings.length ? { kind: 'single', line } as const : { kind: 'empty', line } as const;
}
