// Record days are YYYY-MM-DD, never shifted by a time zone.
import { localDay } from './record-time';
import { ISO_DATE } from './validation';

export function shortDay(day: string, locale?: string): string {
  return ISO_DATE.test(day)
    ? new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    : day;
}

export function monthYearOfDay(day: string, locale?: string): string {
  return ISO_DATE.test(day) ? new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }) : day;
}

const dayBefore = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

// Today and Yesterday use the engine's local time zone. Null means show the short date.
export function dayWhen(day: string, now: string | Date): 'Today' | 'Yesterday' | null {
  const today = localDay(now);
  return day === today ? 'Today' : day === dayBefore(today) ? 'Yesterday' : null;
}

export type ChartRangeKey = 'W' | 'M' | '6M' | 'Y';

/** chartRangeOpening needs ranges ordered from narrowest to widest. */
export const CHART_RANGES: ReadonlyArray<{ range: ChartRangeKey; spoken: string }> = [
  { range: 'W', spoken: 'Week' },
  { range: 'M', spoken: 'Month' },
  { range: '6M', spoken: 'Six months' },
  { range: 'Y', spoken: 'Year' },
];

/** Months start at 1 and may run past either end of the year. */
function dayOfMonth(year: number, month: number, day: number): string {
  const y = year + Math.floor((month - 1) / 12);
  const m = ((month - 1) % 12 + 12) % 12 + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/** `last` is the day of the newest value. */
export function chartRangeStart(range: ChartRangeKey, last: string): string {
  const [y, m, d] = last.split('-').map(Number);
  if (range === 'W') return new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
  return range === 'Y' ? dayOfMonth(y - 1, m, d) : dayOfMonth(y, m - (range === 'M' ? 1 : 6), d);
}

export function chartRangeOpening(days: readonly string[]): ChartRangeKey {
  if (days.length === 0) return 'Y';
  const sorted = [...days].sort();
  const [first, last] = [sorted[0], sorted[sorted.length - 1]];
  return CHART_RANGES.find(({ range }) => chartRangeStart(range, last) <= first)?.range ?? 'Y';
}
