/**
 * US-02 AC8 (Brad 2026-10-30): an inverted same-day pair is no blood pressure
 * in the plan. US-07 AC30 (Brad 2026-12-04): the plan's blood pressure is the
 * newest complete reading, both halves from one day; halves from different
 * days are never combined.
 *
 * Adversary N1: Monday 150/100, then a single systolic 98 on Tuesday. The
 * value-only guard compared 98 with 100, dropped both, and get-plan called
 * the readings "out of range". Now Tuesday's lone half is no reading at all.
 */
import { describe, it, expect } from 'vitest';
import { createEmptyFile, createMeasurement } from './roadmap-file';
import { computePlan, currentValues, PRESSURE_EXCLUDED } from './plan';
import { buildChatContextJson } from './chat-context';
import { runRoadmap } from './run-roadmap';
import { PRESSURE_ORDER, validateHealthInputs } from './validation';
import { localDay } from './merge';

const NOW = new Date('2026-10-30T12:00:00.000Z');
const BP_CARDS = ['bp-crisis', 'bp-stage2', 'bp-stage1'];

function fileWith(rows: Array<{ metricType: string; value: number; day: string }>) {
  const file = createEmptyFile({ deviceId: 'pressure_pair', now: NOW.toISOString() });
  Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  file.measurements = rows.map((r, i) => createMeasurement({
    id: `m${i}`, metricType: r.metricType, value: r.value,
    recordedAt: `${r.day}T08:00:00.000Z`, createdAt: `${r.day}T08:00:00.000Z`,
  }));
  return file;
}
const bpCards = (plan: ReturnType<typeof computePlan>) =>
  plan.results.suggestions.map((s) => s.id).filter((id) => BP_CARDS.includes(id));

describe('US-02 AC8: the plan judges a pair only within one day', () => {
  it('US-07 AC30 (N1): 150/100 on Monday, then systolic 98 on Tuesday: the plan uses Monday\'s 150/100, nothing is excluded', () => {
    const plan = computePlan(fileWith([
      { metricType: 'systolic_bp', value: 150, day: '2026-10-26' },
      { metricType: 'diastolic_bp', value: 100, day: '2026-10-26' },
      { metricType: 'systolic_bp', value: 98, day: '2026-10-27' },
    ]), NOW);
    expect(plan.inputs).toMatchObject({ systolicBp: 150, diastolicBp: 100 });
    expect(plan.excluded).toEqual([]);
    expect(bpCards(plan)).toEqual(['bp-stage2']);
    expect(plan.currentRows.filter((r) => r.metricType.endsWith('_bp')).map((r) => r.id).sort()).toEqual(['m0', 'm1']);
    expect(currentValues(plan).filter((v) => v.excluded)).toEqual([]);
  });

  it('US-07 AC30: halves from different days never combine: no blood pressure, the measure card, no BP row', () => {
    const plan = computePlan(fileWith([
      { metricType: 'systolic_bp', value: 150, day: '2026-10-26' },
      { metricType: 'diastolic_bp', value: 95, day: '2026-10-27' },
    ]), NOW);
    expect(plan.inputs.systolicBp).toBeUndefined();
    expect(plan.inputs.diastolicBp).toBeUndefined();
    expect(plan.excluded).toEqual([]);
    expect(plan.pressureOrder).toBeUndefined();
    expect(bpCards(plan)).toEqual([]);
    expect(plan.results.suggestions.find((s) => s.id === 'measure-bp')?.title).toBe('Measure your blood pressure');
    expect(currentValues(plan).filter((v) => v.metric.endsWith('_bp'))).toEqual([]);
  });

  it('US-07 AC30: the low-salt card and the BP goal read the newest complete reading, never a newer lone half', () => {
    const ids = (rows: Array<{ metricType: string; value: number; day: string }>) => computePlan(fileWith(rows), NOW).results.suggestions.map((s) => s.id);
    // 112/72 is under the goal; a newer lone systolic 160 does not move it there.
    expect(ids([
      { metricType: 'systolic_bp', value: 112, day: '2026-10-20' }, { metricType: 'diastolic_bp', value: 72, day: '2026-10-20' },
      { metricType: 'systolic_bp', value: 160, day: '2026-10-28' },
    ])).not.toContain('low-salt');
    // A newer lone half above the goal and no complete day: no blood pressure, so no low-salt card.
    expect(ids([{ metricType: 'systolic_bp', value: 160, day: '2026-10-28' }, { metricType: 'diastolic_bp', value: 70, day: '2026-10-20' }])).not.toContain('low-salt');
    // The complete day above the goal still shows it.
    expect(ids([{ metricType: 'systolic_bp', value: 135, day: '2026-10-20' }, { metricType: 'diastolic_bp', value: 78, day: '2026-10-20' }])).toContain('low-salt');
  });

  it('US-07 AC30: an inverted newest complete day is left out with the check card; an older good day does not stand in', () => {
    const plan = computePlan(fileWith([
      { metricType: 'systolic_bp', value: 120, day: '2026-10-20' },
      { metricType: 'diastolic_bp', value: 80, day: '2026-10-20' },
      { metricType: 'systolic_bp', value: 98, day: '2026-10-27' },
      { metricType: 'diastolic_bp', value: 100, day: '2026-10-27' },
      { metricType: 'systolic_bp', value: 160, day: '2026-10-28' },
    ]), NOW);
    expect(plan.inputs.systolicBp).toBeUndefined();
    expect(plan.pressureOrder).toBe(true);
    expect(plan.results.suggestions.find((s) => s.id === 'measure-bp')?.title).toBe('Check your blood pressure reading');
  });

  it('US-02 AC8: a same-day 98/100 is no blood pressure: no BP card, both excluded, and the reason is the order, not the range', () => {
    const plan = computePlan(fileWith([
      { metricType: 'systolic_bp', value: 150, day: '2026-10-26' },
      { metricType: 'diastolic_bp', value: 100, day: '2026-10-26' },
      { metricType: 'systolic_bp', value: 98, day: '2026-10-27' },
      { metricType: 'diastolic_bp', value: 100, day: '2026-10-27' },
    ]), NOW);
    expect(plan.inputs.systolicBp).toBeUndefined();
    expect(plan.inputs.diastolicBp).toBeUndefined();
    expect([...plan.excluded].sort()).toEqual(['diastolicBp', 'systolicBp']);
    expect(bpCards(plan)).toEqual([]);
    const rows = currentValues(plan).filter((v) => v.metric.endsWith('_bp'));
    expect(rows.map((r) => [r.metric, r.excluded, r.excludedReason])).toEqual([
      ['diastolic_bp', true, PRESSURE_EXCLUDED], ['systolic_bp', true, PRESSURE_EXCLUDED],
    ]);
  });

  it('US-02 AC8: an out-of-range row keeps its plain exclusion, with no order reason', () => {
    const plan = computePlan(fileWith([
      { metricType: 'systolic_bp', value: 400, day: '2026-10-27' }, { metricType: 'diastolic_bp', value: 80, day: '2026-10-27' },
    ]), NOW);
    const row = currentValues(plan).find((v) => v.metric === 'systolic_bp');
    expect(row).toMatchObject({ excluded: true });
    expect(row?.excludedReason).toBeUndefined();
  });
});

