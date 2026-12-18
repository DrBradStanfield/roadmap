// @vitest-environment jsdom
/**
 * SH-PLAN-3 (characterisation, written on main's code): the medicine questions' answers on the web page and in
 * the iPhone engine, for the plan fixture records (plan-records.fixture.ts).
 * (A) For every answer either client offers (each pickable option but the one recorded), whether that drug's
 * cascade runs (the flag health-core's medicationWrites is called with) and what the answer writes, in order.
 * Web: InputPanel's medicine slots drawn and each select changed; its writes are onMedicationChange's calls.
 * Engine: my-data-forms.ts applyFormEdit, its writes the save calls.
 * (B) The intro the web draws under each medicine title, and the intro health-core's planForms builds for that
 * section with HealthTool's unit rule (a field's chip, else the record's units), with no chip, every chip
 * switched, and each chip switched alone. Since US-30 AC13 InputPanel is handed those forms, as HealthTool hands
 * them, and draws their intro; the snapshots, written before, pin that the drawn sentence did not change.
 * The web side is built as plan-characterisation.test.ts's webPlan builds it (HealthTool's steps over its store).
 * Each record's table is pinned in a file snapshot; `differ` lists every answer where the clients part.
 * Run under TZ=UTC, America/Los_Angeles and Pacific/Auckland: one snapshot for all three.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { MedicationInputs } from '@roadmap/health-core/types';
import type { HealthInputs } from '@roadmap/health-core/types';
import { labEgfrOf, withLabEgfr } from '@roadmap/health-core/plan';
import { planFromInputs } from '@roadmap/health-core/plan-from-inputs';
import { medicationsToInputs, mergeLongitudinalInputs, METRIC_TO_FIELD, screeningsToInputs } from '@roadmap/health-core/mappings';
import { localDay, dayOf } from '@roadmap/health-core/merge';
import { unitSystemOf, type UnitSystem } from '@roadmap/health-core/units';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { medicineInputs, planForms } from '@roadmap/health-core/plan-forms';
import { MEDICATION_TEXT } from '@roadmap/health-core/medication-form';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { readView } from '../../../ios/engine/my-data';
import { applyFormEdit } from '../../../ios/engine/my-data-forms';
import { formsOf } from '../../../packages/health-core/src/record-forms';
import { RoadmapStore } from '../storage/roadmap-store';
import { InputPanel } from './InputPanel';
import type { FormSlots, Placement } from './MyHealth';
import { NOW, RECORDS } from './plan-records.fixture';

/** Every medicationWrites call, by either client: the answer and whether its cascade runs. */
const calls = vi.hoisted(() => [] as Array<{ field: string; value: string; cascade: boolean }>);
vi.mock('@roadmap/health-core/medication-form', async (importOriginal) => {
  const real = await importOriginal<typeof import('@roadmap/health-core/medication-form')>();
  return { ...real, medicationWrites: (meds: MedicationInputs, cascade: boolean, field: string, value: string) => {
    calls.push({ field, value, cascade });
    return real.medicationWrites(meds, cascade, field, value);
  } };
});
vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });
afterEach(cleanup);

/** One answer's result on one client: the cascade flag (null when health-core was not called) and the writes. */
interface Answer { cascade: boolean | null; writes: string[] }
const write = (key: string, drug: string, dose: number | null, unit: string | null) => `${key}=${drug}${dose === null ? '' : ` ${dose}${unit ?? ''}`}`;

