// US-30 AC9 (characterisation, written on main's code): the plan as the web page builds it (HealthTool.tsx's
// own steps: its store's prefill and latest rows, mergeLongitudinalInputs, withLabEgfr, validate,
// planInputsFrom, calculateHealthResults, planBasisOf, planForms) and as the iPhone engine, the CLI, the
// hosted MCP and the chat build it (health-core computePlan, read as entry.ts reads a record), for the
// same records. For each record, every part a person sees from the plan is printed once under `same`
// when both paths agree, or under `differ` with each path's value. The snapshot pins both; a new
// difference, or one that goes away, fails it. The web side here is a copy of HealthTool's steps,
// so a change to HealthTool's plan code needs the same change here (webPlan names the steps it copies).
// Run under TZ=UTC, America/Los_Angeles and Pacific/Auckland: one snapshot for all three.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { planBasisOf } from '@roadmap/health-core/plan-basis';
import { convertValidationErrorsToUnits, getValidationErrors, validateHealthInputs } from '@roadmap/health-core/validation';
import { computePlan, labEgfrOf, planInputsFrom, PlanError, withLabEgfr, type Plan } from '@roadmap/health-core/plan';
import { medicationsToInputs, mergeLongitudinalInputs, screeningsToInputs, withPsaMeasurement } from '@roadmap/health-core/mappings';
import { localDay, dayOf } from '@roadmap/health-core/merge';
import { planPsa } from '@roadmap/health-core/measurement-history';
import { unitSystemOf } from '@roadmap/health-core/units';
import type { HealthInputs, HealthResults, SuggestionInputs } from '@roadmap/health-core/types';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { readView } from '../../../ios/engine/my-data';
import { formsOf } from '../../../ios/engine/my-data-forms';
import { RoadmapStore } from '../storage/roadmap-store';
import { medicineInputs, planForms } from '../lib/plan-forms';
import { NOW, RECORDS } from './plan-records.fixture';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

/** What a person sees from one plan, in parts compared one by one. */
type Parts = Record<string, unknown>;

const suggestionsOf = (results: HealthResults) => results.suggestions.map((s, order) =>
  ({ order, id: s.id, priority: s.priority, category: s.category, title: s.title, description: s.description }));
const basisOf = (b: ReturnType<typeof planBasisOf>) => ({ screeningAge: b.screeningAge ?? null, weightMedTrigger: b.weightMedTrigger, lipidMarker: b.lipidMarker });

function parts(kept: SuggestionInputs | null, dropped: string[], results: HealthResults | null, basis: ReturnType<typeof planBasisOf> | null,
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

/** HealthTool.tsx's plan, on what its store hands it (HealthTool.tsx: `confirmed`, `effectiveInputs`, `inputDay`,
 *  `planInputs`, `pressureDays`, the results memo, `forms`). Units: the record's; per-field chips are device state, none here. */
async function webPlan(file: RoadmapFile) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const inputs: Partial<HealthInputs> = store.getPrefillInputs();
  const latest = store.loadLatestMeasurements();
  const previous = latest.previousMeasurements;
  const history = store.loadAllHistory();
  const unitSystem = unitSystemOf(file.profile);
  const { waistCm: _w, systolicBp: _s, diastolicBp: _d, ...confirmed } = inputs;
  const effective = mergeLongitudinalInputs(confirmed, previous);
  const inputDay = (field: keyof HealthInputs, metric: string) => {
    const saved = previous.find((m) => m.metricType === metric);
    return (confirmed as Partial<HealthInputs>)[field] !== undefined || !saved ? null : dayOf(saved.recordedAt);
  };
  const planInputs = withLabEgfr(effective, inputDay('creatinine', 'creatinine'), labEgfrOf(store.loadLabValues()), localDay(new Date()));
  const today = localDay(new Date());
  const pressureDays = { systolicBp: inputDay('systolicBp', 'systolic_bp') ?? today, diastolicBp: inputDay('diastolicBp', 'diastolic_bp') ?? today };
  let kept: SuggestionInputs | null = null, results: HealthResults | null = null, basis: ReturnType<typeof planBasisOf> | null = null;
  let dropped: string[] = [], fieldErrors: Record<string, string> | null = null;
  if (planInputs.heightCm) {
    const validation = validateHealthInputs(planInputs, pressureDays);
    fieldErrors = validation.errors ? convertValidationErrorsToUnits(getValidationErrors(validation.errors), unitSystem) : null;
    dropped = [...new Set(validation.errors?.issues.map((i) => String(i.path[0])) ?? [])];
    kept = planInputsFrom(planInputs, validation);
    if (kept) {
      const now = new Date();
      const screenings = screeningsToInputs(latest.screenings);
      results = calculateHealthResults(kept, unitSystem, medicationsToInputs(latest.medications),
        withPsaMeasurement(screenings, planPsa(history, now, screenings)), {}, now);
      basis = planBasisOf(kept, results, now);
    }
  }
  const forms = planForms({ ...medicineInputs(effective), medications: latest.medications, screenings: latest.screenings, planBasis: basis, sex: inputs.sex, unitOverrides: {}, unitSystem });
  return { parts: parts(kept, dropped, results, basis, forms), fieldErrors };
}

/** The engine's plan: the record read as entry.ts reads it (readView), computePlan, and the forms beside it. */
function enginePlan(file: RoadmapFile, now = NOW) {
  const view = readView(JSON.stringify(file), now, 'test-device');
  let plan: Plan | null = null, error: string | null = null;
  try { plan = computePlan(view, new Date(now), {}); } catch (e) { if (!(e instanceof PlanError)) throw e; error = e.message; }
  const forms = formsOf(view, now, {}, plan);
  if (!plan) return { parts: parts(null, [], null, null, forms), error };
  const kept = { ...plan.inputs, ...(plan.pressureOrder ? { pressureOrder: true } : {}) } as SuggestionInputs;
  return { parts: parts(kept, plan.excluded, plan.results, planBasisOf(plan.inputs as HealthInputs, plan.results, new Date(plan.generatedAt)), forms), error };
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
