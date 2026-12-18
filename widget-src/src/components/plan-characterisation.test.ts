// US-30 AC9 (characterisation, written on main's code): the plan as the web page builds it (HealthTool.tsx's
// steps: its store's prefill and latest rows, mergeLongitudinalInputs, withLabEgfr, then planFromInputs and
// planForms) and as the iPhone engine, the CLI, the hosted MCP and the chat build it (health-core computePlan,
// read as entry.ts reads a record), for the same records. For each record, every part a person sees from the
// plan is printed once under `same` when both paths agree, or under `differ` with each path's value. The
// snapshot pins both; a new difference, or one that goes away, fails it. US-30 AC10: from inputs on, both
// sides call health-core's planFromInputs, the function HealthTool's results memo calls; the web side's
// inputs are still this test's copy of how HealthTool builds them (webPlan names the steps it copies).
// Run under TZ=UTC, America/Los_Angeles and Pacific/Auckland: one snapshot for all three.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { planBasisOf, type PlanBasis } from '@roadmap/health-core/plan-basis';
import { convertValidationErrorsToUnits, getValidationErrors } from '@roadmap/health-core/validation';
import { computePlan, labEgfrOf, planAndBasis, PlanError, withLabEgfr } from '@roadmap/health-core/plan';
import { planFromInputs } from '@roadmap/health-core/plan-from-inputs';
import { medicationsToInputs, mergeLongitudinalInputs, METRIC_TO_FIELD, screeningsToInputs } from '@roadmap/health-core/mappings';
import { localDay, dayOf } from '@roadmap/health-core/merge';
import { unitSystemOf, type MetricType, type UnitSystem } from '@roadmap/health-core/units';
import type { HealthInputs, HealthResults, SuggestionInputs } from '@roadmap/health-core/types';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { readView } from '../../../ios/engine/my-data';
import { derivePlanInputs } from '../../../packages/health-core/src/plan-inputs';
import { RoadmapStore } from '../storage/roadmap-store';
import { medicineInputs, planForms } from '@roadmap/health-core/plan-forms';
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

function parts(kept: SuggestionInputs | null, dropped: string[], results: HealthResults | null, basis: PlanBasis | null,
  forms: { medications: unknown; screenings: unknown; screeningNote: unknown }): Parts {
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
  out['forms.medications'] = forms.medications;
  out['forms.screenings'] = forms.screenings;
  out['forms.screeningNote'] = forms.screeningNote;
  return out;
}

/** Every metric with a unit chip but Lp(a) (its own control) switched to the other system: the web keys its chips by
 *  field and plans with them by metric (useUnits' metricUnitOverrides); the engine keys them by metric (UnitChoices). */
const switched = (system: UnitSystem) => {
  const metric: Partial<Record<MetricType, UnitSystem>> = {}, field: Partial<Record<string, UnitSystem>> = {};
  const other: UnitSystem = system === 'si' ? 'conventional' : 'si';
  for (const [m, f] of Object.entries(METRIC_TO_FIELD)) if (m !== 'lpa') { metric[m as MetricType] = other; field[f] = other; }
  return { metric, field };
};

/** HealthTool.tsx's plan, on what its store hands it (HealthTool.tsx: `confirmed`, `effectiveInputs`, `inputDay`,
 *  `planInputs`, the results memo, `forms`). Units: the record's; per-field chips are device state, none here. */
async function webPlan(file: RoadmapFile, switchUnits = false) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const inputs: Partial<HealthInputs> = store.getPrefillInputs();
  const latest = store.loadLatestMeasurements();
  const previous = latest.previousMeasurements;
  const history = store.loadAllHistory();
  const unitSystem = unitSystemOf(file.profile);
  const units = switchUnits ? switched(unitSystem) : { metric: {}, field: {} };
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
    // HealthTool's results memo: the shared planFromInputs on what the page holds, its errors in the page's units.
    const now = new Date();
    const plan = planFromInputs({
      inputs: planInputs, unitSystem, medications: medicationsToInputs(latest.medications),
      screenings: screeningsToInputs(latest.screenings, now), psaRows: history, unitOverrides: units.metric, now,
    });
    const { errors } = plan.validation;
    fieldErrors = errors ? convertValidationErrorsToUnits(getValidationErrors(errors), unitSystem) : null;
    dropped = [...new Set(errors?.issues.map((i) => String(i.path[0])) ?? [])];
    ({ kept, results, basis } = plan);
  }
  // HealthTool's `forms`: a target reads in its field's chip, else the page's units.
  const forms = planForms({ ...medicineInputs(effective), medications: medicationsToInputs(latest.medications), screenings: screeningsToInputs(latest.screenings),
    planBasis: basis, sex: inputs.sex, unitFor: (metric) => units.field[METRIC_TO_FIELD[metric]] ?? unitSystem });
  return { parts: parts(kept, dropped, results, basis, forms), fieldErrors };
}

