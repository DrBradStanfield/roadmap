import { describe, expect, it } from 'vitest';
import { applyEdit, readRecord, type Edit } from './my-data';
import { historyJson, screenJson } from './entry';
import { cases } from './health-layout.test-helpers';
import { expectedItems, layoutItems, layoutOrder, misordered, type Answer } from './layout-items.test-helpers';
import { parityFixtures } from './fixtures.mjs';
import { DEVICE, NOW, RECORDS } from './screen-golden.test-helpers';

const read = (record: unknown, market = 'NZ'): Answer => JSON.parse(screenJson(JSON.stringify(record), NOW, DEVICE, '{}', market === 'USA', market, true));
const day = '2026-10-18';

/** One value of every metric, so each can be low, normal, high or extreme. In the record's own units. */
const LEVELS: Record<string, readonly [low: number, normal: number, high: number, extreme: number]> = {
  waist: [62, 84, 110, 170], weight: [45, 72, 120, 220], systolic_bp: [85, 118, 150, 210], diastolic_bp: [50, 76, 95, 130],
  hba1c: [25, 36, 50, 130], ldl: [0.8, 2.5, 4.5, 9], apob: [0.3, 0.8, 1.4, 2.5], total_cholesterol: [1.3, 4.5, 7, 14],
  hdl: [0.5, 1.4, 2.2, 3.5], triglycerides: [0.4, 1.1, 3, 15], lpa: [5, 40, 150, 400], creatinine: [40, 75, 150, 600], psa: [0.2, 1, 6, 60],
};
const withAll = (at: (metric: string) => number) => {
  const edits: Edit[] = [...Object.keys(LEVELS).filter(m => !m.endsWith('_bp')).map((metric): Edit => ({ kind: 'add', metric, value: at(metric), day })),
    { kind: 'bloodPressure', systolic: Math.max(at('systolic_bp'), at('diastolic_bp') + 20), diastolic: at('diastolic_bp'), day }];
  const empty = { ...cases.full, measurements: [], labValues: [] };
  return edits.reduce((file, edit, i) => {
    const result = applyEdit(file, edit, new Date(Date.parse(NOW) - (edits.length - i) * 1000).toISOString());
    if (!result.ok) throw new Error(`${JSON.stringify(edit)} ${result.message}`);
    return result.file;
  }, readRecord(JSON.stringify(empty), NOW, DEVICE));
};
const normal = withAll(metric => LEVELS[metric][1]);
const lab = { ...normal.labValues[0], id: 'ferritin', metricName: 'Ferritin', value: 90, unit: 'µg/L', recordedAt: '2026-10-01', source: 'lab_import' };
const everything = { ...normal, labValues: [...normal.labValues, lab, { ...lab, id: 'lab-egfr', metricName: 'eGFR', value: 77, unit: 'mL/min/1.73m²', recordedAt: '2026-10-19' }] };

const records: Record<string, unknown> = { ...RECORDS, ...parityFixtures(RECORDS.typical), ...cases, normal, everything };

describe('US-73 AC33: a layout draws everything the record holds', () => {
  for (const [name, record] of Object.entries(records)) for (const market of ['NZ', 'AU', 'USA']) {
    it(`${name}, ${market}`, () => {
      const answer = read(record, market);
      const held = expectedItems(answer);
      expect(new Set(held).size, 'each thing once').toBe(held.length);
      expect(layoutItems(answer.layout)).toEqual(held);
      expect(misordered(answer)).toEqual([]);
    });
  }

  it('gives the iPhone the same list for each of its own test records', async () => {
    const table = Object.entries({ ...parityFixtures(RECORDS.typical), ...cases, everything })
      .map(([name, record]) => ({ name, record, items: expectedItems(read(record)) }));
    // An edit gives each row a new id. The table keeps them still.
    const ids = new Map<string, string>();
    const text = JSON.stringify({ now: NOW, cases: table }, null, 1).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
      if (!ids.has(id)) ids.set(id, `row-${ids.size + 1}`);
      return ids.get(id)!;
    });
    await expect(text + '\n')
      .toMatchFileSnapshot('../../packages/health-core/src/__fixtures__/layout-items-cases.json');
  });
});

