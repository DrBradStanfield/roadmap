import { recordedTime } from '@roadmap/health-core/medication-annotations';
import { ISO_DATE } from '@roadmap/health-core/measurement-history';
import { SHORT_MONTHS } from '@roadmap/health-core/record-time';
import { shortDay } from '@roadmap/health-core/chart-days';

export { MONTHS_FULL } from '@roadmap/health-core/month-label';

export const MONTHS_SHORT = SHORT_MONTHS.map((label, i) => ({ value: String(i + 1).padStart(2, '0'), label }));

// Numbers are epoch ms. Dated rows deduplicate by calendar day.
// Use UTC for date-only and UTC-midnight slots to avoid a day shift west of Greenwich.
export function formatShortDate(date: string | Date | number): string {
  const slot = typeof date === 'string'
    ? ISO_DATE.test(date) || /T00:00:00(\.000)?Z$/.test(date)
    : new Date(date).getTime() % 86_400_000 === 0;
  if (slot) return shortDay(typeof date === 'string' ? date.slice(0, 10) : new Date(date).toISOString().slice(0, 10));
  return new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Chart.js ticks use local time. Plot slots at local midnight in epoch ms
// to match tooltip dates west of Greenwich. Other instants keep their timestamps.
export function chartTimestamp(date: string): number {
  return recordedTime(date);
}