describe('US-02 AC8: validateHealthInputs judges the pair as one reading', () => {
  const BASE = { heightCm: 180, sex: 'male' as const, systolicBp: 98, diastolicBp: 100 };
  const pairIssues = (r: ReturnType<typeof validateHealthInputs>) =>
    (r.errors?.issues ?? []).filter((i) => i.message === PRESSURE_ORDER).map((i) => i.path[0]);

  it('US-02 AC8, US-07 AC30: the inputs\' pair is one day\'s reading: both halves get the order issue', () => {
    expect(pairIssues(validateHealthInputs(BASE))).toEqual(['systolicBp', 'diastolicBp']);
  });

  it('US-02 AC8 (N3): a half the schema refuses does not knock out the other', () => {
    const r = validateHealthInputs({ ...BASE, systolicBp: 98, diastolicBp: 400 });
    expect(pairIssues(r)).toEqual([]);
    expect((r.errors?.issues ?? []).map((i) => i.path[0])).toEqual(['diastolicBp']);
  });
});

describe('US-02 AC8: the chat context', () => {
  const PROFILE = { sex: 'male', heightCm: 180, birthYear: 1970, unitSystem: 'si', medications: [], screenings: [] };
  const ctx = (payload: unknown) => JSON.parse(buildChatContextJson(payload)!);
  const ids = (c: { currentSuggestions: Array<{ id: string }> }) => c.currentSuggestions.map((s) => s.id);

  it('US-02 AC8: a merged same-day 98/100 is out of latestValues and the plan, named in excludedFields, and history does not restore it', () => {
    const c = ctx({
      ...PROFILE, systolicBp: 98, diastolicBp: 100,
      measurementHistory: {
        systolic_bp: [{ date: '2026-10-26', value: 150 }, { date: '2026-10-27', value: 98 }],
        diastolic_bp: [{ date: '2026-10-26', value: 100 }, { date: '2026-10-27', value: 100 }],
      },
    });
    expect(c.latestValues).not.toHaveProperty('systolicBp');
    expect(c.latestValues).not.toHaveProperty('diastolicBp');
    expect(c.excludedFields).toEqual(['systolicBp', 'diastolicBp']);
    expect(ids(c).filter((id) => BP_CARDS.includes(id))).toEqual([]);
  });

  it('US-02 AC8: a snapshot with no history behind it is one reading, and judged', () => {
    const c = ctx({ ...PROFILE, systolicBp: 98, diastolicBp: 100 });
    expect(c.latestValues).not.toHaveProperty('systolicBp');
    expect(c.excludedFields).toEqual(['systolicBp', 'diastolicBp']);
  });

  it('US-07 AC30: no snapshot pair: the history fills no blood pressure, a half-day or a whole one, and names none excluded', () => {
    for (const measurementHistory of [
      { systolic_bp: [{ date: '2026-10-27', value: 98 }], diastolic_bp: [{ date: '2026-10-27', value: 100 }] },
      { systolic_bp: [{ date: '2026-10-28', value: 150 }], diastolic_bp: [{ date: '2026-10-26', value: 95 }] },
    ]) {
      const c = ctx({ ...PROFILE, measurementHistory });
      expect(c.latestValues).not.toHaveProperty('systolicBp');
      expect(c.latestValues).not.toHaveProperty('diastolicBp');
      expect(c).not.toHaveProperty('excludedFields');
      expect(ids(c)).toContain('measure-bp');
    }
  });

  it('US-07 AC30: the snapshot\'s pair is the plan\'s one-day reading: judged as one, whatever days the history shows', () => {
    const c = ctx({
      ...PROFILE, systolicBp: 98, diastolicBp: 100,
      measurementHistory: {
        systolic_bp: [{ date: '2026-10-26', value: 150 }, { date: '2026-10-27', value: 98 }],
        diastolic_bp: [{ date: '2026-10-26', value: 100 }],
      },
    });
    expect(c.latestValues).not.toHaveProperty('systolicBp');
    expect(c.excludedFields).toEqual(['systolicBp', 'diastolicBp']);
  });

  it('US-07 AC30: a good snapshot pair stays when the history\'s newest half is a lone, newer one', () => {
    const c = ctx({
      ...PROFILE, systolicBp: 150, diastolicBp: 100,
      measurementHistory: {
        systolic_bp: [{ date: '2026-10-26', value: 150 }, { date: '2026-10-27', value: 98 }],
        diastolic_bp: [{ date: '2026-10-26', value: 100 }],
      },
    });
    expect(c.latestValues).toMatchObject({ systolicBp: '150', diastolicBp: '100' });
    expect(c).not.toHaveProperty('excludedFields');
    expect(ids(c).filter((id) => BP_CARDS.includes(id))).toEqual(['bp-stage2']);
  });

  it('US-02 AC8: an unsaved systolic 98 against a diastolic 100 saved today is one reading, and judged', () => {
    const today = localDay(new Date());
    const c = ctx({
      ...PROFILE, systolicBp: 98, diastolicBp: 100,
      measurementHistory: {
        systolic_bp: [{ date: '2026-10-26', value: 150 }],
        diastolic_bp: [{ date: '2026-10-26', value: 90 }, { date: today, value: 100 }],
      },
    });
    expect(c.latestValues).not.toHaveProperty('systolicBp');
    expect(c.excludedFields).toEqual(['systolicBp', 'diastolicBp']);
  });
});

