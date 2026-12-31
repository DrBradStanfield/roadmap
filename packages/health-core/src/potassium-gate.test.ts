// US-07 AC39 (Dr Brad's rule, 2026-12-31): no potassium advice when the newest saved potassium is 5.5 mmol/L or more.
import { describe, expect, it } from 'vitest';
import { rawDose, type ApiMedication } from './mappings';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { chatContextForServer } from './chat-payload';
import { computePlan, derivePlanInputs } from './plan';
import { recordPlanWithKidney } from './record-plan';
import { projectFormInputs } from './record-draft';
import { highPotassiumOf } from './plan-inputs';
import { createEmptyFile, createLabValue, createMeasurement, type FileLabValue, type RoadmapFile } from './roadmap-file';
import { runRoadmap } from './run-roadmap';
import { drinkWarningApplies } from './supplement-list';

const NOW = new Date(2026, 8, 1, 12);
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
    expect(foods(buildChatContextJson(chatContextForServer(context())))).toBe(false);
    expect(chatContextForServer(context())).not.toHaveProperty('highPotassium');
  });

  it('a high potassium does not hide a low kidney result on the person\'s own key (AC7)', () => {
    const { inputs, unitSystem } = derivePlanInputs(file, rawDose, NOW);
    const own = (labEgfr: number) => buildChatContextJson(chatContextOf({ ...inputs, labEgfr, labEgfrDate: '2026-01-01' }, unitSystem, [], [], rows))!;
    expect(inputs.highPotassium).toBe(true);
    expect(own(20)).toContain('Your kidney result is low');
    expect(own(80)).not.toContain('Your kidney result is low');
    expect(foods(own(80))).toBe(false);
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

describe('US-07 AC39 and US-77 AC15: full plan and separate record alerts', () => {
  const warnings = (file: RoadmapFile) => {
    const record = recordPlanWithKidney(file, NOW, {}, derivePlanInputs(file, rawDose, NOW))!;
    expect(record.plan.suggestions.filter(c => c.id === 'potassium-alert' || c.id === 'egfr-low')).toEqual([]);
    return computePlan(file, NOW).results.suggestions.filter(c => c.id === 'potassium-alert');
  };

  it.each([
    [potassium(20), '20', true],
    [potassium(6), '6', false],
    [potassium(6.4), '6.4', false],
    [potassium(6, undefined, { comparator: '>' }), '> 6', false],
    [potassium(6.5, undefined, { unit: 'mEq/L' }), '6.5', true],
    [potassium(7, '2026-06-02', { comparator: '>' }), '> 7', true],
  ] as const)('US-07 urgent result %s', (row, shown, severe) => {
    expect(warnings(fileWith(row))).toMatchObject([{
      priority: 'urgent', title: severe ? 'Your potassium is very high' : 'Your potassium is high',
      description: `Your saved result is ${shown} mmol/L. ` + (severe
        ? "A potassium of 6.5 or more can affect the heart's rhythm. If this result is new, go to an emergency department now, even if you feel well. A blood sample can read high by mistake, so doctors usually repeat it at once."
        : 'If this result is new, call your doctor today. A repeat test is usually done within a day. If you feel unwell, have chest pain, a fluttering or irregular heartbeat or muscle weakness, go to an emergency department now.'),
      references: [{ url: expect.stringContaining('guidelines.ukkidney.org') }],
    }]);
  });

  it.each([
    [potassium(7, '2026-09-04')], [potassium(7, '2026-06-31')],
    [potassium(5.5)], [potassium(5.9)], [potassium(7, '2026-06-01')],
    [potassium(7, '2026-07-01'), potassium(4)],
    [potassium(7, undefined, { comparator: '<' })],
    [potassium(7, undefined, { status: 'entered-in-error' })],
    [potassium(7, undefined, { unit: 'mg/L' })],
  ])('US-07 no warning for %s', (...rows) => expect(warnings(fileWith(...rows))).toEqual([]));

  it('US-07 a server still on yesterday warns for a result saved this morning in New Zealand', () => {
    const cards = computePlan(fileWith(potassium(6.8, '2027-01-01')), new Date('2026-12-31T20:05:00Z')).results.suggestions;
    expect(cards.map(c => c.id)).toContain('potassium-alert');
  });

  it('US-07 a printed "≥ 5" hides the advice as "> 5" does', () => {
    expect(derivePlanInputs(fileWith(potassium(5, undefined, { comparator: '>=' })), rawDose, NOW).inputs.highPotassium).toBe(true);
  });

  it('US-07 the selected row stays available for cards and out of chat and plan inputs', () => {
    const file = fileWith(potassium(7, '2026-07-01'), potassium(6.1));
    const derived = derivePlanInputs(file, rawDose, NOW);
    expect(derived.potassium).toMatchObject({ value: 6.1, recordedAt: at('2026-08-01').recordedAt });
    expect(chatContextOf(derived.inputs, derived.unitSystem, [], [], [])).not.toHaveProperty('potassium');
    const plan = computePlan(file, NOW);
    expect(plan).not.toHaveProperty('potassium');
    expect(plan.inputs).not.toHaveProperty('potassium');
  });

  it.each([4.9, 5, 5.4])('US-07 printed > %s', value => {
    expect(advice(fileWith(potassium(value, undefined, { comparator: '>' })))).toEqual(all(value < 5));
  });

  it.each([4, 5.5])('US-07 stage 1 reason at %s', value => {
    const file = fileWith(potassium(value));
    file.measurements = file.measurements.map(m => ({ ...m, value: m.metricType === 'systolic_bp' ? 135 : 85 }));
    const reason = computePlan(file, NOW).results.suggestions.find(c => c.id === 'bp-stage1')!.reason!;
    expect(reason.includes('increase potassium-rich foods')).toBe(value < 5.5);
  });
});

describe('US-07 AC7 and US-77 AC15: kidney result', () => {
  function kidney(file: RoadmapFile) {
    const record = recordPlanWithKidney(file, NOW, {}, derivePlanInputs(file, rawDose, NOW))!;
    expect(record.plan.suggestions.some(c => c.id === 'egfr-low')).toBe(false);
    return computePlan(file, NOW).results.suggestions.find(c => c.id === 'egfr-low');
  }

  it.each([14, 15, 29, 30])('US-07 lab eGFR %s', value => {
    const file = fileWith();
    file.labValues[0].value = value;
    const card = kidney(file);
    if (value === 30) return expect(card).toBeUndefined();
    expect(card).toMatchObject({
      title: 'Your kidney result is low',
      description: (value < 15 ? 'A result this low needs medical care soon. If this result is new, call your doctor today. ' : '')
        + `Your saved eGFR is ${value}. Kidney guidelines suggest seeing a kidney specialist when it is below 30. If you don't already see one, ask your doctor. Some medicine doses also need to change at this level, so check yours with your doctor or pharmacist.`,
      references: [{ url: expect.stringContaining('kdigo.org') }],
    });
  });

  it('US-07 excludes an erroneous eGFR and a creatinine printed as a limit', () => {
    const file = fileWith();
    Object.assign(file.labValues[0], { value: 10, status: 'entered-in-error' });
    file.measurements.push(createMeasurement({ id: 'cr', metricType: 'creatinine', value: 600, comparator: '>', status: 'active', ...at('2026-08-02') }));
    expect(kidney(file)).toBeUndefined();
  });

  it('US-07 a newer trusted creatinine only', () => {
    const file = fileWith();
    file.measurements.push(createMeasurement({ id: 'cr', metricType: 'creatinine', value: 600, status: 'active', ...at('2026-08-02') }));
    expect(kidney(file)?.description).toMatch(/^A result this low/);
    delete file.profile.sex;
    expect(kidney(file)).toBeUndefined();
  });

  it('US-07 compares the printed limit, never a representative', () => {
    const file = fileWith();
    Object.assign(file.labValues[0], { value: 35, comparator: '<' });
    expect(kidney(file)).toBeUndefined();
    file.labValues[0].value = 15;
    expect(kidney(file)?.description).toContain('call your doctor today. Your saved eGFR is < 15.');
  });
});

it('US-07 AC39 salt and food reasons', () => {
  const cards = computePlan(fileWith(), NOW).results.suggestions;
  expect(cards.find(c => c.id === 'low-salt')?.reason).toContain('45 or more and a potassium below 5.5 mmol/L');
  expect(cards.find(c => c.id === 'high-potassium')?.reason).toContain('(eGFR ≥45) and potassium is below 5.5 mmol/L');
});

it('US-77 AC12 question and both guides', async () => {
  const { QUESTION_CARDS } = await import('./library/question-cards');
  const { BLOOD_PRESSURE_PAGE, KIDNEY_PAGE } = await import('./library/metabolic');
  for (const text of [QUESTION_CARDS, BLOOD_PRESSURE_PAGE, KIDNEY_PAGE]) {
    expect(JSON.stringify(text)).toContain('eGFR of 45 or more and a potassium below 5.5 mmol/L');
  }
});

describe('US-07 AC7/AC39: kidney and potassium exclusions', () => {
  it.each([['20.1', potassium(20.1)], ['> 20', potassium(20, undefined, { comparator: '>' })]])('a newest value of %s still hides advice and never revives an older warning', (_name, newest) => {
    const file = fileWith(potassium(7, '2026-07-01'), newest);
    expect(advice(file)).toEqual(all(false));
    expect(computePlan(file, NOW).results.suggestions.some(c => c.id === 'potassium-alert')).toBe(false);
  });

  it('a newer creatinine without sex outdates the lab result', () => {
    const file = fileWith();
    delete file.profile.sex;
    file.labValues[0].value = 20;
    file.measurements.push(createMeasurement({ id: 'cr', metricType: 'creatinine', value: 100, ...at('2026-08-02') }));
    const plan = computePlan(file, NOW);
    expect(plan.inputs.labEgfrOutdated).toBe(true);
    expect(plan.results.suggestions.some(c => c.id === 'egfr-low')).toBe(false);
  });

  it.each([undefined, 44, 45])('stage 1 reason with eGFR %s', value => {
    const file = fileWith();
    if (value === undefined) file.labValues = [];
    else file.labValues[0].value = value;
    file.measurements[0].value = 135;
    file.measurements[1].value = 85;
    const reason = computePlan(file, NOW).results.suggestions.find(c => c.id === 'bp-stage1')!.reason!;
    expect(reason.includes(', increase potassium-rich foods')).toBe(value !== 44);
  });
});
