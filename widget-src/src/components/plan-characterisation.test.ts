// US-30 AC9: compare the full plan from the store's saved inputs with the connector and command line.
// US-79 AC29: check the web's record screen separately, including field unit choices.
// Run under TZ=UTC, America/Los_Angeles and Pacific/Auckland: one snapshot for all three.
import { readCode } from '../../../tests/source-code.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { planBasisOf, type PlanBasis } from '@roadmap/health-core/plan-basis';
import { convertValidationErrorsToUnits, getValidationErrors } from '@roadmap/health-core/validation';
import { computePlan, labEgfrOf, planAndBasis, PlanError, withLabEgfr } from '@roadmap/health-core/plan';
import { planFromInputs } from '@roadmap/health-core/plan-from-inputs';
import { medicationsToInputs, mergeLongitudinalInputs, METRIC_TO_FIELD, screeningsToInputs, rawDose } from '@roadmap/health-core/mappings';
import { localDay, dayOf } from '@roadmap/health-core/merge';
import { unitSystemOf, type MetricType, type UnitSystem } from '@roadmap/health-core/units';
import type { HealthInputs, HealthResults, SuggestionInputs } from '@roadmap/health-core/types';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { readView } from '../../../ios/engine/my-data';
import { recordScreeningForms } from '@roadmap/health-core/record-screening-form';
import { RoadmapStore } from '../storage/roadmap-store';
import { NOW, RECORDS } from './plan-records.fixture';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

/** What a person sees from one plan, in parts compared one by one. */
type Parts = Record<string, unknown>;

// The same 13 cards occur in every non-minor plan. Pin their full text and sources once,
// and keep their IDs in place in each snapshot so moving a card still fails that case.
const supplements = JSON.parse(readFileSync(join(__dirname, '../../../packages/health-core/src/__fixtures__/supplement-cards.json'), 'utf8'));
function suggestionsOf(results: HealthResults) {
  expect(results.suggestions.filter(s => s.category === 'supplements')).toEqual(results.knownMinor ? [] : supplements);
  return results.suggestions.map((s, order) => s.category === 'supplements' ? s.id :
    { order, id: s.id, priority: s.priority, category: s.category, title: s.title, description: s.description });
}
const basisOf = (b: PlanBasis) => ({ screeningAge: b.screeningAge ?? null, weightMedTrigger: b.weightMedTrigger, lipidMarker: b.lipidMarker });

function parts(kept: SuggestionInputs | null, dropped: string[], results: HealthResults | null, basis: PlanBasis | null): Parts {
  const out: Parts = { plan: results ? 'made' : 'none', dropped: [...dropped].sort() };
  if (kept) {
    const { pressureOrder, ...inputs } = kept;
    out.pressureOrder = pressureOrder ?? false;
    for (const [k, v] of Object.entries(inputs)) out[`inputs.${k}`] = v;
  }
  if (results) {
    const { suggestions: _s, ...rest } = results;
    for (const [k, v] of Object.entries(rest)) out[`results.${k}`] = v;
    out.suggestions = suggestionsOf(results);
  }
  if (basis) out.basis = basisOf(basis);
  return out;
}

/** Switch every metric with a unit chip except Lp(a), which has its own control. */
const switched = (system: UnitSystem) => {
  const metric: Partial<Record<MetricType, UnitSystem>> = {};
  for (const m of Object.keys(METRIC_TO_FIELD)) if (m !== 'lpa') metric[m as MetricType] = system === 'si' ? 'conventional' : 'si';
  return metric;
};

async function storePlan(file: RoadmapFile, switchUnits = false) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const inputs: Partial<HealthInputs> = store.getPrefillInputs();
  const latest = store.loadLatestMeasurements();
  const previous = latest.previousMeasurements;
  const history = store.loadAllHistory();
  const unitSystem = unitSystemOf(file.profile);
  const units = switchUnits ? switched(unitSystem) : {};
  const { waistCm: _w, systolicBp: _s, diastolicBp: _d, ...confirmed } = inputs;
  const effective = mergeLongitudinalInputs(confirmed, previous);
  const inputDay = (field: keyof HealthInputs, metric: string) => {
    const saved = previous.find((m) => m.metricType === metric);
    return (confirmed as Partial<HealthInputs>)[field] !== undefined || !saved ? null : dayOf(saved.recordedAt);
  };
  const planInputs = withLabEgfr(effective, inputDay('creatinine', 'creatinine'), labEgfrOf(store.loadLabValues()), localDay(new Date()));
  let kept: SuggestionInputs | null = null, results: HealthResults | null = null, basis: ReturnType<typeof planBasisOf> | null = null;
  let dropped: string[] = [], fieldErrors: Record<string, string> | null = null;
  if (planInputs.heightCm) {
    const now = new Date();
    const plan = planFromInputs({
      inputs: planInputs, unitSystem, medications: medicationsToInputs(latest.medications, rawDose),
      screenings: screeningsToInputs(latest.screenings, now), psaRows: history, unitOverrides: units, now,
    });
    const { errors } = plan.validation;
    fieldErrors = errors ? convertValidationErrorsToUnits(getValidationErrors(errors), unitSystem) : null;
    dropped = [...new Set(errors?.issues.map((i) => String(i.path[0])) ?? [])];
    ({ kept, results, basis } = plan);
  }
  return { parts: parts(kept, dropped, results, basis), fieldErrors, store, units };
}

