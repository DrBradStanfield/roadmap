/**
 * US-25 AC17 and US-62 AC8, the US-25 AC43 pattern: the table the iPhone's ChartRange.swift and DayText.swift
 * are held to (ChartDaysTableTests.swift). Generated from chart-days.ts, never written by hand. `ranges`: the
 * picker's words. `starts`: each range's first day for a last day, month ends and 29 February among them.
 * `openings`: the range a page opens on for its days. `localDays`: a moment's day in a zone. `whens`: Today,
 * Yesterday or the short date (null) for a day, a moment and a zone. `days` and `months`: the printed dates
 * in three languages, and text that is not a day or month printed as given.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each
 * changed row; (3) set `tableSHA256` in ChartDaysTableTests.swift to `shasum -a 256` of the new table and its
 * row counts; (4) run that Swift test in UTC and in Pacific/Auckland.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHART_RANGES, chartRangeOpening, chartRangeStart, dayWhen, localDay, monthLong, monthYearOfDay, shortDay } from './chart-days';

const LASTS = ['2026-10-20', '2026-03-31', '2024-02-29', '2026-01-05', '2025-12-31', '2026-08-31', '2028-08-31', '2026-03-01'];
const OPENINGS: string[][] = [
  [],
  ['2026-10-20'],
  ['2026-10-14', '2026-10-20'], ['2026-10-13', '2026-10-20'], // a week is the last day and the six before it
  ['2026-02-28', '2026-03-31'], ['2026-02-27', '2026-03-31'], // a month back from 31 March is 28 February
  ['2026-04-20', '2026-10-20'], ['2026-04-19', '2026-10-20'],
  ['2025-10-20', '2026-10-20'], ['2025-10-19', '2026-10-20'], // older than a year still opens on a year
  ['2026-10-20', '2026-10-01', '2026-10-15'], // the days in any order
];
const ZONES = ['UTC', 'Pacific/Auckland', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
const MOMENTS = ['2026-10-20T11:30:00Z', '2026-10-20T23:59:59Z', '2026-04-04T13:30:00Z', '2026-01-01T00:00:00Z'];
const WHEN_DAYS = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2025-10-20'];
const LOCALES = ['en-GB', 'en-US', 'en-NZ'];
const DAYS = ['2026-10-20', '2026-01-05', '2025-03-31', '2024-02-29', '2026-12-01', '', '2026-10', 'Oct 2026', '20/10/2026'];
const MONTHS = ['2025-03', '2026-10', '2024-12', '', '2025', 'March 2025', '2025-03-15'];

const generate = () => ({
  reference: 'packages/health-core/src/chart-days.ts',
  ranges: CHART_RANGES,
  starts: CHART_RANGES.flatMap(({ range }) => LASTS.map((last) => ({ range, last, start: chartRangeStart(range, last) }))),
  openings: OPENINGS.map((days) => ({ days, opening: chartRangeOpening(days) })),
  localDays: MOMENTS.flatMap((moment) => ZONES.map((timeZone) => ({ moment, timeZone, day: localDay(moment, timeZone) }))),
  whens: MOMENTS.slice(0, 2).flatMap((now) => ZONES.flatMap((timeZone) => WHEN_DAYS.map((day) => ({ day, now, timeZone, when: dayWhen(day, now, timeZone) })))),
  days: LOCALES.flatMap((locale) => DAYS.map((day) => ({ locale, day, short: shortDay(day, locale), monthYear: monthYearOfDay(day, locale) }))),
  months: LOCALES.flatMap((locale) => MONTHS.map((month) => ({ locale, month, long: monthLong(month, locale) }))),
});

const TABLE = join(__dirname, '__fixtures__/chart-days-cases.json');

describe('US-25 AC17: the chart range and day cases, generated from chart-days.ts', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/chart-days-cases.json');
  });

  it('keeps a day past the end of the shorter month on its last day, and opens on the narrowest range', () => {
    expect(chartRangeStart('M', '2026-03-31')).toBe('2026-02-28');
    expect(chartRangeStart('6M', '2028-08-31')).toBe('2028-02-29');
    expect(chartRangeStart('Y', '2024-02-29')).toBe('2023-02-28');
    expect(chartRangeStart('W', '2026-03-01')).toBe('2026-02-23');
    expect(generate().openings.map((o) => o.opening)).toEqual(['Y', 'W', 'W', 'M', 'M', '6M', '6M', 'Y', 'Y', 'Y', 'M']);
  });

  it('says Today and Yesterday where the phone is', () => {
    const now = '2026-10-20T11:30:00Z';
    expect(dayWhen('2026-10-21', now, 'Pacific/Auckland')).toBe('Today');
    expect(dayWhen('2026-10-20', now, 'Pacific/Auckland')).toBe('Yesterday');
    expect(dayWhen('2026-10-20', now, 'UTC')).toBe('Today');
    expect(dayWhen('2026-10-19', now, 'Pacific/Pago_Pago')).toBe('Yesterday');
    expect(dayWhen('2025-10-20', now, 'UTC')).toBeNull();
  });

  it('prints "20 Oct 2026" in British English and the text as given when it is not a day', () => {
    expect([shortDay('2026-10-20', 'en-GB'), shortDay('2026-10-20', 'en-US'), monthYearOfDay('2026-10-20', 'en-GB')]).toEqual(['20 Oct 2026', 'Oct 20, 2026', 'Oct 2026']);
    expect([monthLong('2025-03', 'en-GB'), shortDay('2026-10', 'en-GB'), monthLong('2025-03-15', 'en-GB')]).toEqual(['March 2025', '2026-10', '2025-03-15']);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (ChartDaysTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/ChartDaysTableTests.swift'), 'utf8');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check ChartRange.swift and DayText.swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
