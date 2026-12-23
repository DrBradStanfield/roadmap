/**
 * US-25 AC17 and US-62 AC8, the US-25 AC43 pattern: the table the iPhone's DayText.swift and ChartRange.swift
 * are held to (ChartDaysTableTests.swift). Generated from the functions the web prints its days with
 * (chart-days.ts `shortDay`, `monthYearOfDay`; record-time.ts `localDay`) and the iPhone-only rules beside them
 * (`dayWhen`, the range picker), never written by hand. `days`: the printed dates in three languages, and text
 * that is not a day printed as given. `localDays`: a moment's day in each zone. `whens`: Today, Yesterday or
 * the short date (null) for a day, a moment and a zone. `ranges`, `starts`, `openings`: the picker's words, each
 * range's first day for a last day (month ends and 29 February among them), and the range a page opens on.
 * A zone is the process's own (`process.env.TZ`, the suite runs in forks), as the engine reads the phone's.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each
 * changed row; (3) set `tableSHA256` in ChartDaysTableTests.swift to `shasum -a 256` of the new table and its
 * row counts; (4) run that Swift test in UTC and in Pacific/Auckland.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHART_RANGES, chartRangeOpening, chartRangeStart, dayWhen, monthYearOfDay, shortDay } from './chart-days';
import { localDay } from './record-time';

const LOCALES = ['en-GB', 'en-US', 'en-NZ'];
const DAYS = ['2026-10-20', '2026-01-05', '2025-03-31', '2024-02-29', '2026-12-01', '', '2026-10', 'Oct 2026', '20/10/2026'];
const ZONES = ['UTC', 'Pacific/Auckland', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
const MOMENTS = ['2026-10-20T11:30:00Z', '2026-10-20T23:59:59Z', '2026-04-04T13:30:00Z', '2026-01-01T00:00:00Z'];
const WHEN_DAYS = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2025-10-20'];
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

/** `read` with the process in `timeZone`, the zone put back after. */
function inZone<T>(timeZone: string, read: () => T): T {
  const was = process.env.TZ;
  process.env.TZ = timeZone;
  try { return read(); } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
}

const generate = () => ({
  reference: 'packages/health-core/src/chart-days.ts and record-time.ts localDay',
  days: LOCALES.flatMap((locale) => DAYS.map((day) => ({ locale, day, short: shortDay(day, locale), monthYear: monthYearOfDay(day, locale) }))),
  localDays: MOMENTS.flatMap((moment) => ZONES.map((timeZone) => ({ moment, timeZone, day: inZone(timeZone, () => localDay(moment)) }))),
  whens: MOMENTS.slice(0, 2).flatMap((now) => ZONES.flatMap((timeZone) => WHEN_DAYS.map((day) => ({ day, now, timeZone, when: inZone(timeZone, () => dayWhen(day, now)) })))),
  ranges: CHART_RANGES,
  starts: CHART_RANGES.flatMap(({ range }) => LASTS.map((last) => ({ range, last, start: chartRangeStart(range, last) }))),
  openings: OPENINGS.map((days) => ({ days, opening: chartRangeOpening(days) })),
});

const TABLE = join(__dirname, '__fixtures__/chart-days-cases.json');

describe('US-25 AC17: the day and chart range cases, generated from chart-days.ts', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/chart-days-cases.json');
  });

  it('prints "20 Oct 2026" in British English and the text as given when it is not a day', () => {
    expect([shortDay('2026-10-20', 'en-GB'), shortDay('2026-10-20', 'en-US'), monthYearOfDay('2026-10-20', 'en-GB')]).toEqual(['20 Oct 2026', 'Oct 20, 2026', 'Oct 2026']);
    expect([shortDay('2026-10', 'en-GB'), monthYearOfDay('Oct 2026', 'en-GB')]).toEqual(['2026-10', 'Oct 2026']);
  });

  it('says Today and Yesterday where the phone is', () => {
    const now = '2026-10-20T11:30:00Z';
    expect(inZone('Pacific/Auckland', () => [dayWhen('2026-10-21', now), dayWhen('2026-10-20', now)])).toEqual(['Today', 'Yesterday']);
    expect(inZone('UTC', () => [dayWhen('2026-10-20', now), dayWhen('2025-10-20', now)])).toEqual(['Today', null]);
    expect(inZone('Pacific/Pago_Pago', () => dayWhen('2026-10-19', now))).toBe('Yesterday');
  });

  it('keeps a day past the end of the shorter month on its last day, and opens on the narrowest range', () => {
    expect(chartRangeStart('M', '2026-03-31')).toBe('2026-02-28');
    expect(chartRangeStart('6M', '2028-08-31')).toBe('2028-02-29');
    expect(chartRangeStart('Y', '2024-02-29')).toBe('2023-02-28');
    expect(chartRangeStart('W', '2026-03-01')).toBe('2026-02-23');
    expect(generate().openings.map((o) => o.opening)).toEqual(['Y', 'W', 'W', 'M', 'M', '6M', '6M', 'Y', 'Y', 'Y', 'M']);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (ChartDaysTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/ChartDaysTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check DayText.swift and ChartRange.swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