/** The full plan as the CLI, the hosted MCP and the chat build it from a record: read as entry.ts reads a record
 *  (readView), computePlan's plan and the basis its pipeline computed (planAndBasis), and planForms over that
 *  basis. The iPhone engine shows the record plan instead (US-77, record-plan.test.ts). */
function enginePlan(file: RoadmapFile, now = NOW, switchUnits = false) {
  const view = readView(JSON.stringify(file), now, 'test-device');
  const choices = switchUnits ? switched(unitSystemOf(view.profile)).metric : {};
  let planned: ReturnType<typeof planAndBasis> | null = null, error: string | null = null;
  try { planned = planAndBasis(view, new Date(now), choices); } catch (e) { if (!(e instanceof PlanError)) throw e; error = e.message; }
  const { inputs, medications, screenings } = derivePlanInputs(view, new Date(now));
  const forms = planForms({ ...medicineInputs(inputs), medications, screenings, planBasis: planned?.basis ?? null, sex: inputs.sex,
    unitFor: (metric) => choices[metric] ?? unitSystemOf(view.profile) });
  if (!planned) return { parts: parts(null, [], null, null, forms), error };
  const { plan, basis } = planned;
  const kept = { ...plan.inputs, ...(plan.pressureOrder ? { pressureOrder: true } : {}) } as SuggestionInputs;
  return { parts: parts(kept, plan.excluded, plan.results, basis, forms), error };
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

describe('the plan, web page and computePlan, as built on main (US-30 AC9)', () => {
  it.each(Object.keys(RECORDS))('%s', async (name) => {
    const file = RECORDS[name]();
    const web = await webPlan(file), engine = enginePlan(file);
    const printed = { ...compare(web.parts, engine.parts), webFieldErrors: web.fieldErrors, engineError: engine.error };
    await expect(JSON.stringify(printed, null, 1)).toMatchFileSnapshot(`./__snapshots__/plan-characterisation.${name}.json`);
  });

  // US-30 AC10, a text check only: HealthTool.tsx's code, comments stripped, names `planFromInputs(` exactly once
  // and none of the five step names below. It cannot see the call's arguments, whether its result is used, or
  // planning moved into another module; HealthTool.plan-from-inputs.test.tsx checks the call and its use on the page.
  it('HealthTool.tsx calls planFromInputs once and names none of the steps it holds', () => {
    const code = readFileSync(join(__dirname, 'HealthTool.tsx'), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    expect(code.match(/\bplanFromInputs\(/g)).toHaveLength(1);
    for (const own of ['calculateHealthResults', 'planInputsFrom', 'validateHealthInputs', 'planBasisOf', 'planPsa']) expect(code, own).not.toMatch(new RegExp(`\\b${own}\\b`));
  });

  // SH-PLAN-2 (characterisation, written on main's code): the medicine and screening questions and the basis they
  // read, with every unit chip switched, so the lipid target sentence reads each client's unit rule (web: its field
  // chip, else the record's units; engine: its metric choice, else the record's units).
  it.each(Object.keys(RECORDS))('%s, the forms with every unit switched', async (name) => {
    const file = RECORDS[name]();
    const pick = (p: Parts) => Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('forms.') || k === 'basis' || k === 'results.bmi'));
    const { differ, same } = compare(pick((await webPlan(file, true)).parts), pick(enginePlan(file, NOW, true).parts));
    expect(differ).toEqual({});
    expect(Object.keys(same)).toContain('forms.medications');
  });
  it('switching the units reaches the medicine questions (the case above is not blind to them)', async () => {
    const meds = async (switchUnits: boolean) => JSON.stringify((await webPlan(RECORDS.apoBMarker(), switchUnits)).parts['forms.medications']);
    expect(await meds(true)).not.toEqual(await meds(false));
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
      expect(compare((await webPlan(file)).parts, enginePlan(file, edge).parts).differ).toEqual({});
    } finally { vi.setSystemTime(new Date(NOW)); }
  });
});