describe('US-73 AC33: what would be refused on the iPhone is caught here', () => {
  const sent = () => read(everything);

  it('a worked-out row that opens another page', () => {
    for (const id of ['whtr', 'egfr', 'nonHdl']) {
      const answer = sent();
      const line = answer.layout.topics.flatMap(t => t.groups.flatMap(g => g.lines)).find(l => l.kind === 'derived' && l.id === id);
      if (line?.kind !== 'derived') throw new Error(`no ${id}`);
      line.opens = 'ldl';
      expect(layoutItems(answer.layout), id).not.toEqual(expectedItems(answer));
    }
  });

  it('a screening section split over two groups', () => {
    const answer = sent();
    const topic = answer.layout.topics.find(t => t.id === 'screening')!;
    const at = topic.groups.findIndex(g => g.lines.length > 1 && g.lines[0].kind === 'screening');
    topic.groups.splice(at, 1, { lines: topic.groups[at].lines.slice(0, 1) }, { lines: topic.groups[at].lines.slice(1) });
    expect(layoutItems(answer.layout)).not.toEqual(expectedItems(answer));
  });

  it('a guide between two cards of one group', () => {
    const answer = sent();
    const topic = answer.layout.topics.find(t => t.id === 'skin')!;
    topic.groups = [{ lines: topic.groups.flatMap(g => g.lines) }];
    expect(misordered(answer)).toEqual([]);
    topic.groups[0].lines.splice(1, 0, { kind: 'question', id: 'protein' });
    expect(misordered(answer)).toEqual(['skin: suggestion, question, suggestion, suggestion, suggestion']);
  });

  it('a stopped supplement before the ones taken', () => {
    const answer = sent();
    answer.layout.topics.find(t => t.id === 'supplements')!.groups.reverse();
    expect(misordered(answer)).toHaveLength(1);
  });
});

it('US-73 AC7: the waist ratio sent with the layout is the one the whtr series gives', () => {
  let held = 0;
  for (const [name, record] of Object.entries(records)) {
    const { whtr } = read(record).myData;
    const series = JSON.parse(historyJson(JSON.stringify(record), 'whtr-summary', NOW, DEVICE, '{}', 'whtr'));
    const [latest, previous] = series.rows;
    if (!whtr) { expect(latest, name).toBeUndefined(); continue; }
    held += 1;
    expect({ metric: whtr.metric, label: whtr.label, unit: whtr.unit, latest: whtr.latest, previous: whtr.previous, trend: whtr.trend }, name)
      .toEqual({ metric: series.metric, label: series.label, unit: series.unit, latest: { id: latest.id, day: latest.day, value: latest.value },
        previous: previous?.value ?? null, trend: series.trend ?? [] });
  }
  expect(held).toBeGreaterThan(2);
});

/** The only things in this sweep that come or go with a value, each by an existing rule. */
const GOES: Record<string, Record<string, readonly string[]>> = {
  // No potassium advice, and no potassium fiber drink where it is sold, for weak kidneys (US-77).
  creatinine: {
    NZ: ['suggestion high-potassium'],
    AU: ['suggestion high-potassium', 'supplement product_potassium_fiber_drink'],
    USA: ['suggestion high-potassium', 'supplement product_potassium_fiber_drink'],
  },
  // Non-HDL is total less HDL, which cannot be below nothing.
  total_cholesterol: { NZ: ['derived nonHdl'], AU: ['derived nonHdl'], USA: ['derived nonHdl'] },
};

describe.each(['NZ', 'AU', 'USA'])('US-73 AC33: the order never depends on a value, %s', (market) => {
  it('has a row for every metric', () => {
    const { layout } = read(normal, market);
    for (const metric of Object.keys(LEVELS).filter(m => !m.endsWith('_bp') && m !== 'psa' && m !== 'waist')) {
      expect(layoutItems(layout), metric).toContainEqual(expect.stringMatching(new RegExp(`: value ${metric}$`)));
    }
  });

  for (const metric of Object.keys(LEVELS)) it(metric, () => {
    const lines = (layout: Answer['layout']) => layout.topics.flatMap(t => t.groups.flatMap(g => g.lines.map(l => `${l.kind} ${l.id}`)));
    const base = read(normal, market).layout;
    const gone = new Set<string>();
    for (const value of LEVELS[metric]) {
      const { layout } = read(withAll(m => (m === metric ? value : LEVELS[m][1])), market);
      const missing = lines(base).filter(line => !lines(layout).includes(line));
      for (const line of missing) gone.add(line);
      expect(layoutOrder(layout), `${metric} ${value}`).toEqual(layoutOrder(base, missing));
    }
    expect([...gone].sort()).toEqual(GOES[metric]?.[market] ?? []);
  });
});
