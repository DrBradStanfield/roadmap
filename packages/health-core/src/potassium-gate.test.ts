// US-07 AC39 (Dr Brad's rule, 2026-12-31): no potassium advice when the newest saved potassium is 5.5 mmol/L or more.
import { getPlan } from './mcp-read-tools';
import { addCreatinine } from './record-plan.fixtures';
import { HBA1C_THRESHOLDS } from './units';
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

describe.each([
  ['exact', potassium(5.6)], ['limit', potassium(5, undefined, { comparator: '>=' })],
] as const)('US-07 AC39: the website form and the chat read the same rule (%s)', (_kind, row) => {
  const file = fileWith(row);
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
    const ordinary = derivePlanInputs(fileWith(), rawDose, NOW);
    expect(sent).toEqual(chatContextOf(ordinary.inputs, ordinary.unitSystem, [], [], rows));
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

describe('US-07 AC39: printed potassium limits', () => {
  it.each(['>', '>='] as const)('uses the lower bound for %s', comparator => {
    const file = fileWith(potassium(5, undefined, { comparator }));
    expect(advice(file)).toEqual(all(false));
    const exact = fileWith(potassium(5.5));
    expect(computePlan(file, NOW).results.suggestions).toEqual(computePlan(exact, NOW).results.suggestions);
    expect(advice(fileWith(potassium(4.9, undefined, { comparator })))).toEqual(all(true));
  });
});

function stageOne(file: RoadmapFile) {
  file.measurements[0]!.value = 135;
  file.measurements[1]!.value = 85;
  return computePlan(file, NOW).results.suggestions.find(c => c.id === 'bp-stage1')!;
}

it('US-07 keeps the stage 1 card and removes only the food phrase', () => {
  const unknown = fileWith();
  unknown.labValues = [];
  const card = stageOne(unknown);
  const phrase = ', increase potassium-rich foods';
  expect(card.reason).toContain(phrase);
  const shorter = { ...card, reason: card.reason!.replace(phrase, '') };
  expect(stageOne(fileWith(potassium(5.5)))).toEqual(shorter);
  const printed = fileWith(potassium(5, undefined, { comparator: '>' }));
  expect(stageOne(printed)).toEqual(shorter);
  const connector = getPlan(printed, NOW.toISOString());
  expect(connector.status).toBe('ok');
  expect(connector.text).not.toContain(phrase);
  expect(connector.text).not.toContain('"high-potassium"');
  const file = fileWith();
  file.labValues[0]!.value = 44;
  expect(stageOne(file)).toEqual(shorter);
  expect(stageOne(addCreatinine(file, 300, '>'))).toEqual(card);
  file.labValues[0]!.value = 45;
  expect(stageOne(file).reason).toEqual(card.reason);
});

it.each([
  ['<', 60, false], ['<', 45, false], ['<', 40, false], ['>', 60, true], ['>', 90, true],
] as const)('US-80 AC26 drink with eGFR %s %s', (comparator, value, shown) => {
  const file = fileWith();
  Object.assign(file.labValues[0]!, { comparator, value });
  expect(advice(file).drink).toBe(shown);
});

it('US-07 AC13 issue 1792 omits only the salt substitute sentence in the diabetes range', () => {
  const cards = (value: number) => {
    const file = fileWith();
    file.measurements.push(createMeasurement({ id: 'a1c', metricType: 'hba1c', value, status: 'active', ...at('2026-08-01') }));
    const plan = computePlan(file, NOW).results.suggestions;
    const { inputs, unitSystem } = derivePlanInputs(file, rawDose, NOW);
    const payload = chatContextForServer(chatContextOf(inputs, unitSystem, [], [], file.measurements));
    const description = plan.find(c => c.id === 'low-salt')!.description;
    const chat = JSON.parse(buildChatContextJson(payload)!);
    const connector = JSON.parse(getPlan(file, NOW.toISOString()).text);
    for (const suggestions of [chat.currentSuggestions, connector.suggestions]) {
      expect(suggestions).toContainEqual(expect.objectContaining({ id: 'low-salt', description }));
    }
    return plan;
  };
  const line = HBA1C_THRESHOLDS.diabetes;
  const salt = cards(line - 1).find(c => c.id === 'low-salt')!;
  const before = salt.description!.split(' A potassium-enriched salt substitute');
  expect(before).toHaveLength(2);
  for (const value of [line, line + 1]) {
    const plan = cards(value);
    expect(plan.find(c => c.id === 'low-salt')).toEqual({ ...salt, description: before[0] });
    expect(plan.some(c => c.id === 'high-potassium')).toBe(true);
  }
});

it.each([['>=', HBA1C_THRESHOLDS.diabetes, false], ['<', HBA1C_THRESHOLDS.diabetes + 5, false], ['<', HBA1C_THRESHOLDS.prediabetes, true]] as const)(
  'US-07 AC13 a printed HbA1c limit %s %s: the salt substitute sentence shows only when the plan grades it below the diabetes range', (comparator, value, shown) => {
    const file = fileWith();
    file.measurements.push(createMeasurement({ id: 'a1c', metricType: 'hba1c', value, comparator, status: 'active', ...at('2026-08-01') }));
    expect(computePlan(file, NOW).results.suggestions.find(c => c.id === 'low-salt')!.description!.includes('salt substitute')).toBe(shown);
  });
