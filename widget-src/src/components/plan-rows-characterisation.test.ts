// US-62 AC49 (characterisation, written on main's code before the plan rows moved to health-core): every row
// My health draws (MyDataRows.tsx rowModels, over the rows planTopics names) and the plan tiles each row's page
// shows (ValuePage's map), for the records the plan characterisation uses. The plan's inputs are built as
// HealthTool.tsx builds them (its store, mergeLongitudinalInputs, withLabEgfr, planFromInputs), the tiles,
// series and eGFR day as usePlanRows works them out, the grading as InputPanel's rowCtx. No unit chip is
// switched; Lp(a) reads its default unit. Run under TZ=UTC, America/Los_Angeles and Pacific/Auckland: one
// snapshot for all three.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { labEgfrOf, withLabEgfr } from '@roadmap/health-core/plan';
import { planFromInputs } from '@roadmap/health-core/plan-from-inputs';
import { BLOOD_TEST_METRICS, medicationsToInputs, mergeLongitudinalInputs, screeningsToInputs, VITAL_METRICS } from '@roadmap/health-core/mappings';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { gradingOf, rowGradeContext } from '@roadmap/health-core/row-grade';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { planTopics } from '@roadmap/health-core/plan-topics';
import { type HealthInputs, type HealthResults, isSex } from '@roadmap/health-core/types';
import { unitSystemOf, type MetricType } from '@roadmap/health-core/units';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import type { PlanBasis } from '@roadmap/health-core/plan-basis';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { RoadmapStore } from '../storage/roadmap-store';
import { effectiveLpaUnit } from '../lib/lpa-unit';
import type { ApiLabValue } from '../lib/api-types';
import { rowModels, subjectKey, type RowModel } from './MyDataRows';
import { TILE_PAGES } from '@roadmap/health-core/plan-rows';
import { NOW, RECORDS } from './plan-records.fixture';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

/** Each topic's rows as the web draws them, and the tiles each row's page shows. */
async function drawnRows(file: RoadmapFile) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const inputs: Partial<HealthInputs> = store.getPrefillInputs();
  const latest = store.loadLatestMeasurements();
  const previous = latest.previousMeasurements;
  const history = store.loadAllHistory();
  const labValues = store.loadLabValues();
  const unitSystem = unitSystemOf(file.profile);
  // HealthTool.tsx: `confirmed`, `effectiveInputs`, `inputDay`, `planInputs`, `pressureDays`, the results memo.
  const { waistCm: _w, systolicBp: _s, diastolicBp: _d, ...confirmed } = inputs;
  const effective = mergeLongitudinalInputs(confirmed, previous);
  const inputDay = (field: keyof HealthInputs, metric: string) => {
    const saved = previous.find((m) => m.metricType === metric);
    return (confirmed as Partial<HealthInputs>)[field] !== undefined || !saved ? null : dayOf(saved.recordedAt);
  };
  const today = localDay(new Date());
  const planInputs = withLabEgfr(effective, inputDay('creatinine', 'creatinine'), labEgfrOf(labValues), today);
  const pressureDays = { systolicBp: inputDay('systolicBp', 'systolic_bp') ?? today, diastolicBp: inputDay('diastolicBp', 'diastolic_bp') ?? today };
  let results: HealthResults | null = null, basis: PlanBasis | null = null;
  if (planInputs.heightCm) {
    const now = new Date();
    ({ results, basis } = planFromInputs({
      inputs: planInputs, pressureDays, unitSystem, medications: medicationsToInputs(latest.medications),
      screenings: screeningsToInputs(latest.screenings, now), psaRows: history, unitOverrides: {}, now,
    }));
  }
  // usePlanRows.ts: the tiles, the series and the eGFR's day and source.
  const sex = isSex(inputs.sex) ? inputs.sex : undefined;
  const tiles = results ? statTiles(results, { unitSystem, unitOverrides: {}, sex }) : [];
  const series = store.loadDerivedSeries({ heightCm: inputs.heightCm, sex: inputs.sex, birthYear: inputs.birthYear, birthMonth: inputs.birthMonth });
  const egfrFromLab = !!(results?.eGFRFromLab || results?.limits?.labEgfr);
  const egfrDay = egfrFromLab ? planInputs.labEgfrDate : results?.eGFR !== undefined ? planInputs.creatinineDay ?? today : undefined;
  const egfrCurrent = egfrDay ? { day: egfrDay, source: egfrFromLab ? 'lab' as const : 'calculated' as const } : null;
  // InputPanel.tsx's rowCtx, no unit chip switched; MyHealth.tsx's layout and rows.
  const lpa = effectiveLpaUnit(undefined, undefined, unitSystem);
  const ctx = { ...rowGradeContext(gradingOf(effective, new Date()), basis), unitOf: (m: MetricType) => (m === 'lpa' ? lpa : unitSystem) };
  const labs = labValues as unknown as ApiLabValue[];
  const layout = planTopics([], { medications: [], screenings: [] }, {
    formFull: true, derived: { whtr: series.whtr.length > 0, nonHdl: tiles.some((t) => t.key === 'nonHdl'), egfr: tiles.some((t) => t.key === 'egfr') && !!egfrCurrent },
    weightAskedWithHeight: false, labValues: labs, deviceHealth: false, screeningNote: false,
  });
  const model = rowModels({
    ctx, labs, tiles, series, egfrCurrent,
    vitals: history.filter((r) => VITAL_METRICS.includes(r.metricType)), blood: history.filter((r) => BLOOD_TEST_METRICS.includes(r.metricType)),
  });
  const print = (r: RowModel) => ({ ...r, pageTiles: (TILE_PAGES[subjectKey(r.subject)] ?? []).flatMap((key) => tiles.filter((t) => t.key === key).map((t) => t.key)) });
  if (layout.kind !== 'topics') throw new Error('the form is full');
  return Object.fromEntries(layout.topics.map((t) => [t.topic, t.rows.map(model).filter((r): r is RowModel => r !== null).map(print)]));
}

describe('My health rows built from the plan, as the web draws them on main (US-62 AC49)', () => {
  it.each(Object.keys(RECORDS))('%s', async (name) => {
    await expect(JSON.stringify(await drawnRows(RECORDS[name]()), null, 1))
      .toMatchFileSnapshot(`./__snapshots__/plan-rows-characterisation.${name}.json`);
  });
});
