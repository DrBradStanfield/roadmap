/**
 * US-56 AC8 and AC16, the US-25 AC43 pattern: the table the iPhone's Vo2MaxBands.swift is held to
 * (Vo2MaxBandTableTests.swift). Generated from vo2max-band-place.ts over vo2MaxBandsFor, never written
 * by hand. `rows`: each sex at ages across the table and its edges (19 and 90 have no bands), with the
 * legend's heading and each band's range and spoken words. `placements`: values at and just below each
 * cut-point, and halves on the tenths, with the shown value, its text and the band it falls in.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each
 * changed row; (3) set `tableSHA256` in Vo2MaxBandTableTests.swift to `shasum -a 256` of the new table
 * and its row counts; (4) run that Swift test.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { vo2MaxBandsFor } from './vo2max-bands';
import { vo2MaxBandOf, vo2MaxBandRange, vo2MaxBandSpoken, vo2MaxBandsTitle, vo2MaxShown, vo2MaxText } from './vo2max-band-place';

const SEXES = ['male', 'female'] as const;
const AGES = [19, 20, 29, 30, 40, 50, 59, 60, 70, 80, 89, 90];
const PLACED_AGES = [20, 30, 40, 50, 60, 70, 80];
const NEAR_CUT = [-0.1, -0.05, -0.04, 0];
const PROBES = [0, 25.25, 25.35, 25.65, 32.95, 100];

const placement = (sex: 'male' | 'female', age: number, value: number) => {
  const row = vo2MaxBandsFor(sex, age)!;
  return { sex, age, value, shown: vo2MaxShown(value), text: vo2MaxText(value), band: vo2MaxBandOf(row, value)?.band ?? null };
};

const generate = () => ({
  reference: 'packages/health-core/src/vo2max-band-place.ts over vo2max-bands.ts vo2MaxBandsFor',
  rows: SEXES.flatMap((sex) => AGES.map((age) => {
    const row = vo2MaxBandsFor(sex, age);
    return {
      sex, age, row,
      title: row && vo2MaxBandsTitle(row),
      ranges: row && row.bands.map((b) => ({ band: b.band, range: vo2MaxBandRange(b), spoken: vo2MaxBandSpoken(b) })),
    };
  })),
  placements: [
    ...SEXES.flatMap((sex) => PLACED_AGES.flatMap((age) => vo2MaxBandsFor(sex, age)!.bands
      .flatMap((b) => (b.from === null ? [] : NEAR_CUT.map((d) => placement(sex, age, b.from! + d)))))),
    ...PROBES.map((value) => placement('female', 40, value)),
  ],
});

const TABLE = join(__dirname, '__fixtures__/vo2max-band-cases.json');

describe('US-56 AC8, AC16: the VO2 max band cases, generated from vo2max-band-place.ts', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/vo2max-band-cases.json');
  });

  it('reads as the legend did: the heading, the four ranges, and a band with no room left out', () => {
    const { rows } = generate();
    const women40 = rows.find((r) => r.sex === 'female' && r.age === 40)!;
    expect(women40.title).toBe('women aged 40 to 49');
    expect(women40.ranges!.map((r) => r.range)).toEqual(['Below 19.7', '19.7 to 25.6', '25.7 to 32.9', '33.0 and above']);
    expect(women40.ranges![0].spoken).toBe('Low, below 19.7 millilitres per kilogram per minute');
    expect(women40.ranges![2].spoken).toBe('Above Average, 25.7 to 32.9 millilitres per kilogram per minute');
    expect(rows.find((r) => r.sex === 'male' && r.age === 80)!.ranges!.map((r) => r.band)).toEqual(['low', 'aboveAverage', 'high']);
    expect(rows.filter((r) => r.row === null).map((r) => r.age)).toEqual([19, 90, 19, 90]);
  });

  it('places a value by its shown tenth: each band includes its lower bound, a half goes to the even tenth', () => {
    const at = (value: number) => generate().placements.find((p) => p.sex === 'female' && p.age === 40 && Math.abs(p.value - value) < 1e-9)!;
    expect([at(19.7).band, at(19.6).band]).toEqual(['belowAverage', 'low']);
    expect([at(25.25).text, at(25.35).text, at(32.95).band]).toEqual(['25.2', '25.4', 'high']);
    expect(at(100).band).toBe('high');
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (Vo2MaxBandTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/Vo2MaxBandTableTests.swift'), 'utf8');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check Vo2MaxBands.swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
