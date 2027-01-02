// US-36 AC4a: file_results asks about an HbA1c or creatinine under 20 in its SI
// unit, the band run_roadmap already refuses (US-15 AC33), instead of filing it high.
import { describe, expect, it } from 'vitest';
import { fileResultsBundle } from './mcp-import-file-results';
import { latestDayOnEarth } from './merge';
import { createEmptyFile } from './roadmap-file';
import { runRoadmap } from './run-roadmap';
import { UNIT_SWAP_FLOORS, unitSwapQuestion } from './units-reported';
import { fromCanonicalValue, UNIT_DEFS, type MetricType } from './units';

const NOW = '2026-12-02T09:00:00Z';
const AGENT = { now: NOW, latestDay: latestDayOnEarth(NOW) };

function firstValue(metric: string, printedName: string, value: number, unit: string) {
  const bundle = fileResultsBundle(
    { sourceFileName: 'labs.pdf', classification: 'lab_report', collectedOn: '2026-12-01', values: [{ metric, printedName, value, unit }] },
    createEmptyFile({ deviceId: 't', now: NOW }),
    AGENT,
  );
  if ('refusal' in bundle) throw new Error(bundle.refusal);
  const result = bundle.files[0].result!;
  expect(result.unrecognized).toEqual([]);
  return result.values[0];
}

const PRINTED: Partial<Record<MetricType, string>> = { hba1c: 'HbA1c', creatinine: 'Creatinine', ldl: 'LDL Cholesterol' };

// metric, run_roadmap field, value, printed unit, asked about?
const ROWS: Array<[MetricType, string, number, string, boolean]> = [
  ['hba1c', 'hba1c', 10.2, 'mmol/mol', true], // a 10.2 % reading under the SI label
  ['hba1c', 'hba1c', 9, 'mmol/mol', true], // the range floor
  ['hba1c', 'hba1c', 19.9, 'mmol/mol', true],
  ['hba1c', 'hba1c', 20, 'mmol/mol', false],
  ['hba1c', 'hba1c', 48, 'mmol/mol', false],
  ['hba1c', 'hba1c', 10.2, '%', false], // the band is for the SI unit only
  ['hba1c', 'hba1c', 3.9, '%', false],
  ['creatinine', 'creatinine', 12, 'µmol/L', true], // a 12 mg/dL reading under the SI label
  ['creatinine', 'creatinine', 12, 'umol/L', true],
  ['creatinine', 'creatinine', 12, 'micromol/L', true],
  ['creatinine', 'creatinine', 19.9, 'µmol/L', true],
  ['creatinine', 'creatinine', 20, 'µmol/L', false],
  ['creatinine', 'creatinine', 80, 'µmol/L', false],
  ['creatinine', 'creatinine', 1.1, 'mg/dL', false],
  ['ldl', 'ldlC', 3.4, 'mg/dL', true], // US-36 AC4's floor, unchanged
  ['ldl', 'ldlC', 130, 'mg/dL', false],
];

describe('US-36 AC4a: file_results asks about an HbA1c or creatinine under 20 in its SI unit', () => {
  it.each(ROWS)('%s (run_roadmap field %s) %s %s: file_results and run_roadmap agree on asking', (metric, field, value, unit, asked) => {
    const v = firstValue(metric, PRINTED[metric]!, value, unit);
    expect(v.confidence).toBe(asked ? 'low' : 'high');
    expect(v.question !== undefined).toBe(asked);
    const run = runRoadmap({ unitSystem: 'si' }, { values: [{ field, value, unit }] }, new Date(NOW));
    const unitReason = run.rejected.some((r) => r.field === field && /ask the user which unit/.test(r.reason));
    expect(unitReason).toBe(asked);
  });

  it('names the other unit in the question, and keeps the floor question as it was', () => {
    expect(firstValue('hba1c', 'HbA1c', 10.2, 'mmol/mol').question)
      .toBe('10.2 mmol/mol is below any usual result in mmol/mol; was the printed unit %?');
    expect(firstValue('creatinine', 'Creatinine', 12, 'µmol/L').question)
      .toBe('12 µmol/L is below any usual result in µmol/L; was the printed unit mg/dL?');
    expect(firstValue('ldl', 'LDL Cholesterol', 3.4, 'mg/dL').question)
      .toBe('3.4 mg/dL is 0.09 mmol/L, below any usual result; was the printed unit mmol/L?');
  });
});

describe('US-03 AC7 typed unit questions', () => {
  it.each(Object.keys(UNIT_SWAP_FLOORS) as MetricType[])('%s asks below its floor in mg/dL only', metric => {
    const floor = UNIT_SWAP_FLOORS[metric]!;
    const below = fromCanonicalValue(metric, floor / 2, 'conventional');
    expect(unitSwapQuestion(metric, below, 'mg/dL')).toContain(`was the printed unit ${UNIT_DEFS[metric].label.si}?`);
    expect(unitSwapQuestion(metric, floor / 2, UNIT_DEFS[metric].label.si)).toBeNull();
    expect(unitSwapQuestion(metric, fromCanonicalValue(metric, floor * 2, 'conventional'), 'mg/dL')).toBeNull();
  });

  it('leaves the boundary and the file-only questions alone', () => {
    expect(unitSwapQuestion('lpa', 0.2, 'mg/dL')).toBeNull();
    expect(unitSwapQuestion('lpa', 0.1, 'mg/L')).toBeNull();
    expect(unitSwapQuestion('creatinine', 12, 'µmol/L')).toBeNull();
  });
});
