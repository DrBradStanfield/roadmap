/**
 * The record's days as both clients print them, and the iPhone's range picker (US-25 AC17, US-62 AC8): the rule
 * DayText.swift and ChartRange.swift keep, replayed from one table (`__fixtures__/chart-days-cases.json`,
 * chart-days-cases.test.ts). Days are the record's YYYY-MM-DD, never shifted by a time zone (US-31 AC11).
 *
 * The web prints its days with `shortDay` (formatShortDate) and `monthYearOfDay` (the My health rows). The range
 * picker and `dayWhen` are the iPhone's alone: read by the table only, until an engine door serves them; each is
 * pure over record days, and `dayWhen` reads the zone the engine runs in, as `localDay` does.
 */
import { localDay } from './record-time';
import { ISO_DATE } from './validation';

/** "20 Oct 2026" from YYYY-MM-DD, in `locale` (the reader's own when left out); the text as given if it is not a day. */
export function shortDay(day: string, locale?: string): string {
  return ISO_DATE.test(day)
    ? new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    : day;
}

/** "Oct 2026" from YYYY-MM-DD, a My health row's date, in `locale`; the text as given if it is not a day. */
export function monthYearOfDay(day: string, locale?: string): string {
  return ISO_DATE.test(day) ? new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }) : day;
}

const dayBefore = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

/** A card's day, as Apple Health writes it: "Today", "Yesterday" where the phone is, else null for the short date. */
export function dayWhen(day: string, now: string | Date): 'Today' | 'Yesterday' | null {
  const today = localDay(now);
  return day === today ? 'Today' : day === dayBefore(today) ? 'Yesterday' : null;
}

export type ChartRangeKey = 'W' | 'M' | '6M' | 'Y';

/** The picker's ranges, narrowest first, as Apple Health's (no All), and what VoiceOver says for each. */
export const CHART_RANGES: ReadonlyArray<{ range: ChartRangeKey; spoken: string }> = [
  { range: 'W', spoken: 'Week' },
  { range: 'M', spoken: 'Month' },
  { range: '6M', spoken: 'Six months' },
  { range: 'Y', spoken: 'Year' },
];

/** YYYY-MM-DD from a year, a month (1 to 12, may run past either end) and a day kept within that month. */
function dayOfMonth(year: number, month: number, day: number): string {
  const y = year + Math.floor((month - 1) / 12);
  const m = ((month - 1) % 12 + 12) % 12 + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/**
 * The first day a range shows when it ends on `last` (YYYY-MM-DD), the newest value: the last day and the six
 * before it, or a month, six months or a year back, a day past the end of the shorter month falling on its last
 * day (31 Mar back a month is 28 Feb).
 */
export function chartRangeStart(range: ChartRangeKey, last: string): string {
  const [y, m, d] = last.split('-').map(Number);
  if (range === 'W') return new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
  return range === 'Y' ? dayOfMonth(y - 1, m, d) : dayOfMonth(y, m - (range === 'M' ? 1 : 6), d);
}

/** The range a page opens on: the narrowest that holds every day, else a year; a year with no days. */
export function chartRangeOpening(days: readonly string[]): ChartRangeKey {
  if (days.length === 0) return 'Y';
  const sorted = [...days].sort();
  const [first, last] = [sorted[0], sorted[sorted.length - 1]];
  return CHART_RANGES.find(({ range }) => chartRangeStart(range, last) <= first)?.range ?? 'Y';
}
