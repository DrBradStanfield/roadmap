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
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { vo2MaxBandsFor } from './vo2max-bands';
import { vo2MaxBandPosition, vo2MaxBandOf, vo2MaxBandRange, vo2MaxBandSpoken, vo2MaxBandsTitle, vo2MaxShown, vo2MaxText } from './vo2max-band-place';

const SEXES = ['male', 'female'] as const;
const AGES = [19, 20, 29, 30, 40, 50, 59, 60, 70, 80, 89, 90];
const PLACED_AGES = [20, 30, 40, 50, 60, 70, 80];
const NEAR_CUT = [-0.1, -0.05, -0.04, 0];
const PROBES = [0, 25.25, 25.35, 25.65, 32.95, 100];

const placement = (sex: 'male' | 'female', age: number, value: number) => {
  const row = vo2MaxBandsFor(sex, age)!;
  const { index, fraction } = vo2MaxBandPosition(row, value)!;
  return { sex, age, value, index, fraction, shown: vo2MaxShown(value), text: vo2MaxText(value), band: vo2MaxBandOf(row, value)?.band ?? null };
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
    ...[17.8, 22.5, 31.9, 40.7, 48.9, 53].map(value => placement('female', 20, value)),
    ...[14.6, 16.3, 19.7, 23.1, 24.8].map(value => placement('male', 80, value)),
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
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/Vo2MaxBandTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check Vo2MaxBands.swift against each changed row, then update tableSHA256').toBe(hash);
  });
});

it('US-56 AC8a places the shown tenth from each bottom to just below the next cut', () => {
  const { bands } = vo2MaxBandsFor('female', 20)!;
  for (const [value, index, fraction] of [
    [0, 0, 0], [17.8, 0, 0], [22.5, 0, .5], [27.1, 0, 9.3 / 9.4],
    [27.16, 1, 0], [31.9, 1, .5], [36.5, 1, 9.3 / 9.4],
    [36.6, 2, 0], [40.7, 2, .5], [44.7, 2, 8.1 / 8.2],
    [44.8, 3, 0], [48.9, 3, .5], [53, 3, 1], [100, 3, 1],
  ]) {
    const place = vo2MaxBandPosition({ bands }, value);
    expect(place?.index).toBe(index);
    expect(place?.fraction).toBeCloseTo(fraction, 10);
  }
  expect(vo2MaxBandPosition({ bands: [] }, 30)).toBeNull();
  expect(vo2MaxBandPosition({ bands: bands.slice(0, 3) }, 50)).toBeNull();
});

it('US-56 AC8a uses the only bounded band for both ends for men aged 80 to 89', () => {
  const { bands } = vo2MaxBandsFor('male', 89)!;
  [16.3, 19.7, 23.1].forEach((value, index) => {
    const place = vo2MaxBandPosition({ bands }, value);
    expect(place?.index).toBe(index);
    expect(place?.fraction).toBeCloseTo(.5, 10);
  });
});