/** HealthTool's store, inputs and plan basis for the record (plan-characterisation.test.ts's webPlan). */
async function webSide(file: RoadmapFile) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const inputs: Partial<HealthInputs> = store.getPrefillInputs();
  const latest = store.loadLatestMeasurements();
  const previous = latest.previousMeasurements;
  const unitSystem = unitSystemOf(file.profile);
  const { waistCm: _w, systolicBp: _s, diastolicBp: _d, ...confirmed } = inputs;
  const effective = mergeLongitudinalInputs(confirmed, previous);
  const inputDay = (field: keyof HealthInputs, metric: string) => {
    const saved = previous.find((m) => m.metricType === metric);
    return (confirmed as Partial<HealthInputs>)[field] !== undefined || !saved ? null : dayOf(saved.recordedAt);
  };
  const planInputs = withLabEgfr(effective, inputDay('creatinine', 'creatinine'), labEgfrOf(store.loadLabValues()), localDay(new Date()));
  const basis = planInputs.heightCm ? planFromInputs({
    inputs: planInputs, unitSystem, medications: medicationsToInputs(latest.medications),
    screenings: screeningsToInputs(latest.screenings, new Date()), psaRows: store.loadAllHistory(), unitOverrides: {}, now: new Date(),
  }).basis : null;
  return { inputs, effective, basis, medications: latest.medications, screenings: latest.screenings, unitSystem };
}
type Web = Awaited<ReturnType<typeof webSide>>;

/** The questions HealthTool builds for the record with these unit chips (by field). */
const formsFor = (web: Web, chips: Record<string, UnitSystem>) => planForms({ ...medicineInputs(web.effective), medications: medicationsToInputs(web.medications),
  screenings: screeningsToInputs(web.screenings), planBasis: web.basis, sex: web.inputs.sex, unitFor: (metric) => chips[METRIC_TO_FIELD[metric]] ?? web.unitSystem });

/** InputPanel's two medicine slots, drawn with these unit chips (by field). */
function drawMedicines(web: Web, chips: Record<string, UnitSystem>, onMedicationChange = vi.fn()) {
  const props = {
    children: (form: FormSlots) => {
      const place: Placement = { on: () => null, in: () => null, noteShown: () => true };
      return <>{form.lipidMedications(place)}{form.weightMedications(place)}</>;
    },
    inputs: web.inputs, onChange: vi.fn(), errors: {}, unitSystem: web.unitSystem,
    unitOverrides: chips, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: web.medications, onMedicationChange, screenings: web.screenings, onScreeningChange: vi.fn(),
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true }, planBasis: web.basis, forms: formsFor(web, chips), grading: {},
  };
  return render(<InputPanel {...(props as unknown as Parameters<typeof InputPanel>[0])}/>);
}

/** (A) on the web: every select's every pickable option but the recorded one, changed in turn. */
function webAnswers(web: Web): Record<string, Answer> {
  const saved = vi.fn();
  const view = drawMedicines(web, {}, saved);
  const out: Record<string, Answer> = {};
  for (const select of Array.from(view.container.querySelectorAll('select'))) {
    for (const option of Array.from(select.options)) {
      if (option.disabled || option.value === select.value || option.value.startsWith('__')) continue;
      calls.length = 0; saved.mockClear();
      fireEvent.change(select, { target: { value: option.value } });
      const call = calls[0];
      out[`${call?.field ?? select.id}=${option.value}`] = {
        cascade: call ? call.cascade : null,
        writes: saved.mock.calls.map(([k, d, v, u]) => write(k, d, v, u)),
      };
    }
  }
  view.unmount();
  return out;
}

/** (A) in the engine: every choice the iPhone's record medicine form offers but the recorded one, through applyFormEdit
 *  and health-core's record write (US-77). It runs no cascade; its writes are the medicine rows the answer changed. */
function engineAnswers(file: RoadmapFile): Record<string, Answer> {
  const view = readView(JSON.stringify(file), NOW, 'test-device');
  const forms = formsOf(view, NOW);
  const out: Record<string, Answer> = {};
  const rowText = (m: RoadmapFile['medications'][number]) => write(m.medicationKey, m.drugName, m.doseValue ?? null, m.doseUnit ?? null);
  const before = new Set(view.medications.map(rowText));
  for (const field of forms.medications.flatMap((s) => s.groups.flatMap((g) => g.fields))) {
    if (field.kind !== 'choice') continue;
    for (const option of field.options) {
      if (option.disabled || option.value === field.value) continue;
      const outcome = applyFormEdit(view, { kind: 'medicationField', field: field.key, value: option.value }, NOW);
      out[`${field.key}=${option.value}`] = outcome.ok
        ? { cascade: null, writes: outcome.file.medications.map(rowText).filter((w) => !before.has(w)) }
        : { cascade: null, writes: [`refused: ${outcome.reason}`] };
    }
  }
  return out;
}

