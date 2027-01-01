import { describe, expect, it } from 'vitest';
import { applyEdit, readRecord, type Edit } from './my-data';
import { screenJson } from './entry';
import { cases } from './health-layout.test-helpers';
import { expectedItems, layoutItems, layoutOrder, type Answer } from './layout-items.test-helpers';
import { parityFixtures } from './fixtures.mjs';
import { DEVICE, NOW, RECORDS } from './screen-golden.test-helpers';

const read = (record: unknown, market = 'NZ'): Answer => JSON.parse(screenJson(JSON.stringify(record), NOW, DEVICE, '{}', false, market, true));
const day = '2026-10-18';

/** One value of every metric, so each can be low, normal, high or extreme. In the record's own units. */
const LEVELS: Record<string, readonly [low: number, normal: number, high: number, extreme: number]> = {
  waist: [62, 84, 110, 170], weight: [45, 72, 120, 220], systolic_bp: [85, 118, 150, 210], diastolic_bp: [50, 76, 95, 130],
  hba1c: [25, 36, 50, 130], ldl: [0.8, 2.5, 4.5, 9], apob: [0.3, 0.8, 1.4, 2.5], total_cholesterol: [2.5, 4.5, 7, 14],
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

describe('US-73 AC33: the order never depends on a value', () => {
  const base = layoutOrder(read(normal).layout);

  it('has a row for every metric', () => {
    const { layout } = read(normal);
    for (const metric of Object.keys(LEVELS).filter(m => !m.endsWith('_bp') && m !== 'psa' && m !== 'waist')) {
      expect(layoutItems(layout), metric).toContainEqual(expect.stringMatching(new RegExp(`: value ${metric}$`)));
    }
  });

  for (const metric of Object.keys(LEVELS)) it(metric, () => {
    for (const value of LEVELS[metric]) {
      const answer = read(withAll(m => (m === metric ? value : LEVELS[m][1])));
      // US-77: potassium advice is not given to failing kidneys. No other card may come or go with a value.
      const without = metric === 'creatinine' ? ['high-potassium'] : [];
      expect(layoutOrder(answer.layout, without), `${metric} ${value}`).toEqual(without.length ? layoutOrder(read(normal).layout, without) : base);
    }
  });
});
