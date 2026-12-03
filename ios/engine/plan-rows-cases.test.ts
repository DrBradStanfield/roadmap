// US-62 AC49: the case table that pins the iPhone's copy of the plan rows (TopicPlan.swift HealthPage,
// PlanTiles) to health-core's planRows. For each plan record, the rows planRows builds from what the
// engine hands the app for it (screenJson's tiles and My data rows, historyJson's eGFR and
// waist-to-height series), at the instant the Swift test asks the engine for them. Generated, never
// written by hand: packages/health-core/src/__fixtures__/plan-rows-cases.json, copied to the app's
// tests by ios/scripts/build-engine.mjs; PlanRowsPinTests.swift builds HealthPage from the same
// engine answers and compares. After a change: (1) `npx vitest run <this file> -u`; (2) set `tableSHA256` in
// PlanRowsPinTests.swift to `shasum -a 256` of the new table; (3) run that Swift class. A difference is reported, never pinned.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planRows, tileGrade, TILE_PAGES, type PlanRowsInput } from '../../packages/health-core/src/plan-rows';
import { planTopics } from '../../packages/health-core/src/plan-topics';
import type { StatTile } from '../../packages/health-core/src/stat-tiles';
import { historyJson, screenJson } from './entry';
import type { MetricHistory } from './my-data-forms';
import { NOW, RECORDS } from '../../widget-src/src/components/plan-records.fixture';

const DEVICE = 'plan-rows-pin';
type Row = { metric: string; series?: string | null; latest: { day: string } | null };

/** planRows over the engine's answers for one record, as the app receives them. */
function rowsOf(record: string) {
  const screen = JSON.parse(screenJson(record, NOW, DEVICE)) as { myData: { bloodTests: Row[]; labTests: Row[] }; plan: { tiles?: StatTile[] } };
  const series = (name: 'egfr' | 'whtr') => JSON.parse(historyJson(record, name, NOW, DEVICE, '{}', name)) as MetricHistory;
  const egfr = series('egfr'), whtr = series('whtr');
  const tiles = screen.plan.tiles ?? [];
  const input: PlanRowsInput = {
    tiles,
    series: {
      egfr: egfr.rows.map((r) => ({ id: r.id, day: r.day, value: r.number!, source: (r as { source?: 'lab' | 'calculated' }).source! })),
      whtr: whtr.rows.map((r) => ({ id: r.id, day: r.day, ratio: r.number! })),
    },
    egfrCurrent: egfr.plan ?? null,
    labEgfrHeld: screen.myData.labTests.some((r) => r.series === 'lab' && r.metric === 'egfr'),
    totalCholesterolDay: screen.myData.bloodTests.find((r) => r.metric === 'total_cholesterol')?.latest?.day ?? null,
    now: new Date(NOW),
  };
  return { ...planRows(input), grades: Object.fromEntries(tiles.map((t) => [t.key, tileGrade(t)])) };
}

describe('the plan rows the iPhone is pinned to (US-62 AC49)', () => {
  it('builds the case table from health-core', async () => {
    const cholesterol = planTopics([], { medications: [], screenings: [] }, {
      formFull: true, derived: { whtr: false, nonHdl: false, egfr: false }, weightAskedWithHeight: false, labValues: [], deviceHealth: false, screeningNote: false,
    });
    if (cholesterol.kind !== 'topics') throw new Error('the form is full');
    const lipidOrder = cholesterol.topics.find((t) => t.topic === 'cholesterol')!.rows.flatMap((r) => (r.kind === 'core' ? [r.metric] : []));
    const cases = Object.entries(RECORDS).map(([name, build]) => {
      // The edits draw random row ids; numbered in order of first use, the table is the same on every run.
      const ids = new Map<string, string>();
      const record = JSON.stringify(build()).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => ids.get(id) ?? ids.set(id, `row-${ids.size + 1}`).get(id)!);
      return { name, record, ...rowsOf(record) };
    });
    // The table reaches each row: a lab eGFR and a calculated one, non-HDL, waist-to-height with a previous value, a BMI line.
    expect(cases.some((c) => c.egfr?.target?.endsWith('Lab result'))).toBe(true);
    expect(cases.some((c) => c.egfr?.target?.endsWith('Calculated'))).toBe(true);
    expect(cases.some((c) => c.nonHdl)).toBe(true);
    expect(cases.some((c) => c.whtr?.previous)).toBe(true);
    expect(cases.some((c) => c.weightTarget)).toBe(true);
    await expect(JSON.stringify({ now: NOW, tilePages: TILE_PAGES, lipidOrder, cases }, null, 1) + '\n')
      .toMatchFileSnapshot('../../packages/health-core/src/__fixtures__/plan-rows-cases.json');
  });

  it('the Swift copy was checked against this table (PlanRowsPinTests tableSHA256)', () => {
    const repo = join(__dirname, '../..');
    const hash = createHash('sha256').update(readFileSync(join(repo, 'packages/health-core/src/__fixtures__/plan-rows-cases.json'))).digest('hex');
    const swift = readFileSync(join(repo, 'ios/HealthRoadmapTests/PlanRowsPinTests.swift'), 'utf8');
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the Swift copy against each changed case, then update tableSHA256').toBe(hash);
  });
});
