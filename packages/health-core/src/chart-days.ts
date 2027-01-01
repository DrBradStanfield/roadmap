// Record days are YYYY-MM-DD, never shifted by a time zone.
import { localDay, SHORT_MONTHS } from './record-time';
import { ISO_DATE } from './validation';

function dayText(options: Intl.DateTimeFormatOptions) {
  const formats = new Map<string, Intl.DateTimeFormat>();
  return (day: string, locale?: string): string => {
    if (!ISO_DATE.test(day)) return day;
    const date = new Date(`${day}T00:00:00Z`);
    if (typeof Intl === 'undefined' && (locale === 'en-GB' || locale === 'en-US' || locale === 'en-NZ')) {
      if (Number.isNaN(date.getTime())) return 'Invalid Date';
      const month = locale !== 'en-US' && date.getUTCMonth() === 8 ? 'Sept' : SHORT_MONTHS[date.getUTCMonth()];
      const year = date.getUTCFullYear() || 1;
      if (!options.day) return `${month} ${year}`;
      const d = date.getUTCDate();
      return locale === 'en-US' ? `${month} ${d}, ${year}` : `${d} ${month} ${year}`;
    }
    if (!locale || Number.isNaN(date.getTime())) return date.toLocaleDateString(locale, options);
    let format = formats.get(locale);
    if (!format) formats.set(locale, format = new Intl.DateTimeFormat(locale, options));
    return format.format(date);
  };
}

export const shortDay = dayText({ month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const monthYearOfDay = dayText({ month: 'short', year: 'numeric', timeZone: 'UTC' });

function dayParts(day: string): [number, number, number] {
  const [y, m, d] = day.split('-');
  return [Number(y), Number(m), Number(d)];
}

const dayBefore = (day: string) => {
  const [y, m, d] = dayParts(day);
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

export function chartRangeStart(range: ChartRangeKey, last: string): string {
  const [y, m, d] = dayParts(last);
  if (range === 'W') return new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
  return range === 'Y' ? dayOfMonth(y - 1, m, d) : dayOfMonth(y, m - (range === 'M' ? 1 : 6), d);
}

export function chartRangeOpening(days: readonly string[]): ChartRangeKey {
  const sorted = [...days].sort();
  const [first, last] = [sorted[0], sorted[sorted.length - 1]];
  if (first === undefined || last === undefined) return 'Y';
  return CHART_RANGES.find(({ range }) => chartRangeStart(range, last) <= first)?.range ?? 'Y';
}
