/**
 * US-25 AC42: the iPhone's hand-held copies of health-core values, held to one table generated
 * from health-core (ios/HealthRoadmapTests/SharedConstantsTableTests.swift). The phone keeps
 * them as native constants, never an engine call; the table is the pin. `birthYearMin` is
 * BIRTH_YEAR_MIN (validation.ts); `latestBirthMonth` is the latest month `birthInFuture` takes
 * for a year at a moment (DayText.latestBirthMonth); `heightFeet` and `heightInches` are the
 * feet and inches `cmToFeetInches` gives across UNIT_DEFS' height range (FeetInchesSheet's
 * wheels); `advancePauseMs` is ADVANCE_PAUSE_MS (SystolicAdvance.pause); `metricTint` and
 * `labTint` are metric-tint.ts (MetricChart.palette's light values); `lpaUnits` is LPA_UNITS, in
 * its order (RecordStore.lpaUnits, US-25 AC43).
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift
 * copies against the changed values; (3) set `tableSHA256` in SharedConstantsTableTests.swift
 * to `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADVANCE_PAUSE_MS } from './bp-advance';
import { LAB_TINT, METRIC_TINT } from './metric-tint';
import { LPA_UNITS, UNIT_DEFS } from './units';
import { cmToFeetInches } from './units-display';
import { BIRTH_YEAR_MIN, birthInFuture } from './validation';

/** Moments either side of a month's and a year's start at UTC+14, where `birthInFuture` judges them. */
const MOMENTS = [
  { now: '2026-06-30T09:59:59Z', years: [2026, 2025] },
  { now: '2026-06-30T10:00:00Z', years: [2026, 2025] },
  { now: '2026-12-31T09:59:59Z', years: [2026, 2025] },
  { now: '2026-12-31T10:00:00Z', years: [2027, 2026] },
  { now: '2027-01-15T00:00:00Z', years: [2027, 2026, BIRTH_YEAR_MIN] },
];

const latestMonth = (year: number, now: string) => Math.max(...[...Array(12).keys()].map((m) => m + 1).filter((m) => !birthInFuture(year, m, now)));

/** The smallest and largest feet and inches any height in range prints as, sampled each hundredth of an inch. */
function feetAndInches() {
  const { min, max } = UNIT_DEFS.height.validationRange.si;
  const shown: { feet: number; inches: number }[] = [];
  for (let inch = Math.ceil(min / 2.54 * 100); inch <= Math.floor(max / 2.54 * 100); inch++) shown.push(cmToFeetInches(inch / 100 * 2.54));
  const span = (key: 'feet' | 'inches') => ({ min: Math.min(...shown.map((s) => s[key])), max: Math.max(...shown.map((s) => s[key])) });
  return { heightFeet: span('feet'), heightInches: span('inches') };
}

function generate() {
  return {
    reference: 'packages/health-core/src/validation.ts, units.ts, units-display.ts, bp-advance.ts, metric-tint.ts',
    birthYearMin: BIRTH_YEAR_MIN,
    latestBirthMonth: MOMENTS.flatMap(({ now, years }) => years.map((year) => ({ now, year, month: latestMonth(year, now) }))),
    ...feetAndInches(),
    advancePauseMs: ADVANCE_PAUSE_MS,
    metricTint: METRIC_TINT,
    labTint: LAB_TINT,
    lpaUnits: LPA_UNITS,
  };
}

const swiftTests = () => readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/SharedConstantsTableTests.swift'), 'utf8');
const swiftSource = (file: string) => readFileSync(join(__dirname, '../../../ios/HealthRoadmap/MyData', file), 'utf8');

describe('US-25 AC42: the iPhone\'s copied constants, generated from health-core', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/shared-constants.json');
  });

  it('matches the hash the Swift copies were checked against', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/shared-constants.json'))).digest('hex');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swiftTests())?.[1];
    expect(pinned, 'the table changed: check the Swift copies, then update tableSHA256').toBe(hash);
  });

  // CI runs no Swift, so a value changed only in Swift is caught here too: each declaration
  // must be one whole line of plain numbers, or the match fails.
  it('the Swift declarations equal the table', () => {
    const table = generate();
    const one = (file: string, pattern: string) => {
      const m = new RegExp(`^[ \\t]*${pattern}[ \\t]*$`, 'm').exec(swiftSource(file));
      expect(m, `${file}: ${pattern}`).not.toBeNull();
      return m!.slice(1).map(Number);
    };
    expect(one('DayText.swift', 'static let earliestBirthYear = (\\d+)')).toEqual([table.birthYearMin]);
    expect(one('FeetInchesSheet.swift', 'static let feetRange = (\\d+)\\.\\.\\.(\\d+)')).toEqual([table.heightFeet.min, table.heightFeet.max]);
    expect(one('FeetInchesSheet.swift', 'static let inchesRange = (\\d+)\\.\\.\\.(\\d+)')).toEqual([table.heightInches.min, table.heightInches.max]);
    expect(one('SystolicAdvance.swift', 'static let pause = Duration\\.milliseconds\\((\\d+)\\)')).toEqual([table.advancePauseMs]);
  });

  it('US-25 AC43: the Swift Lp(a) units equal LPA_UNITS, in order', () => {
    const m = /^[ \t]*static let lpaUnits = \[(.*)\][ \t]*$/m.exec(swiftSource('RecordStore+Units.swift'));
    expect(m, 'RecordStore+Units.swift: static let lpaUnits').not.toBeNull();
    expect(JSON.parse(`[${m![1]}]`)).toEqual(generate().lpaUnits);
  });

  it('the Swift palette\'s light values equal metric-tint.ts', () => {
    const swift = swiftSource('MetricChart.swift');
    const light = (key: string) => [...(new RegExp(`^[ \\t]*${key}: \\[(.*)\\],[ \\t]*$`, 'm').exec(swift)?.[1] ?? '')
      .matchAll(/Color\(light: 0x([0-9A-F]{6}), dark: 0x[0-9A-F]{6}\)/g)].map((m) => `#${m[1]}`);
    const { blood_pressure, diastolic_bp, ...rest } = METRIC_TINT;
    for (const [metric, tint] of Object.entries(rest)) expect(light(`"${metric}"`), metric).toEqual([tint]);
    expect(light('MyData\\.bloodPressure'), 'blood pressure').toEqual([blood_pressure, diastolic_bp]);
    expect(light('"psa"'), 'the lab slate').toEqual([LAB_TINT]);
  });
});