/** The full plan from the connector's record view. */
function enginePlan(file: RoadmapFile, now = NOW, switchUnits = false) {
  const view = readView(JSON.stringify(file), now, 'test-device');
  const choices = switchUnits ? switched(unitSystemOf(view.profile)) : {};
  let planned: ReturnType<typeof planAndBasis> | null = null, error: string | null = null;
  try { planned = planAndBasis(view, new Date(now), choices); } catch (e) { if (!(e instanceof PlanError)) throw e; error = e.message; }
  if (!planned) return { parts: parts(null, [], null, null), error };
  const { plan, basis } = planned;
  const kept = { ...plan.inputs, ...(plan.pressureOrder ? { pressureOrder: true } : {}) } as SuggestionInputs;
  return { parts: parts(kept, plan.excluded, plan.results, basis), error };
}

/** Each part once where both paths agree, both values where they differ. */
function compare(web: Parts, engine: Parts) {
  const same: Parts = {}, differ: Record<string, { web: unknown; engine: unknown }> = {};
  for (const key of [...new Set([...Object.keys(web), ...Object.keys(engine)])].sort()) {
    const w = JSON.stringify(web[key]), e = JSON.stringify(engine[key]);
    if (w === e) same[key] = web[key]; else differ[key] = { web: web[key] ?? null, engine: engine[key] ?? null };
  }
  return { differ, same };
}

describe('the full plan from stored inputs and computePlan (US-30 AC9)', () => {
  it.each(Object.keys(RECORDS))('%s', async (name) => {
    const file = RECORDS[name]();
    const web = await storePlan(file), engine = enginePlan(file);
    const printed = { ...compare(web.parts, engine.parts), webFieldErrors: web.fieldErrors, engineError: engine.error };
    if (name === 'raisedPsa') {
      await expect(JSON.stringify(printed, null, 1)).toMatchFileSnapshot('./__snapshots__/plan-characterisation.raisedPsa.json');
      return;
    }
    // The original snapshots also contain the retired form sections. Keep every full-plan field.
    const snapshot = readFileSync(join(__dirname, '__snapshots__', 'plan-characterisation.' + name + '.json'), 'utf8');
    const expected = JSON.parse(snapshot, (key, value) => key.startsWith('forms.') ? undefined : value);
    expect(JSON.stringify(printed)).toBe(JSON.stringify(expected));
  });

  it('US-30 AC10: HealthTool reads the record screen once per request and keeps validation for the editors', () => {
    const code = readCode(join(__dirname, 'HealthTool.tsx'));
    expect(code.match(/\brecordScreen\(/g)).toHaveLength(1);
    expect(code).toContain('validateHealthInputs(');
    for (const own of ['calculateHealthResults', 'planFromInputs', 'planBasisOf', 'planPsa']) expect(code, own).not.toMatch(new RegExp(`\\b${own}\\b`));
  });

  it.each(Object.keys(RECORDS))('%s, the switched full plan and the web record questions', async name => {
    const file = RECORDS[name]();
    const { store, units, parts } = await storePlan(file, true);
    expect(compare(parts, enginePlan(file, NOW, true).parts).differ).toEqual({});
    const { myData } = store.recordScreen(new Date(NOW), units);
    expect(myData).toMatchObject(recordScreeningForms(store.file, new Date(NOW)));
  });

  // US-30 AC11: the engine reads the basis computePlan's pipeline computed instead of computing it again. Its plan is
  // computePlan's, the same JSON byte for byte, and its basis is the one planBasisOf gives over that plan.
  it.each(Object.keys(RECORDS))('%s: planAndBasis is computePlan and the basis over it', (name) => {
    const view = readView(JSON.stringify(RECORDS[name]()), NOW, 'test-device');
    let planned: ReturnType<typeof planAndBasis>;
    try { planned = planAndBasis(view, new Date(NOW), {}); } catch (e) { expect(() => computePlan(view, new Date(NOW), {})).toThrow((e as Error).message); return; }
    const { plan, basis } = planned;
    expect(JSON.stringify(plan)).toBe(JSON.stringify(computePlan(view, new Date(NOW), {})));
    expect(basis).toEqual(planBasisOf(plan.inputs as HealthInputs, plan.results, new Date(plan.generatedAt)));
  });

  // An instant on two calendar days: 30 Nov in Los Angeles, 1 Dec in UTC and Auckland. The plan's local
  // "today" and age move with the zone, so no one snapshot holds; the two paths must still agree in each.
  it.each(Object.keys(RECORDS))('%s, at the turn of a month', async (name) => {
    const edge = '2026-12-01T01:00:00.000Z';
    vi.setSystemTime(new Date(edge));
    try {
      const file = RECORDS[name]();
      expect(compare((await storePlan(file)).parts, enginePlan(file, edge).parts).differ).toEqual({});
    } finally { vi.setSystemTime(new Date(NOW)); }
  });
});
