// US-12 AC20 on the phone: a lab result printed as a limit ("< 2", "> 90") is
// saved with its symbol, and every string Swift receives says it as printed.
// The chart gets the bound as a number to plot hollow, and the card's trend
// leaves it out. Synthetic values. The report's rows are the shared upload's
// (health-core import-review), as its Save writes them.
import { describe, expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import { myData } from '../../packages/health-core/src/record-rows';
import { metricHistory } from './my-data-forms';
import { historyJson, screenJson } from './entry';
import { classifyImportValues, reportImportFile, type ImportFile } from '../../packages/health-core/src/import-review';
import { bulkAppendValues } from '../../packages/health-core/src/record-edits-bulk';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-10-21T08:00:00.000Z';

const extraction = {
  classification: 'lab_report', reportDate: '2026-10-01',
  values: [
    { metric: 'ldl', valueSI: 2, displayValue: 2, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high', comparator: '<' },
    { metric: 'hba1c', valueSI: 40, displayValue: 40, displayUnit: 'mmol/mol', displaySystem: 'si', confidence: 'high' },
  ],
  additionalValues: [
    { name: 'eGFR', value: 90, unit: 'mL/min/1.73m²', comparator: '>' },
    { name: 'CRP', value: 1.2, unit: 'mg/L' },
  ],
};

function edited(file: RoadmapFile, ...edits: Parameters<typeof applyEdit>[1][]): RoadmapFile {
  return edits.reduce((current, edit) => {
    const outcome = applyEdit(current, edit, NOW);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.file;
  }, file);
}

/** The ticked rows of report `x` on its day, as the shared upload builds them. */
const reportRows = (x: object, refs: string[], file: RoadmapFile) =>
  classifyImportValues([reportImportFile(x as ImportFile['result'], refs, '2026-10-01', NOW)], file, NOW).rows;

/** Report `x`'s ticked values saved as the shared upload's Save writes them. */
const imported = (file: RoadmapFile, x: object, refs: string[]) => bulkAppendValues(file, reportRows(x, refs, file), NOW).file;

/** A record the plan can be made for, with LDL typed on 1 Sept and the report's ticked values saved. */
function withReport(refs = ['v0', 'v1', 'a0', 'a1']): RoadmapFile {
  return imported(edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
    { kind: 'profile', sex: 'male', birthYear: 1966, birthMonth: 1, height: 180 },
    { kind: 'add', metric: 'ldl', value: 3.1, day: '2026-09-01' },
    { kind: 'add', metric: 'ldl', value: 2.9, day: '2026-09-15' }), extraction, refs);
}

describe('US-12 AC20 — lab limits on the phone', () => {
  it('the ticked rows carry the code, and only on a limit', () => {
    const rows = reportRows(extraction, ['v0', 'v1', 'a0', 'a1'], newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'));
    expect(rows.map((row) => row.comparator)).toEqual(['<', undefined, '>', undefined]);
    expect(rows.map((row) => 'comparator' in row)).toEqual([true, false, true, false]);
  });

  it('saving writes the limit to the record: the bound in value, the code beside it', () => {
    const file = withReport();
    // LDL and HbA1c are core lab rows (US-66 AC1), each with its own comparator or none.
    const ldl = file.labValues.find((row) => row.core && row.metricName === 'ldl' && row.recordedAt.startsWith('2026-10-01'));
    expect(ldl).toMatchObject({ value: 2, comparator: '<', source: 'lab_import', status: 'active' });
    const hba1c = file.labValues.find((row) => row.core && row.metricName === 'hba1c');
    expect(hba1c).toMatchObject({ value: 40 });
    expect(hba1c).not.toHaveProperty('comparator');
    expect(file.labValues.find((row) => row.metricName === 'eGFR')).toMatchObject({ value: 90, comparator: '>' });
    expect(file.labValues.find((row) => row.metricName === 'CRP')).not.toHaveProperty('comparator');
  });

  it('My data shows the latest LDL as "< 2.0", and its trend draws only the exact values', () => {
    const ldl = myData(withReport(), NOW).bloodTests.find((row) => row.metric === 'ldl')!;
    expect(ldl.latest).toMatchObject({ value: '< 2.0', day: '2026-10-01' });
    expect(ldl.trend).toEqual([3.1, 2.9]);
    // In US units the bound keeps the places that hold it exactly (health-core limitText).
    const us = edited(withReport(), { kind: 'units', unitSystem: 'conventional' });
    expect(myData(us, NOW).bloodTests.find((row) => row.metric === 'ldl')!.latest?.value).toBe('< 77.34');
  });

  it('the history row says the limit and carries its bound for the chart; the record profile adds no grading note (US-77)', () => {
    const history = metricHistory(withReport(), 'ldl', NOW);
    const [limit, ...exact] = history.rows;
    expect(limit).toMatchObject({ value: '< 2.0', bound: 2, current: true });
    expect(limit).not.toHaveProperty('note');
    expect(exact.map((row) => row.value)).toEqual(['2.9', '3.1']);
    for (const row of exact) {
      expect(row).not.toHaveProperty('bound');
      expect(row).not.toHaveProperty('note');
    }
    // What Swift decodes: the same row through the door.
    const door = JSON.parse(historyJson(JSON.stringify(withReport()), 'ldl', NOW, 'phone', '{}'));
    expect(door.rows[0]).toMatchObject({ value: '< 2.0', bound: 2 });
  });

  it('a limit the bound decides is used in the plan, so it carries no note', () => {
    const decided = { ...extraction, values: [{ ...extraction.values[0], valueSI: 1, displayValue: 1 }] };
    const file = imported(edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      { kind: 'profile', sex: 'male', birthYear: 1966, birthMonth: 1, height: 180 }), decided, ['v0']);
    const [row] = metricHistory(file, 'ldl', NOW).rows;
    expect(row).toMatchObject({ value: '< 1.0', bound: 1, current: true });
    expect(row).not.toHaveProperty('note');
  });

  it('the bound is in the unit the page shows', () => {
    const us = edited(withReport(), { kind: 'units', unitSystem: 'conventional' });
    const [limit] = metricHistory(us, 'ldl', NOW).rows;
    expect(limit.value).toBe('< 77.34');
    expect(limit.bound).toBeCloseTo(77.34, 6);
  });

  it('the plan tab\'s screen carries the same strings', () => {
    const screen = JSON.parse(screenJson(JSON.stringify(withReport()), NOW, 'phone', '{}'));
    expect(screen.myData.bloodTests.find((row: { metric: string }) => row.metric === 'ldl').latest.value).toBe('< 2.0');
  });
});

describe('US-25 AC62 chart numbers through historyJson', () => {
  it.each([
    ['si', 72.57, 0.5, 2.937],
    ['conventional', 72.57 * 2.20462, 0.5 * 38.67, 2.937 * 38.67],
  ] as const)('keeps exact values and limits in %s units', (system, weight, bound, exact) => {
    const file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      { kind: 'add', metric: 'weight', value: 72.57, day: '2026-09-01' },
      { kind: 'add', metric: 'ldl', value: 2.937, day: '2026-09-01' },
      { kind: 'add', metric: 'ldl', value: 0.5, day: '2026-09-02' });
    file.labValues.find(row => row.value === 0.5)!.comparator = '<';
    const rows = (metric: string): ReturnType<typeof metricHistory>['rows'] =>
      JSON.parse(historyJson(JSON.stringify(file), metric, NOW, 'phone', JSON.stringify({ [metric]: system }))).rows;
    const [limit, reading] = rows('ldl');
    expect(limit.bound).toBe(bound);
    expect(limit).not.toHaveProperty('number');
    expect(reading.number).toBe(exact);
    expect(reading).not.toHaveProperty('bound');
    expect(rows('weight')[0].number).toBe(weight);
    if (system === 'si') {
      expect(limit.value).toBe('< 0.5');
      expect(rows('weight')[0].value).toBe('72.6');
    }
  });

  it('sends both pressure halves unrounded, including a limit', () => {
    const file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      { kind: 'bloodPressure', systolic: 128.4, diastolic: 81.7, day: '2026-09-01' });
    file.measurements.find(row => row.metricType === 'diastolic_bp')!.comparator = '<';
    const [pair] = JSON.parse(historyJson(JSON.stringify(file), 'blood_pressure', NOW, 'phone')).rows;
    expect(pair).toMatchObject({ systolic: '128', systolicValue: 128.4, diastolicValue: 81.7, diastolicLimit: '< 81.7' });
  });
});
