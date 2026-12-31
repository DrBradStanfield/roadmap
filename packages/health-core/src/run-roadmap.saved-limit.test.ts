/**
 * US-15 AC33a: a value stated in the chat stands in for a saved value printed
 * as a limit (US-12 AC20) as it does for an exact saved value. The client sends
 * a limit as `limits` alone (chatContextOf), so these payloads hold the limit
 * and leave its field out. Synthetic values.
 */
import { describe, expect, it } from 'vitest';
import { buildChatContextJson } from './chat-context';
import { runRoadmap } from './run-roadmap';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const BASE = {
  unitSystem: 'si', medications: [], screenings: [],
  sex: 'male', heightCm: 178, weightKg: 80, waistCm: 90, birthYear: 1972, birthMonth: 5,
  hba1c: 34, systolicBp: 118, diastolicBp: 76,
};
const without = (field: string) => Object.fromEntries(Object.entries(BASE).filter(([k]) => k !== field));
const limitOn = (field: string, comparator: string, bound: number) => ({ ...without(field), limits: { [field]: { comparator, bound, graded: true } } });
const ctx = (json: string | null) => JSON.parse(json!);
const ids = (json: string | null) => ctx(json).currentSuggestions.map((s: { id: string }) => s.id);
const LDL = { values: [{ field: 'ldlC', value: 5.2, unit: 'mmol/L' }] };
const SAVED_LDL_LIMIT = limitOn('ldlC', '<', 1.0);

