/**
 * US-62 AC8a, US-25 AC43: the table the iPhone's Sparkline.range (ValueRow.swift) is held to
 * (MyDataLayoutTests.testATrendsRangeIsAtLeastFivePercentEachWay_US62_AC8a). Generated from
 * health-core's `trendRange`, never written by hand: each case is a series and the range the
 * web draws it over. The Swift test's `trendRangeTableSHA256` must equal the committed table's
 * hash, so a table regenerated without checking the phone fails here, in CI, which runs no Swift.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift twin
 * against each changed case; (3) set `trendRangeTableSHA256` in MyDataLayoutTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { trendRange } from './recent-trend';

const SERIES: number[][] = [
  [5, 5, 5], // flat
  [41, 42], [42, 41], // rising, falling: read from the latest point
  [0.57, 0.58], // a tiny change: nearly flat
  [100, 92, 85], // a real change: full height
  [7], [0], // one point
  [0, 0], [0, 3], [3, 0], // zeros
  [-2, -1], [-1, 1], // below zero
  [0.001, 0.0012], [12000, 12500, 11800], [250000, 250010], // small and large
];

const generate = () => ({
  reference: 'packages/health-core/src/recent-trend.ts trendRange',
  cases: SERIES.map((points) => ({ points, ...trendRange(points) })),
});

describe('US-62 AC8a: the trend range cases, generated from trendRange', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/trend-range-cases.json');
  });

  it('matches the hash the Swift twin was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/trend-range-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/MyDataLayoutTests.swift'));
    const pinned = /static let trendRangeTableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check Sparkline.range, then update trendRangeTableSHA256').toBe(hash);
  });
});
