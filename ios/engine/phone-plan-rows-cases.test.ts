import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOW, RECORDS } from '../../widget-src/src/components/plan-records.fixture';
import { screenJson } from './entry';

const DEVICE = 'phone-plan-rows';
// Never edit the table by hand. Review what the phone draws before updating
// tableSHA256 and checkedCases in PhonePlanRowsTableTests.swift.
const TABLE = join(__dirname, '../../packages/health-core/src/__fixtures__/phone-plan-rows-cases.json');

type Row = { metric: string; series?: string | null };
type Tile = { key: string };
type Screen = {
  myData: {
    vitals: Row[]; bloodTests: Row[]; psa: Row; labTests?: Row[] | null; egfr?: { source: string } | null;
    planRows?: { weightTarget: string | null; cholesterol: string[]; nonHdlOpens: string | null; egfrOpens: string | null; egfrHides: string | null; tilePages: Record<string, string[]> };
  };
  plan: { sections?: unknown; tiles?: Tile[] | null };
};

// Keep row keys in sync with MyDataRow.id.
const idOf = (row: Row) => (row.series ? `${row.series}:${row.metric}` : row.metric);

function drawn(screen: Screen) {
  const data = screen.myData;
  const given = data.planRows;
  const tiles = screen.plan.sections ? screen.plan.tiles ?? [] : [];
  const tile = (key: string) => tiles.find((t) => t.key === key);
  const rows = [...data.vitals, ...data.bloodTests, data.psa, ...(data.labTests ?? [])];
  const row = (id: string | null | undefined) => rows.find((r) => idOf(r) === id);
  const opens = data.egfr ? row(given?.egfrOpens) : undefined;
  return {
    weightTarget: given?.weightTarget ?? null,
    cholesterol: (given?.cholesterol ?? []).filter((id) => (id === 'nonHdl' ? tile(id) && row(given?.nonHdlOpens) : data.bloodTests.some((r) => idOf(r) === id))),
    egfrOpens: opens ? idOf(opens) : null,
    labs: (data.labTests ?? []).map(idOf).filter((id) => !(opens && id === given?.egfrHides)),
    tilePages: Object.fromEntries(rows.flatMap((r) => {
      const shown = (given?.tilePages[idOf(r)] ?? []).filter((key) => tile(key));
      return shown.length ? [[idOf(r), shown]] : [];
    })),
  };
}

describe('the rows the iPhone builds from the plan (lead SH-PLANROWS)', () => {
  it('equals the committed table', async () => {
    const cases = Object.entries(RECORDS).map(([name, build]) => {
      const ids = new Map<string, string>();
      const record = JSON.stringify(build()).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => ids.get(id) ?? ids.set(id, `row-${ids.size + 1}`).get(id)!);
      return { name, record, ...drawn(JSON.parse(screenJson(record, NOW, DEVICE)) as Screen) };
    });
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
    const swift = readCode(join(__dirname, '../HealthRoadmapTests/PhonePlanRowsTableTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the phone against each changed case, then update tableSHA256').toBe(hash);
  });
});
