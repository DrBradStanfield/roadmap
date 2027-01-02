// US-07 AC7 (Dr Brad, 2027-01-02): a newest creatinine above its range marks an older lab eGFR as outdated. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { chatContextForServer } from './chat-payload';
import { STAGE1_POTASSIUM } from './evidence-flags';
import { rawDose, type ApiMeasurement } from './mappings';
import { computePlan, derivePlanInputs } from './plan';
import { recordPlanWithKidney } from './record-plan';
import { createEmptyFile, createLabValue, createMeasurement, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { runRoadmap } from './run-roadmap';
import { drinkWarningApplies } from './supplement-list';

const NOW = new Date('2026-09-01T12:00:00.000Z');
const at = (day: string) => ({ recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z` });
const creatinine = (value: number, day: string, extra: Partial<FileMeasurement> = {}) =>
  createMeasurement({ id: `c${value}${day}`, metricType: 'creatinine', value, status: 'active', ...at(day), ...extra });

function fileWith(labEgfr: number | null, rows: FileMeasurement[], systolic = 150): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'refused', now: NOW.toISOString() });
  Object.assign(file.profile, { sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  file.measurements = [...([['systolic_bp', systolic], ['diastolic_bp', 79]] as const).map(([metricType, value]) =>
    createMeasurement({ id: metricType, metricType, value, status: 'active', ...at('2026-08-01') })), ...rows];
  file.labValues = labEgfr === null ? [] : [createLabValue({ id: 'egfr', metricName: 'egfr', value: labEgfr, unit: 'mL/min/1.73m²', status: 'active', ...at('2026-08-01') })];
  return file;
}

function answer(file: RoadmapFile) {
  const plan = computePlan(file, NOW);
  const record = recordPlanWithKidney(file, NOW, {}, derivePlanInputs(file, rawDose, NOW))!;
  const foods = plan.results.suggestions.some((c) => c.id === 'high-potassium');
  expect(record.plan.suggestions.some((c) => c.id === 'high-potassium')).toBe(foods);
  return { eGFR: plan.results.eGFR, outdated: plan.inputs.labEgfrOutdated === true, foods };
}

describe('US-07 AC7: a creatinine too high to be real', () => {
  it.each([
    ['newer than the lab eGFR', [creatinine(3000, '2026-08-20')], { eGFR: 90, outdated: true, foods: false }],
    ['just above the range', [creatinine(2651, '2026-08-20')], { eGFR: 90, outdated: true, foods: false }],
    ['the newest of several', [creatinine(70, '2026-08-10'), creatinine(3000, '2026-08-20'), creatinine(4000, '2026-08-25')], { eGFR: 90, outdated: true, foods: false }],
    ['older than the lab eGFR', [creatinine(3000, '2026-07-20')], { eGFR: 90, outdated: false, foods: true }],
    ['on the same day', [creatinine(3000, '2026-08-01')], { eGFR: 90, outdated: false, foods: true }],
    ['followed by a good one', [creatinine(3000, '2026-08-20'), creatinine(70, '2026-08-25')], { eGFR: 87, outdated: false, foods: true }],
    ['entered in error', [creatinine(3000, '2026-08-20', { status: 'entered-in-error' })], { eGFR: 90, outdated: false, foods: true }],
    ['at the top of the range, which the plan reads', [creatinine(2650, '2026-08-20')], { eGFR: 1, outdated: false, foods: false }],
    ['not that: one below the range', [creatinine(5, '2026-08-20')], { eGFR: 90, outdated: false, foods: true }],
  ] as const)('%s', (_name, rows, expected) => {
    expect(answer(fileWith(90, [...rows]))).toEqual(expected);
  });

  it('with no lab eGFR there is nothing to mark', () => {
    expect(answer(fileWith(null, [creatinine(3000, '2026-08-20')]))).toEqual({ eGFR: undefined, outdated: false, foods: false });
  });

  it('the drink row keeps the rule for an outdated eGFR: shown at 90, hidden at 30 (US-80 AC26)', () => {
    const hidden = (egfr: number) => {
      const file = fileWith(egfr, [creatinine(3000, '2026-08-20')]);
      return drinkWarningApplies({ ...recordPlanWithKidney(file, NOW, {}, derivePlanInputs(file, rawDose, NOW))!, potassiumMedicine: false });
    };
    expect([hidden(90), hidden(30)]).toEqual([false, true]);
  });

  it('the stage 1 reason still leaves potassium out at a lab eGFR of 30 (US-07 AC39)', () => {
    const reason = (rows: FileMeasurement[], sexKnown = true) => {
      const file = fileWith(30, rows, 135);
      if (!sexKnown) delete file.profile.sex;
      return computePlan(file, NOW).results.suggestions.find((c) => c.id === 'bp-stage1')!.reason;
    };
    expect(reason([])).not.toContain(STAGE1_POTASSIUM);
    expect(reason([creatinine(3000, '2026-08-20')])).not.toContain(STAGE1_POTASSIUM);
    expect(reason([creatinine(80, '2026-08-20')], false)).toContain(STAGE1_POTASSIUM);
    for (const bound of [300, 3000]) expect(reason([creatinine(bound, '2026-08-20', { comparator: '>' })])).toContain(STAGE1_POTASSIUM);
  });

  it('the chat reads the same mark, and a good creatinine stated later clears it', () => {
    const file = fileWith(90, [creatinine(3000, '2026-08-20')]);
    const { inputs, unitSystem } = derivePlanInputs(file, rawDose, NOW);
    const context = chatContextOf(inputs, unitSystem, [], [], file.measurements as ApiMeasurement[]);
    const foods = (json: string | null) => JSON.parse(json!).currentSuggestions.some((c: { id: string }) => c.id === 'high-potassium');
    expect(foods(buildChatContextJson(context))).toBe(false);
    const sent = chatContextForServer(context);
    expect(sent).toMatchObject({ labEgfr: 90, labEgfrOutdated: true, creatinine: 3000 });
    expect(foods(runRoadmap(sent, { sex: 'female' }, NOW).contextJson)).toBe(false);
    expect(foods(runRoadmap(sent, { values: [{ field: 'creatinine', value: 70, unit: 'µmol/L' }] }, NOW).contextJson)).toBe(true);
  });
});
