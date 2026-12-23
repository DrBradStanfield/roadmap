import { expect, it } from 'vitest';
import { labTestSeries } from './lab-series';
import { topicRows, type DerivedRow } from './plan-topics';
import { rowFacts, rowName, SEEDS } from './plan-topics.fixtures';

it('US-62 AC39 topic rows: a derived row when its value exists, the weight row unless asked beside the height, the lab rows labTestSeries gives', () => {
  const derived: DerivedRow[] = ['whtr', 'nonHdl', 'egfr'];
  for (const seed of SEEDS) {
    const f = rowFacts(seed);
    const rows = new Map(Object.entries(topicRows(f)).map(([topic, rows]) => [topic, rows.map(rowName)]));
    const all = [...rows.values()].flat();
    const where = `seed ${seed}`;
    for (const d of derived) expect(all.includes(d), `${where}, ${d}`).toBe(f.derived[d]);
    expect(rows.get('weight')!.includes('weight'), where).toBe(!f.weightAskedWithHeight);
    const labKeys = labTestSeries(f.labValues, new Date('2026-11-25')).map((r) => `lab:${r.seriesKey}`);
    expect(rows.get('bloodTests')!.filter((n) => n.startsWith('lab:')), where).toEqual(f.derived.egfr ? labKeys.filter((k) => k !== 'lab:egfr') : labKeys);
    for (const t of ['sleep', 'fitness'] as const) expect(rows.get(t)?.includes('deviceHealth') ?? false, `${where}, ${t}`).toBe(f.deviceHealth);
  }
});
