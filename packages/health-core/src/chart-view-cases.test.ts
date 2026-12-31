/**
 * US-83 AC4, the US-25 AC43 pattern: the table MetricChart.swift, ChartRange.swift (ChartViewTableTests.swift) and
 * Android's ChartView.kt (ChartViewTest.kt) are held to. Generated from chart-view.ts, never written by hand.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift and the Kotlin against each
 * changed row; (3) set `tableSHA256` in ChartViewTableTests.swift to `shasum -a 256` of the new table; (4) run both tests.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCode } from '../../../tests/source-code.mjs';
import { chartDayAt, chartLabels, chartLength, chartRoom } from './chart-view';

const WINDOWS = [6, 28, 30, 31, 181, 184, 365, 366];
/** Newest first, as the phones hold them: a week's edges, both sides of a year's turn, and two on one day. */
const DAYS = [20820, 20819, 20814, 20813, 20810, 20810, 20454, 20453];
const HELD: { at: number; start: number; window: number }[] = [
  { at: 20816.4, start: 20814, window: 6 }, { at: 20817, start: 20814, window: 6 }, // half way between two points: the newer day
  { at: 20819.9, start: 20814, window: 6 }, { at: 20820.1, start: 20814, window: 6 }, // either side of a midnight
  { at: 20813, start: 20814, window: 6 }, { at: 20830, start: 20814, window: 6 }, // past either side
  { at: 20814, start: 20814.01, window: 6 }, { at: 20821, start: 20812.99, window: 6 }, // one just outside the edge
  { at: 20821, start: 20813, window: 6 }, // one on the far edge
  { at: 20813, start: 20813, window: 6 }, { at: 20811.5, start: 20790, window: 30 },
  { at: 20453.5, start: 20450, window: 6 }, { at: 20454.1, start: 20450, window: 6 },
  { at: 20600, start: 20600, window: 6 }, // a week with none
  { at: 20600, start: 20455, window: 365 },
];
const ROOM = [[], [5], [5, 5], [39, 40], [40, 39, 39.5], [80, 120], [95, 105], [95, 105.1], [0.57, 0.58], [-1, 1], [0, 0.1], [131, 124, 82, 78]];

const generate = () => ({
  reference: 'packages/health-core/src/chart-view.ts',
  days: DAYS,
  lengths: WINDOWS.map(window => ({ window, length: chartLength(window) })),
  held: HELD.map(({ at, start, window }) => ({ at, start, window, day: chartDayAt(at, DAYS, start, window) })),
  labels: [6, 365].flatMap(window => [-1, 0, 0.059, 0.061, 0.5, 0.939, 0.941, 1].map(part => {
    const [start, length] = [20450, chartLength(window)];
    return { day: start + part * length, start, length, shown: chartLabels(start + part * length, start, length) };
  })),
  room: ROOM.map(values => ({ values, room: chartRoom(values) })),
});

const TABLE = join(__dirname, '__fixtures__/chart-view-cases.json');

describe('US-83 AC4: what part of a chart is shown', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/chart-view-cases.json');
  });

  it('picks only a day in view, and labels none at the edge', () => {
    expect(generate().held.map(h => h.day)).toEqual([20814, 20819, 20819, 20820, 20814, 20820, 20819, 20819, 20820, 20813, 20810, 20453, 20454, null, 20810]);
    expect(generate().labels.map(l => l.shown)).toEqual(Array(2).fill([false, false, false, true, true, true, false, false]).flat());
  });

  it('gives a small change room and leaves a real one alone', () => {
    expect(chartRoom([39, 40])).toEqual([37.525, 41.475]);
    expect([chartRoom([80, 120]), chartRoom([5]), chartRoom([])]).toEqual([null, null, null]);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against', () => {
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/ChartViewTableTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1]).toBe(createHash('sha256').update(readFileSync(TABLE)).digest('hex'));
  });
});
