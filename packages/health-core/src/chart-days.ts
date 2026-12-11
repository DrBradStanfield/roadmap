/**
 * The metric page's range picker and the record's days as the iPhone prints them (US-25 AC17, US-62 AC8): the
 * rule ChartRange.swift and DayText.swift keep. Written once here so a native client replays one table
 * (`__fixtures__/chart-days-cases.json`, chart-days-cases.test.ts) instead of keeping its own copy unchecked.
 * Days are the record's YYYY-MM-DD, Gregorian, never shifted by a time zone (US-31 AC11).
 */

export type ChartRangeKey = 'W' | 'M' | '6M' | 'Y';

/** The picker's ranges, narrowest first, as Apple Health's (no All), and what VoiceOver says for each. */
export const CHART_RANGES: ReadonlyArray<{ range: ChartRangeKey; spoken: string }> = [
  { range: 'W', spoken: 'Week' },
  { range: 'M', spoken: 'Month' },
  { range: '6M', spoken: 'Six months' },
  { range: 'Y', spoken: 'Year' },
];

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** YYYY-MM-DD from a UTC year, month (1 to 12, may run past either end) and day, the day kept within the month. */
function dayOf(year: number, month: number, day: number): string {
  const y = year + Math.floor((month - 1) / 12);
  const m = ((month - 1) % 12 + 12) % 12 + 1;
  return `${pad(y, 4)}-${pad(m)}-${pad(Math.min(day, daysIn(y, m)))}`;
}

/**
 * The first day a range shows when it ends on `last`, the newest value: the last day and the six before it, or a
 * month, six months or a year back, a day past the end of the shorter month falling on its last day (31 Mar back a
 * month is 28 Feb). `last` is YYYY-MM-DD.
 */
export function chartRangeStart(range: ChartRangeKey, last: string): string {
  const [, y, m, d] = DAY.exec(last)!.map(Number);
  if (range === 'W') return new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
  if (range === 'Y') return dayOf(y - 1, m, d);
  return dayOf(y, m - (range === 'M' ? 1 : 6), d);
}

/** The range a page opens on: the narrowest that holds every day, else a year; a year with no days. */
export function chartRangeOpening(days: readonly string[]): ChartRangeKey {
  if (days.length === 0) return 'Y';
  const sorted = [...days].sort();
  const [first, last] = [sorted[0], sorted[sorted.length - 1]];
  return CHART_RANGES.find(({ range }) => chartRangeStart(range, last) <= first)?.range ?? 'Y';
}

/** The day a moment falls on in `timeZone`, YYYY-MM-DD, Gregorian. */
export function localDay(moment: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'gregory' })
    .formatToParts(new Date(moment));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** A card's day, as Apple Health writes it: "Today", "Yesterday" where the phone is, else null for the short date. */
export function dayWhen(day: string, now: string, timeZone: string): 'Today' | 'Yesterday' | null {
  if (!DAY.test(day)) return null;
  const today = localDay(now, timeZone);
  if (day === today) return 'Today';
  const [, y, m, d] = DAY.exec(today)!.map(Number);
  return day === new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10) ? 'Yesterday' : null;
}

const format = (date: string, locale: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, { ...options, timeZone: 'UTC', calendar: 'gregory' });

/** "20 Oct 2026" from YYYY-MM-DD, in `locale`; the text as given if it is not a day. */
export function shortDay(day: string, locale: string): string {
  return DAY.test(day) ? format(day, locale, { day: 'numeric', month: 'short', year: 'numeric' }) : day;
}

/** "Oct 2026" from YYYY-MM-DD, a My health row's date, in `locale`; the text as given if it is not a day. */
export function monthYearOfDay(day: string, locale: string): string {
  return DAY.test(day) ? format(day, locale, { month: 'short', year: 'numeric' }) : day;
}

/** "March 2025" from YYYY-MM (a screening date), in `locale`; the text as given if it is not a month. */
export function monthLong(month: string, locale: string): string {
  return /^\d{4}-\d{2}$/.test(month) ? format(`${month}-01`, locale, { month: 'long', year: 'numeric' }) : month;
}