/** (B) the intro the web draws under each medicine title, and the one planForms builds with HealthTool's unit rule. */
function intros(web: Web, chips: Record<string, UnitSystem>) {
  const view = drawMedicines(web, chips);
  const drawn: Record<string, string> = {};
  for (const section of Array.from(view.container.querySelectorAll('section'))) {
    const title = section.querySelector('h4')?.textContent ?? '';
    const id = title === MEDICATION_TEXT.lipidTitle ? 'lipid-medications' : title === MEDICATION_TEXT.weightTitle ? 'weight-medications' : title;
    drawn[id] = section.querySelector('.health-section-desc')?.textContent ?? '';
  }
  view.unmount();
  const built = Object.fromEntries(formsFor(web, chips).medications.map((s) => [s.id, s.intro]));
  return { drawn, built };
}

/** The chip settings (B) runs: none, every chip switched, and each chip switched alone. */
function chipSettings(system: UnitSystem): Array<[string, Record<string, UnitSystem>]> {
  const other: UnitSystem = system === 'si' ? 'conventional' : 'si';
  const fields = [...new Set(Object.values(METRIC_TO_FIELD))];
  return [['none', {}], ['all', Object.fromEntries(fields.map((f) => [f, other]))], ...fields.map((f): [string, Record<string, UnitSystem>] => [f, { [f]: other }])];
}

describe('the medicine answers on the web page, as built on main (SH-PLAN-3)', () => {
  it.each(Object.keys(RECORDS))('%s', async (name) => {
    const file = RECORDS[name]();
    const web = await webSide(file);
    const introDiffer: Record<string, unknown> = {};
    let shown: Record<string, string> = {};
    for (const [setting, chips] of chipSettings(web.unitSystem)) {
      const { drawn, built } = intros(web, chips);
      if (setting === 'none') shown = drawn;
      for (const id of new Set([...Object.keys(drawn), ...Object.keys(built)])) {
        if (drawn[id] !== built[id]) introDiffer[`${setting}:${id}`] = { drawn: drawn[id] ?? null, built: built[id] ?? null };
      }
    }
    // The web's gating and cascades as on main: which questions show for this record, and what each answer writes.
    const printed = { introDiffer, web: webAnswers(web), intros: shown };
    await expect(JSON.stringify(printed, null, 1)).toMatchFileSnapshot(`./__snapshots__/medicine-answers.${name}.json`);
  });
});

// US-77 AC11: the iPhone's record form asks every medicine class of every person, whatever the record's values,
// and an answer writes that class's own row and nothing of another class (no cascade).
const RECORD_CLASSES = ['statin', 'ezetimibe', 'bempedoic_acid', 'pcsk9i', 'glp1', 'sglt2i'];
describe('the medicine answers on the iPhone: every class for every person, one row per answer (US-77 AC11)', () => {
  it.each(Object.keys(RECORDS))('%s', (name) => {
    const file = RECORDS[name]();
    const answers = engineAnswers(file);
    const fields = new Set(Object.keys(answers).map((k) => k.split('=')[0]));
    // Each class's question, and a dose question for a class with a drug recorded.
    const classOf = (field: string) => RECORD_CLASSES.find((c) => field === c || field.startsWith(`${c}_`));
    expect(RECORD_CLASSES.filter((c) => fields.has(c))).toEqual(RECORD_CLASSES);
    for (const [key, answer] of Object.entries(answers)) {
      const cls = classOf(key.split('=')[0]);
      expect(cls, key).toBeDefined();
      expect(answer.cascade, key).toBeNull();
      // Its own class's row, and the reset of that class's step-up answer the form's rule clears with it (AC1).
      for (const w of answer.writes) expect(w.startsWith(`${cls}=`) || w.startsWith(`${cls}_escalation=`), `${key}: ${w}`).toBe(true);
      expect(answer.writes.filter((w) => w.startsWith(`${cls}=`)).length, key).toBeLessThanOrEqual(1);
    }
  });
});