describe('US-15 AC33a: a stated value stands in for a saved value printed as a limit', () => {
  // [field, saved limit, stated value and unit, the stated value as latestValues prints it]
  it.each([
    ['ldlC', '<', 1.0, 5.2, 'mmol/L', '5.2'],
    ['hba1c', '<', 30, 50, 'mmol/mol', '50'],
    ['apoB', '<', 0.3, 1.6, 'g/L', '1.60'],
  ])('saved %s limit: the stated value is the latest value the plan reads', (field, comparator, bound, value, unit, printed) => {
    const run = runRoadmap(limitOn(field, comparator, bound), { values: [{ field, value, unit }] }, NOW);
    expect(run.applied).toEqual([field]);
    expect(run.rejected).toEqual([]);
    expect(ctx(run.contextJson).latestValues[field]).toBe(printed);
  });

  it.each([
    ['ldlC', 1.0, 5.2, 'mmol/L'],
    ['hba1c', 30, 50, 'mmol/mol'],
    ['apoB', 0.3, 1.6, 'g/L'],
  ])('saved %s limit: the output is exactly buildChatContextJson on the saved profile plus the stated value', (field, bound, value, unit) => {
    const run = runRoadmap(limitOn(field, '<', bound), { values: [{ field, value, unit }] }, NOW);
    expect(run.contextJson).toBe(buildChatContextJson({ ...without(field), [field]: value }, '2026-11-20', { now: NOW }));
  });

  it('saved creatinine limit "< 10", stated creatinine 20 µmol/L: the output is exactly buildChatContextJson on the saved profile plus the stated value', () => {
    const run = runRoadmap(limitOn('creatinine', '<', 10), { values: [{ field: 'creatinine', value: 20, unit: 'µmol/L' }] }, NOW);
    expect(run.applied).toEqual(['creatinine']);
    expect(run.contextJson).toBe(buildChatContextJson({ ...BASE, creatinine: 20 }, '2026-11-20', { now: NOW }));
  });

  it('saved LDL limit with its dated point: the plan\'s cards are those for the stated LDL over an exact saved one', () => {
    const point = (comparator?: string) => ({ ldl: [{ date: '2026-01-10', value: 1.0, ...(comparator ? { comparator } : {}) }] });
    const overLimit = runRoadmap({ ...SAVED_LDL_LIMIT, measurementHistory: point('<') }, LDL, NOW);
    const overExact = runRoadmap({ ...BASE, ldlC: 1.0, measurementHistory: point() }, LDL, NOW);
    expect(ids(overLimit.contextJson)).toEqual(ids(overExact.contextJson));
  });

  it.each([
    ['a unit the run cannot read', { field: 'ldlC', value: 5.2, unit: 'mmol' }],
    ['a value above the range the roadmap records', { field: 'ldlC', value: 500, unit: 'mmol/L' }],
  ])('saved LDL limit, stated LDL with %s: the saved limit does not answer for LDL', (_case, value) => {
    const run = runRoadmap(SAVED_LDL_LIMIT, { values: [value] }, NOW);
    expect(run.applied).toEqual([]);
    expect(ctx(run.contextJson).latestValues.ldlC).toBeUndefined();
  });

  it('saved systolic limit, stated pair: the plan reads the stated pair', () => {
    const run = runRoadmap(limitOn('systolicBp', '<', 120), { values: [
      { field: 'systolicBp', value: 150, unit: 'mmHg' }, { field: 'diastolicBp', value: 95, unit: 'mmHg' },
    ] }, NOW);
    expect(run.applied).toEqual(['systolicBp', 'diastolicBp']);
    expect(ctx(run.contextJson).latestValues).toMatchObject({ systolicBp: '150', diastolicBp: '95' });
  });

  it('saved systolic limit, stated systolic alone: no blood pressure is read', () => {
    const run = runRoadmap(limitOn('systolicBp', '<', 120), { values: [{ field: 'systolicBp', value: 150, unit: 'mmHg' }] }, NOW);
    expect(run.applied).toEqual([]);
    expect(ctx(run.contextJson).latestValues.systolicBp).toBeUndefined();
    expect(ctx(run.contextJson).latestValues.diastolicBp).toBeUndefined();
  });

  // A stated creatinine newer than a lab eGFR sets the lab eGFR aside (US-07 AC7); its saved
  // creatinine limit must not come back with the limits that step keeps.
  it('saved creatinine limit and an older lab eGFR, stated creatinine: the plan is the one for the stated creatinine over an exact saved one', () => {
    const kidney = {
      unitSystem: 'si', medications: [], screenings: [], sex: 'male', heightCm: 178, weightKg: 80,
      birthYear: 1960, birthMonth: 1, labEgfr: 95, labEgfrDate: '2026-06-01',
    };
    const stated = { values: [{ field: 'creatinine', value: 150, unit: 'µmol/L' }] };
    const overLimit = runRoadmap({
      ...kidney, limits: { creatinine: { comparator: '<', bound: 40, graded: true } },
      measurementHistory: { creatinine: [{ date: '2026-05-01', value: 40, comparator: '<' }] },
    }, stated, NOW);
    const overExact = runRoadmap({ ...kidney, creatinine: 39, measurementHistory: { creatinine: [{ date: '2026-05-01', value: 39 }] } }, stated, NOW);
    expect(ctx(overLimit.contextJson).latestValues.creatinine).toBe('150');
    expect(ctx(overLimit.contextJson).derivedValues.eGFR).toBe(ctx(overExact.contextJson).derivedValues.eGFR);
    expect(ids(overLimit.contextJson)).toEqual(ids(overExact.contextJson));
    expect(overLimit.rejected).toEqual([]);
  });

  it('control: saved LDL limit and an older lab eGFR, stated creatinine: the step that sets a lab eGFR aside (US-07 AC7) keeps the limits left after that', () => {
    const kidney = {
      unitSystem: 'si', medications: [], screenings: [], sex: 'male', heightCm: 178, weightKg: 80,
      birthYear: 1960, birthMonth: 1, labEgfr: 95, labEgfrDate: '2026-06-01',
      limits: { ldlC: { comparator: '<', bound: 1.0, graded: true } },
    };
    const run = runRoadmap(kidney, { values: [{ field: 'creatinine', value: 150, unit: 'µmol/L' }] }, NOW);
    expect(ctx(run.contextJson).latestValues.ldlC).toBe('< 1.0');
  });

  it('control: saved exact LDL, stated LDL in a unit the run cannot read: the saved value does not answer for LDL', () => {
    const run = runRoadmap({ ...BASE, ldlC: 1.0 }, { values: [{ field: 'ldlC', value: 5.2, unit: 'mmol' }] }, NOW);
    expect(run.applied).toEqual([]);
    expect(ctx(run.contextJson).latestValues.ldlC).toBeUndefined();
  });

  it('control: saved exact LDL: the output is exactly buildChatContextJson on the saved profile plus the stated value', () => {
    const run = runRoadmap({ ...BASE, ldlC: 1.0 }, LDL, NOW);
    expect(ctx(run.contextJson).latestValues.ldlC).toBe('5.2');
    expect(run.contextJson).toBe(buildChatContextJson({ ...BASE, ldlC: 5.2 }, '2026-11-20', { now: NOW }));
  });

  it('control: the caller\'s saved limits are not changed', () => {
    const saved = limitOn('ldlC', '<', 1.0);
    runRoadmap(saved, LDL, NOW);
    expect(saved).toEqual(limitOn('ldlC', '<', 1.0));
  });

  it('control: saved LDL limit, nothing stated for LDL: the limit stays the latest LDL', () => {
    const run = runRoadmap(SAVED_LDL_LIMIT, { values: [{ field: 'hba1c', value: 36, unit: 'mmol/mol' }] }, NOW);
    expect(ctx(run.contextJson).latestValues.ldlC).toBe('< 1.0');
  });

  it('control: saved LDL and HbA1c limits, stated LDL: the HbA1c limit stays the latest HbA1c', () => {
    const both = { ...without('hba1c'), limits: { ldlC: { comparator: '<', bound: 1.0, graded: true }, hba1c: { comparator: '<', bound: 30, graded: true } } };
    expect(ctx(runRoadmap(both, LDL, NOW).contextJson).latestValues.hba1c).toBe('< 30');
  });

  it('control: saved LDL limit with its dated point, stated LDL dated before it: refused as older, and the limit stays the latest LDL', () => {
    const saved = { ...SAVED_LDL_LIMIT, measurementHistory: { ldl: [{ date: '2026-01-10', value: 1.0, comparator: '<' }] } };
    const run = runRoadmap(saved, { values: [{ field: 'ldlC', value: 5.2, unit: 'mmol/L', date: '2025-12-01' }] }, NOW);
    expect(run.rejected).toEqual([{ field: 'ldlC', reason: 'older than the saved value' }]);
    expect(ctx(run.contextJson).latestValues.ldlC).toBe('< 1.0');
  });
});
