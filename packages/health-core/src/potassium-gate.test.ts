// US-07 AC39 (Dr Brad's rule, 2026-12-31): no potassium advice when the newest saved potassium is 5.5 mmol/L or more.
import { describe, expect, it } from 'vitest';
import { rawDose, type ApiMedication } from './mappings';
import { buildChatContextJson, buildRecordChatContextJson, chatContextOf } from './chat-context';
import { chatContextForServer } from './chat-payload';
import { computePlan, derivePlanInputs } from './plan';
import { recordPlanWithKidney } from './record-plan';
import { projectFormInputs } from './record-draft';
import { highPotassiumOf } from './plan-inputs';
import { createEmptyFile, createLabValue, createMeasurement, type FileLabValue, type RoadmapFile } from './roadmap-file';
import { runRoadmap } from './run-roadmap';
import { drinkWarningApplies } from './supplement-list';

const NOW = new Date('2026-09-01T12:00:00.000Z');
const at = (day: string) => ({ recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z` });
const potassium = (value: number, day = '2026-08-01', extra: Partial<FileLabValue> = {}) =>
  createLabValue({ id: `k${value}${day}`, metricName: 'Potassium', value, unit: 'mmol/L', status: 'active', ...at(day), ...extra });

// Blood pressure 150/95 and an eGFR of 90 open all four pieces of advice.
function fileWith(...rows: FileLabValue[]): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'k_gate', now: NOW.toISOString() });
  Object.assign(file.profile, { sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  file.measurements = ([['systolic_bp', 150], ['diastolic_bp', 95]] as const).map(([metricType, value]) =>
    createMeasurement({ id: metricType, metricType, value, status: 'active', ...at('2026-08-01') }));
  file.labValues = [createLabValue({ id: 'egfr', metricName: 'egfr', value: 90, unit: 'mL/min/1.73m²', status: 'active', ...at('2026-08-01') }), ...rows];
  return file;
}

function advice(file: RoadmapFile) {
  const cards = computePlan(file, NOW).results.suggestions;
  const record = recordPlanWithKidney(file, NOW, {}, derivePlanInputs(file, rawDose, NOW))!;
  return {
    foods: cards.some((c) => c.id === 'high-potassium'),
    saltSubstitute: /potassium-enriched salt/i.test(cards.find((c) => c.id === 'low-salt')!.description ?? ''),
    pressureCard: cards.some((c) => c.id !== 'high-potassium' && /Increase potassium-rich foods/.test(c.description ?? '')),
    recordFoods: record.plan.suggestions.some((c) => c.id === 'high-potassium'),
    drink: !drinkWarningApplies({ ...record, potassiumMedicine: false }),
  };
}
const all = (shown: boolean) => ({ foods: shown, saltSubstitute: shown, pressureCard: shown, recordFoods: shown, drink: shown });

describe('US-07 AC39: the newest saved potassium', () => {
  it.each([
    ['none saved', [], true],
    ['5.4', [potassium(5.4)], true],
    ['5.5', [potassium(5.5)], false],
    ['6.1 in mEq/L', [potassium(6.1, undefined, { unit: 'mEq/L' })], false],
    ['printed "> 6"', [potassium(6, undefined, { comparator: '>' })], false],
    ['printed "< 5.5"', [potassium(5.5, undefined, { comparator: '<' })], true],
    ['an old 5.9, now 4.4', [potassium(5.9, '2026-01-01'), potassium(4.4)], true],
    ['an old 4.4, now 5.9', [potassium(4.4, '2026-01-01'), potassium(5.9)], false],
    ['a 5.9 entered in error', [potassium(4.4, '2026-01-01'), potassium(5.9, undefined, { status: 'entered-in-error' })], true],
    ['"Potassium, serum" 5.8', [potassium(5.8, undefined, { metricName: 'Potassium, serum' })], false],
    ['"Plasma potassium (K+)" 5.8', [potassium(5.8, undefined, { metricName: 'Plasma potassium (K+)' })], false],
    ['"Potassium Level" 5.8', [potassium(5.8, undefined, { metricName: 'Potassium Level' })], false],
    ['"Whole blood potassium" 5.8', [potassium(5.8, undefined, { metricName: 'Whole blood potassium' })], false],
    ['a urine potassium of 60', [potassium(60, undefined, { metricName: 'Urine potassium' })], true],
    ['a sodium of 140', [potassium(140, undefined, { metricName: 'Sodium' })], true],
  ] as const)('%s', (_name, rows, shown) => {
    expect(advice(fileWith(...rows))).toEqual(all(shown));
  });
});

describe('US-07 AC39: the website form and the chat read the same rule', () => {
  const file = fileWith(potassium(5.6));
  const rows = file.measurements.map((m) => ({ ...m, unit: '' }));
  const context = () => {
    const { inputs, unitSystem } = derivePlanInputs(file, rawDose, NOW);
    return chatContextOf(inputs, unitSystem, [] as ApiMedication[], [], rows);
  };
  const foods = (json: string | null) => /high-potassium|Increase potassium-rich/.test(json!);

  it('the form keeps it while a value is being typed', () => {
    const { planInputs } = projectFormInputs({ heightCm: 165, weightKg: 70 }, rows, null, NOW, highPotassiumOf(file.labValues));
    expect(planInputs.highPotassium).toBe(true);
  });

  it('the chat plan gives no potassium advice, and the potassium stays on the device', () => {
    expect(foods(buildChatContextJson({ ...context(), labEgfrOutdated: undefined, highPotassium: undefined }))).toBe(true);
    expect(foods(buildChatContextJson(context()))).toBe(false);
    const sent = chatContextForServer(context());
    expect(sent).not.toHaveProperty('labEgfrOutdated');
    const record = buildRecordChatContextJson(sent);
    expect(record).toBe(buildRecordChatContextJson({ ...sent, labEgfrOutdated: true }));
    expect(JSON.parse(record!).derivedValues.eGFR).toBe(sent.labEgfr);
    expect(JSON.parse(record!)).not.toHaveProperty('currentSuggestions');
    expect(sent).not.toHaveProperty('highPotassium');
  });

  it('a creatinine or a weight stated in the chat does not bring the advice back', () => {
    expect(foods(runRoadmap(context(), { values: [{ field: 'weightKg', value: 75, unit: 'kg' }] }, NOW).contextJson)).toBe(false);
    const run = runRoadmap(context(), { values: [{ field: 'creatinine', value: 70, unit: 'µmol/L' }] }, NOW);
    expect(run.applied).toContain('creatinine');
    expect(foods(run.contextJson)).toBe(false);
  });

  it('a stated sex that brings a newer creatinine into use does not bring the advice back', () => {
    const asked = (high: object) => {
      const { sex: _unset, ...told } = context();
      return runRoadmap({ ...told, ...high, creatinine: 70, labEgfr: 80, labEgfrDate: '2025-01-01', labEgfrOutdated: true,
        measurementHistory: { creatinine: [{ date: '2025-06-01', value: 70 }] } }, { sex: 'female' }, NOW).contextJson;
    };
    expect(foods(asked({ highPotassium: undefined }))).toBe(true);
    expect(foods(asked({}))).toBe(false);
  });
});
