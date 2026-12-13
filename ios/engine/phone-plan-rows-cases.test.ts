/**
 * The rows My health on the iPhone builds from the plan, per record (lead SH-PLANROWS): weight's line under it
 * (the plan's BMI), the cholesterol rows in order with non-HDL in its place, the page the eGFR row opens, the lab
 * tests Blood tests lists, and the plan tiles each row's page shows. One table the phone's drawing is held to
 * (PhonePlanRowsTableTests.swift replays it through HealthPage).
 *
 * Characterised on main's code before the move: `drawnToday` states, in TypeScript, the rules
 * TopicPlan.swift held then (HealthPage.init, isLabEgfr, PlanTiles.pages), over the engine's screen answer
 * for each record at the table's instant. Never written by hand: packages/health-core/src/__fixtures__/
 * phone-plan-rows-cases.json, copied to the app's tests by ios/scripts/build-engine.mjs.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) `git diff` the table: any change is
 * a change to what the phone draws; (3) set `tableSHA256` and `checkedCases` in PhonePlanRowsTableTests.swift;
 * (4) run that Swift test class.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOW, RECORDS } from '../../widget-src/src/components/plan-records.fixture';
import { screenJson } from './entry';

const DEVICE = 'phone-plan-rows';
const TABLE = join(__dirname, '../../packages/health-core/src/__fixtures__/phone-plan-rows-cases.json');

type Row = { metric: string; series?: string | null };
type Tile = { key: string };
type Screen = {
  myData: { vitals: Row[]; bloodTests: Row[]; psa: Row; labTests?: Row[] | null; egfr?: { source: string } | null };
  plan: { sections?: unknown; tiles?: Tile[] | null };
};

/** A row's id as the phone keys it (MyData.swift `MyDataRow.id`). */
const idOf = (row: Row) => (row.series ? `${row.series}:${row.metric}` : row.metric);

/** What the phone drew from one screen answer on main before the move (TopicPlan.swift). */
function drawnToday(screen: Screen) {
  const data = screen.myData;
  // PlanTiles: tiles only while the plan has sections; the first tile of a key.
  const tiles = screen.plan.sections ? screen.plan.tiles ?? [] : [];
  const tile = (key: string) => tiles.find((t) => t.key === key);
  const bmi = tiles.find((t) => t.key === 'bmi') as (Tile & { label: string; value: string }) | undefined;
  const lipids = ['apob', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'lpa']
    .flatMap((metric) => data.bloodTests.filter((r) => r.metric === metric).slice(0, 1));
  const nonHdl = !!tile('nonHdl') && lipids.some((r) => r.metric === 'total_cholesterol') && lipids.some((r) => r.metric === 'hdl');
  const isLabEgfr = (row: Row) => row.series === 'lab' && row.metric === 'egfr';
  const creatinine = data.bloodTests.find((r) => r.metric === 'creatinine');
  const opens = creatinine && data.egfr
    ? (data.egfr.source === 'lab' ? data.labTests?.find(isLabEgfr) ?? creatinine : creatinine)
    : null;
  const pages: Record<string, string[]> = { weight: ['bmi', 'ibw', 'protein'], waist: ['whtr'], total_cholesterol: ['nonHdl'] };
  const rows = [...data.vitals, ...data.bloodTests, data.psa, ...(data.labTests ?? [])];
  return {
    weightTarget: bmi ? `${bmi.label} ${bmi.value}` : null,
    cholesterol: lipids.flatMap((r) => (r.metric === 'hdl' && nonHdl ? [idOf(r), 'nonHdl'] : [idOf(r)])),
    egfrOpens: opens ? idOf(opens) : null,
    labs: (data.labTests ?? []).filter((r) => !(opens && isLabEgfr(r))).map(idOf),
    tilePages: Object.fromEntries(rows.flatMap((r) => {
      const shown = (pages[idOf(r)] ?? []).filter((key) => tile(key));
      return shown.length ? [[idOf(r), shown]] : [];
    })),
  };
}

describe('the rows the iPhone builds from the plan (lead SH-PLANROWS)', () => {
  it('equals the committed table', async () => {
    const cases = Object.entries(RECORDS).map(([name, build]) => {
      // The edits draw random row ids; numbered in order of first use, the table is the same on every run.
      const ids = new Map<string, string>();
      const record = JSON.stringify(build()).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => ids.get(id) ?? ids.set(id, `row-${ids.size + 1}`).get(id)!);
      return { name, record, ...drawnToday(JSON.parse(screenJson(record, NOW, DEVICE)) as Screen) };
    });
    // The table reaches each rule: a BMI line and none, non-HDL, the eGFR row opening the lab's page and
    // creatinine's while a lab eGFR is held, no eGFR row, and a tile on each page the phone shows tiles on.
    expect(cases.some((c) => c.weightTarget) && cases.some((c) => !c.weightTarget)).toBe(true);
    expect(cases.some((c) => c.cholesterol.includes('nonHdl'))).toBe(true);
    expect(cases.some((c) => c.egfrOpens === 'lab:egfr')).toBe(true);
    expect(cases.some((c) => c.egfrOpens === 'creatinine' && c.labs.length === 0 && c.record.includes('"egfr"'))).toBe(true);
    expect(cases.some((c) => c.egfrOpens === null)).toBe(true);
    for (const page of ['weight', 'waist', 'total_cholesterol']) expect(cases.some((c) => c.tilePages[page]), page).toBe(true);
    await expect(`${JSON.stringify({ now: NOW, cases }, null, 1)}\n`).toMatchFileSnapshot(TABLE);
  });

  it('the Swift replay was checked against this table (PhonePlanRowsTableTests tableSHA256)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readFileSync(join(__dirname, '../HealthRoadmapTests/PhonePlanRowsTableTests.swift'), 'utf8');
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the phone against each changed case, then update tableSHA256').toBe(hash);
  });
});