describe('US-02 AC8: runRoadmap', () => {
  const SAVED = {
    unitSystem: 'si', medications: [], screenings: [],
    sex: 'male', heightCm: 178, birthYear: 1972, birthMonth: 5, systolicBp: 118, diastolicBp: 76,
    measurementHistory: { systolic_bp: [{ date: '2026-10-01', value: 118 }], diastolic_bp: [{ date: '2026-10-01', value: 76 }] },
  };
  const val = (field: string, value: number) => ({ field, value, unit: 'mmHg' });

  it('US-02 AC8: a stated 98/100 is rejected with the order reason, not applied, and the saved pair does not answer either', () => {
    const r = runRoadmap(SAVED, { values: [val('systolicBp', 98), val('diastolicBp', 100)] }, NOW);
    expect(r.applied).toEqual([]);
    expect(r.rejected).toEqual([
      { field: 'systolicBp', reason: expect.stringContaining(PRESSURE_ORDER) },
      { field: 'diastolicBp', reason: expect.stringContaining(PRESSURE_ORDER) },
    ]);
    const latest = JSON.parse(r.contextJson!).latestValues;
    expect(latest).not.toHaveProperty('systolicBp');
    expect(latest).not.toHaveProperty('diastolicBp');
  });

  it('US-02 AC8: a lone stated half is never applied, so it cannot join a saved half the wrong way up', () => {
    const r = runRoadmap(SAVED, { values: [val('systolicBp', 70)] }, NOW);
    expect(r.applied).toEqual([]);
  });
});
