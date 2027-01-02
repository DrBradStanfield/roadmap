// US-07 AC39a: the lab facts are read once, joined in one step and never written out. Synthetic data only.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { chatContextForServer } from './chat-payload';
import { rawDose, type ApiMeasurement } from './mappings';
import { getPlan } from './mcp-read-tools';
import { computePlan, renderJson, type Plan } from './plan';
import { derivePlanInputs, labFactsOf, withLabFacts, type PlanInputs } from './plan-inputs';
import { projectFormInputs, projectRecordDraft } from './record-draft';
import { createEmptyFile, createLabValue, createMeasurement, type FileLabValue, type RoadmapFile } from './roadmap-file';
import type { HealthInputs } from './types';

const NOW = new Date('2026-09-01T12:00:00.000Z');
const row = (metricName: string, unit: string) => (value: number, day: string, extra: Partial<FileLabValue> = {}) =>
  createLabValue({ id: `${metricName}${value}${day}`, metricName, value, unit, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, ...extra });
const egfr = row('eGFR', 'mL/min/1.73m²');
const potassium = row('Potassium', 'mmol/L');

function fileWith(...labValues: FileLabValue[]): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'facts', now: NOW.toISOString() });
  Object.assign(file.profile, { sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  const at = '2026-08-01T00:00:00.000Z';
  file.measurements = [createMeasurement({ id: 'w', metricType: 'weight', value: 70, recordedAt: at, createdAt: at })];
  file.labValues = labValues;
  return file;
}

describe('US-07 AC39a: what a lab fact says', () => {
  it.each([
    ['no row', [], null],
    ['a number', [egfr(88, '2026-08-01')], { day: '2026-08-01', value: 88 }],
    ['a limit', [egfr(60, '2026-08-01', { comparator: '>' })], { day: '2026-08-01', limit: '>', bound: 60 }],
    ['a value out of range', [egfr(0.5, '2026-08-01')], { day: '2026-08-01', refused: true }],
    ['another unit', [egfr(88, '2026-08-01', { unit: 'mmol/L' })], { day: '2026-08-01', refused: true }],
    ['a limit that does not decide, newer than a number', [egfr(88, '2026-07-01'), egfr(30, '2026-08-01', { comparator: '>' })], { day: '2026-08-01', limit: '>', bound: 30 }],
    ['an older usable row hides a newer refused one', [egfr(88, '2026-07-01'), egfr(250, '2026-08-01')], { day: '2026-07-01', value: 88 }],
    ['the newest of two refused rows', [egfr(0.5, '2026-07-01'), egfr(250, '2026-08-01')], { day: '2026-08-01', refused: true }],
    ['two on one day: the one saved last', [egfr(88, '2026-08-01', { createdAt: '2026-08-02T00:00:00.000Z' }), egfr(44, '2026-08-01')], { day: '2026-08-01', value: 88 }],
    ['a refused row entered in error', [egfr(250, '2026-08-01', { status: 'entered-in-error' })], null],
  ] as const)('eGFR, %s', (_name, rows, fact) => {
    expect(labFactsOf(rows)).toEqual({ egfr: fact, potassium: null });
  });

  it.each([
    ['a number', [potassium(4.9, '2026-08-01')], { day: '2026-08-01', value: 4.9 }],
    ['a limit', [potassium(5, '2026-08-01', { comparator: '<' })], { day: '2026-08-01', limit: '<', bound: 5 }],
    ['another unit', [potassium(5.9, '2026-08-01', { unit: 'mg/dL' })], { day: '2026-08-01', refused: true }],
    ['an older usable row hides a newer refused one', [potassium(5.9, '2026-07-01'), potassium(4.1, '2026-08-01', { unit: 'mg/dL' })], { day: '2026-07-01', value: 5.9 }],
    ['urine', [potassium(60, '2026-08-01', { metricName: 'Urine potassium' })], null],
  ] as const)('potassium, %s', (_name, rows, fact) => {
    expect(labFactsOf(rows)).toEqual({ egfr: null, potassium: fact });
  });
});

describe('US-07 AC39a: a saved record and a draft join the facts in one step', () => {
  const file = fileWith(egfr(40, '2026-08-01'), potassium(5.87, '2026-08-03'));
  const both = { labEgfr: 40, labEgfrDate: '2026-08-01', highPotassium: true };

  it('the draft and the form keep both facts while another value is typed', () => {
    const saved = derivePlanInputs(file, rawDose, NOW);
    expect(saved.inputs).toMatchObject(both);
    expect(projectRecordDraft(file, saved, NOW, { inputs: { heightCm: 1 } }).derived).toMatchObject({ inputs: { heightCm: 1, ...both }, labFacts: saved.labFacts });
    expect(projectFormInputs({ heightCm: 1 }, saved.currentRows, labFactsOf(file.labValues), NOW).planInputs).toMatchObject(both);
  });

  it('joined twice, high and then normal, the potassium mark goes', () => {
    const join = (value: number, inputs: Partial<HealthInputs>) => withLabFacts(inputs, null, labFactsOf([potassium(value, '2026-08-03')]), NOW);
    const high = join(5.87, { heightCm: 165 });
    expect(high).toHaveProperty('highPotassium', true);
    expect(join(4.9, high)).toEqual({ heightCm: 165 });
  });

  it('a draft that skips the step does not compile', () => {
    type Draft<Inputs> = Omit<PlanInputs, 'inputs'> & { inputs: Inputs };
    const typed = { ...derivePlanInputs(file, rawDose, NOW).inputs, creatinine: 80 };
    expectTypeOf<Draft<ReturnType<typeof withLabFacts>>>().toMatchTypeOf<PlanInputs>();
    expectTypeOf<Draft<Partial<HealthInputs>>>().not.toMatchTypeOf<PlanInputs>();
    expectTypeOf<Draft<typeof typed>>().not.toMatchTypeOf<PlanInputs>();
  });
});

describe('US-07 AC39a: the facts are never written out', () => {
  const file = fileWith(egfr(40, '2026-08-01'), potassium(5.87, '2026-08-03'));

  it('not in the plan, the command line or the connector', () => {
    expect(computePlan(file, NOW).inputs.highPotassium).toBe(true);
    for (const text of [JSON.stringify(computePlan(file, NOW)), renderJson(computePlan(file, NOW)), JSON.stringify(getPlan(file, NOW.toISOString()))]) {
      expect(text).not.toContain('labFacts');
    }
    expectTypeOf<Omit<Plan, 'labFacts'> & Pick<PlanInputs, 'labFacts'>>().not.toMatchTypeOf<Plan>();
  });

  it('not in a chat: an own key keeps the mark, the server does not get it, and neither gets the potassium or its day', () => {
    const { inputs, unitSystem } = derivePlanInputs(file, rawDose, NOW);
    expectTypeOf<PlanInputs>().not.toMatchTypeOf<Parameters<typeof chatContextOf>[0]>();
    expectTypeOf<PlanInputs['inputs'] & Pick<PlanInputs, 'labFacts'>>().not.toMatchTypeOf<Parameters<typeof chatContextOf>[0]>();
    const context = chatContextOf(inputs, unitSystem, [], [], file.measurements as ApiMeasurement[]);
    expect(context).toMatchObject({ highPotassium: true, labEgfr: 40 });
    const sent = chatContextForServer(context);
    expect(sent).toMatchObject({ labEgfr: 40 });
    expect(sent).not.toHaveProperty('highPotassium');
    for (const text of [JSON.stringify(context), JSON.stringify(sent), buildChatContextJson(context)]) expect(text).not.toMatch(/labFacts|5\.87|2026-08-03/);
  });
});
