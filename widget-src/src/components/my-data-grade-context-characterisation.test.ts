// US-62 AC48 (characterisation, written on main's code before the shared grading-context move): the context a
// My data row is graded in, as the web builds it (HealthTool.tsx: the plan's basis and `grading`, which
// InputPanel.tsx's rowCtx carries) and as the iPhone engine builds it (my-data-forms.ts gradeContextOf over
// planOf), for the same records. The web side reads the record through its own store and runs the plan
// as HealthTool does; the engine side reads it as entry.ts does (readableView). Every field the row grading
// reads is recorded for each side; the snapshot pins both as on main, and any difference is pinned, not resolved.
// Run under TZ=UTC, America/Los_Angeles and Pacific/Auckland: one snapshot for all three.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { gradingOf, rowGradeContext } from '@roadmap/health-core/row-grade';
import { planBasisOf } from '@roadmap/health-core/plan-basis';
import { validateHealthInputs } from '@roadmap/health-core/validation';
import { planInputsFrom, withLabEgfr, labEgfrOf } from '@roadmap/health-core/plan';
import { medicationsToInputs, mergeLongitudinalInputs, screeningsToInputs, withPsaMeasurement } from '@roadmap/health-core/mappings';
import { localDay, dayOf } from '@roadmap/health-core/merge';
import { planPsa } from '@roadmap/health-core/measurement-history';
import { unitSystemOf } from '@roadmap/health-core/units';
import type { HealthInputs } from '@roadmap/health-core/types';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { readableView } from '../../../packages/health-core/src/readable-rows';
import { gradeContextOf, planOf } from '../../../ios/engine/my-data-forms';
import { RoadmapStore } from '../storage/roadmap-store';
import { NOW, RECORDS } from './my-data-records.fixture';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

/** The fixture's records, plus five this context turns on: a plan with no sex, an 18th birthday this
 *  month and one next month, a sex with no birth year, and a hand-edited sex the record cannot read.
 *  eighteenNextMonth and sexNoBirthYear came after the move; their snapshots were written on main's production code. */
const CASES: Record<string, () => RoadmapFile> = {
  ...RECORDS,
  noSexWithHeight: () => {
    const file = RECORDS.empty();
    return { ...file, profile: { ...file.profile, birthYear: 1975, heightCm: 170 } };
  },
  eighteenThisMonth: () => {
    const file = RECORDS.minor();
    return { ...file, profile: { ...file.profile, birthYear: 2008, birthMonth: 11 } };
  },
  eighteenNextMonth: () => {
    const file = RECORDS.minor();
    return { ...file, profile: { ...file.profile, birthYear: 2008, birthMonth: 12 } };
  },
  sexNoBirthYear: () => {
    const file = RECORDS.minor();
    const { birthYear: _y, birthMonth: _m, ...profile } = file.profile;
    return { ...file, profile };
  },
  handEditedSex: () => {
    const file = RECORDS.decade();
    return { ...file, profile: { ...file.profile, sex: 'Male' as unknown as 'male' } };
  },
};

/** What the row grading reads (row-grade.ts, row-target.ts): whom, and the plan's age, weight target and height. */
type Printed = { grading: { sex: unknown } | null; plan: { age: unknown; idealBodyWeight: unknown; heightCm: unknown } | null };
const print = (ctx: { grading: { sex?: unknown } | null; plan: { age?: unknown; idealBodyWeight?: unknown; heightCm?: unknown } | null }): Printed => ({
  grading: ctx.grading && { sex: ctx.grading.sex ?? null },
  plan: ctx.plan && { age: ctx.plan.age ?? null, idealBodyWeight: ctx.plan.idealBodyWeight ?? null, heightCm: ctx.plan.heightCm ?? null },
});

/** HealthTool.tsx's own steps, on what its store hands it. Units: the record's (the web follows the record's
 *  system; its per-field chips are device state, none here). */
async function webContext(file: RoadmapFile) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const inputs: Partial<HealthInputs> = store.getPrefillInputs();
  const latest = store.loadLatestMeasurements();
  const previous = latest.previousMeasurements;
  const history = store.loadAllHistory();
  const { waistCm: _w, systolicBp: _s, diastolicBp: _d, ...rest } = inputs;
  const confirmed: Partial<HealthInputs> = rest;
  const effective = mergeLongitudinalInputs(confirmed, previous);
  const inputDay = (field: keyof HealthInputs, metric: string) => {
    const saved = previous.find((m) => m.metricType === metric);
    return confirmed[field] !== undefined || !saved ? null : dayOf(saved.recordedAt);
  };
  const planInputs = withLabEgfr(effective, inputDay('creatinine', 'creatinine'), labEgfrOf(store.loadLabValues()), localDay(new Date()));
  const today = localDay(new Date());
  const pressureDays = { systolicBp: inputDay('systolicBp', 'systolic_bp') ?? today, diastolicBp: inputDay('diastolicBp', 'diastolic_bp') ?? today };
  let planBasis = null;
  if (planInputs.heightCm) {
    const calcInputs = planInputsFrom(planInputs, validateHealthInputs(planInputs, pressureDays));
    if (calcInputs) {
      const now = new Date();
      const screenings = screeningsToInputs(latest.screenings);
      const results = calculateHealthResults(calcInputs, unitSystemOf(file.profile), medicationsToInputs(latest.medications),
        withPsaMeasurement(screenings, planPsa(history, now, screenings)), {}, now);
      planBasis = planBasisOf(calcInputs, results, now);
    }
  }
  // HealthTool's grading and InputPanel's rowCtx, as they call health-core since the move.
  return rowGradeContext(gradingOf(effective, new Date()), planBasis);
}

function engineContext(file: RoadmapFile) {
  const view = readableView(file).file;
  return gradeContextOf(view, NOW, planOf(view, NOW, {}));
}

describe('My data grading context, web and iPhone engine, as built on main (US-62 AC48)', () => {
  it.each(Object.keys(CASES))('%s', async (name) => {
    const file = CASES[name]();
    await expect(JSON.stringify({ web: print(await webContext(file)), engine: print(engineContext(file)) }, null, 1))
      .toMatchFileSnapshot(`./__snapshots__/my-data-grade-context.${name}.json`);
  });
});
