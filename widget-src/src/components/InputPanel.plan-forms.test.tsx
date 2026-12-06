// @vitest-environment jsdom
/**
 * US-62 AC40: My health draws a question part only where HealthTool's forms (health-core plan-forms.ts)
 * name its section, and draws what InputPanel's renderer for it returns. If a renderer draws a
 * section the forms do not name, the question is dropped from the page; if the forms name one the
 * renderer does not draw, a suggestion is placed on a question that is not there. For generated
 * records, every section a renderer draws is named by the forms, and every section they name is drawn.
 * Since US-30 AC13 InputPanel draws the medicine sections from the forms it is handed, and since US-30 AC14 the
 * screening sections too. Since the forms and InputPanel's old gates agree on every real record, these
 * comparisons cannot tell a read of the forms from a gate of its own; the last describe pins the read, with forms
 * that deliberately disagree with the eligibility rule. The screening sweep was written while InputPanel kept its
 * own screening gates (SH-PLAN-5); the rule itself now rests on the snapshot in
 * screening-sections-characterisation.test.tsx, written then.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { mulberry32 } from '@roadmap/health-core/plan-topics.fixtures';
import { medicationsToInputs, screeningsToInputs, type ApiMedication, type ApiScreening } from '@roadmap/health-core/mappings';
import type { HealthInputs } from '@roadmap/health-core/types';
import { InputPanel } from './InputPanel';
import type { PlanBasis } from '@roadmap/health-core/plan-basis';
import type { FormSlots, Placement } from './MyHealth';
import { medicineInputs, planForms, type PlanForms } from '@roadmap/health-core/plan-forms';
import { screeningForm } from '@roadmap/health-core/input-form';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));
afterEach(cleanup);

const AGES = [undefined, 15, 25, 30, 45, 50, 55, 65, 72, 76, 81, 86];
const SEXES = [undefined, 'male', 'female'] as const;
/** Screening answers that open, keep or close groups (lung past 80, DEXA, prostate). */
const SCREENING_ANSWERS: Array<[string, string]> = [
  ['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '25'], ['lung_screening', 'annual_ldct'], ['lung_last_date', '2025-01'],
  ['lung_result', 'abnormal'], ['colorectal_method', 'fit_annual'], ['prostate_discussion', 'will_screen'], ['dexa_screening', 'dexa_scan'],
];
const LIPIDS = ['apoB', 'ldlC', 'totalCholesterol', 'hdlC'] as const;
const WEIGHT = ['hba1c', 'triglycerides', 'weightKg'] as const;

interface Record { inputs: Partial<HealthInputs>; basis: Partial<PlanBasis> | null; screenings: ApiScreening[]; medications: ApiMedication[] }

function record(seed: number): Record {
  const r = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const age = pick(AGES);
  const inputs: Partial<HealthInputs> = { sex: pick(SEXES), ...(r() < 0.8 ? { heightCm: 170 } : null) };
  for (const k of LIPIDS) if (r() < 0.2) inputs[k] = 2;
  for (const k of WEIGHT) if (r() < 0.2) inputs[k] = k === 'weightKg' ? 90 : 40;
  const basis: Partial<PlanBasis> | null = r() < 0.1 ? null : {
    ...(age !== undefined ? { age, screeningAge: age } : null), // the screening questions read screeningAge (US-23 AC6c)
    lipidMarker: r() < 0.3 ? { kind: 'ldl', label: 'LDL-c', value: 3.5, target: 2.6, elevated: r() < 0.7 } : null,
    weightMedTrigger: r() < 0.3 ? { on: true, reasons: ['a BMI of 31'] } : { on: false, reasons: [] },
    ...(r() < 0.5 ? { bmi: 31 } : null),
  };
  const screenings = SCREENING_ANSWERS.filter(() => r() < 0.3).map(([screeningKey, value], i): ApiScreening => ({ id: `s${i}`, screeningKey, value, updatedAt: '' }));
  const medications: ApiMedication[] = r() < 0.3 ? [{ id: 'm0', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg', updatedAt: '' }] : [];
  return { inputs, basis, screenings, medications };
}

/** The sections InputPanel's renderers draw for the record: a renderer that returns anything draws its section. */
function drawn(rec: Record, forms: PlanForms = formsOf(rec)): string[] {
  let slots: FormSlots | null = null;
  const props = {
    children: (form: FormSlots) => { slots = form; return null; },
    inputs: rec.inputs, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: rec.medications, onMedicationChange: vi.fn(), screenings: rec.screenings, onScreeningChange: vi.fn(),
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true }, planBasis: rec.basis, forms, grading: {},
  };
  render(<InputPanel {...(props as unknown as Parameters<typeof InputPanel>[0])}/>);
  const form = slots as FormSlots | null;
  if (!form) throw new Error('InputPanel handed no slots');
  const place: Placement = { on: () => null, in: () => null, noteShown: () => true };
  const parts: Array<[string, unknown]> = [
    ['lipid-medications', form.lipidMedications(place)], ['weight-medications', form.weightMedications(place)],
    ['cancer-screening', form.screening(place)], ['bone-density', form.boneDensity(place)],
  ];
  return parts.filter(([, node]) => node !== null && node !== undefined && node !== false).map(([id]) => id).sort();
}

/** HealthTool's forms for the record, which it hands InputPanel. */
const formsOf = (rec: Record) => planForms({ ...medicineInputs(rec.inputs), medications: medicationsToInputs(rec.medications), screenings: screeningsToInputs(rec.screenings),
  planBasis: rec.basis, sex: rec.inputs.sex, unitFor: () => 'si' });

/** The sections HealthTool's forms name for the same record. */
function named(rec: Record): string[] {
  const forms = formsOf(rec);
  return [...forms.medications, ...forms.screenings].map(s => s.id).sort();
}

describe("US-62 AC40: HealthTool's forms name exactly the sections InputPanel's renderers draw", () => {
  const seeds = Array.from({ length: 300 }, (_, i) => i + 1);

  it('the generated records reach every section, drawn and not', () => {
    const all = seeds.map(seed => named(record(seed)));
    for (const id of ['lipid-medications', 'weight-medications', 'cancer-screening', 'bone-density']) {
      expect(all.some(ids => ids.includes(id)), `${id} named`).toBe(true);
      expect(all.some(ids => !ids.includes(id)), `${id} not named`).toBe(true);
    }
  });

  it.each(seeds)('seed %i: both ways', seed => {
    const rec = record(seed);
    expect(drawn(rec), JSON.stringify(rec)).toEqual(named(rec));
    // Cancer screening's note (US-62 AC41) stands exactly where neither screening section draws.
    expect(formsOf(rec).screeningNote !== null, JSON.stringify(rec)).toBe(!drawn(rec).some(id => SCREENING_IDS.includes(id)));
  });
});

const SCREENING_IDS = ['cancer-screening', 'bone-density'];
/** Answer sets that open or keep a group: lung past 80 (a stored LDCT answer, an abnormal CT), each group's own. */
const ANSWER_SETS: Array<Array<[string, string]>> = [
  [], [['lung_screening', 'annual_ldct']], [['lung_result', 'abnormal']], [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '25']],
  [['dexa_screening', 'dexa_scan']], [['prostate_discussion', 'will_screen']], [['colorectal_method', 'fit_annual']], [['cervical_method', 'hpv_every_5yr']],
];

describe('US-62 AC40, SH-PLAN-5: the screening sections at every age, sex and opening answer', () => {
  // Every whole age from 14 to 90 crosses each group's edges (25, 35, 40, 45, 50, 60, 80, 85); no age, and no plan.
  const ages: Array<number | undefined> = [undefined, ...Array.from({ length: 77 }, (_, i) => i + 14)];
  it.each(ANSWER_SETS.map((set, i) => [i, set] as const))('answer set %i', (_, set) => {
    const differ: string[] = [];
    for (const sex of SEXES) for (const age of [...ages, 'no plan' as const]) {
      const rec: Record = {
        inputs: { sex, heightCm: 170 }, medications: [],
        basis: age === 'no plan' ? null : age === undefined ? {} : { age, screeningAge: age },
        screenings: set.map(([screeningKey, value], i): ApiScreening => ({ id: `s${i}`, screeningKey, value, updatedAt: '' })),
      };
      const d = drawn(rec), n = named(rec).filter(id => SCREENING_IDS.includes(id));
      const noteShown = formsOf(rec).screeningNote !== null;
      if (JSON.stringify(d.filter(id => SCREENING_IDS.includes(id))) !== JSON.stringify(n) || noteShown === d.some(id => SCREENING_IDS.includes(id))) {
        differ.push(`${sex ?? 'no sex'} ${age ?? 'no age'}: drawn ${d.join('+') || 'none'}, forms ${n.join('+') || 'none'}, note ${noteShown}`);
      }
    }
    expect(differ).toEqual([]);
  });
});

describe('US-30 AC14: InputPanel draws the screening sections the forms hold, not its own eligibility', () => {
  const man = (age: number): Record => ({ inputs: { sex: 'male', heightCm: 170 }, basis: { age, screeningAge: age }, screenings: [], medications: [] });
  const screeningsDrawn = (rec: Record, forms: PlanForms) => drawn(rec, forms).filter(id => SCREENING_IDS.includes(id));
  const BOTH = ['bone-density', 'cancer-screening']; // sorted, as drawn and named return them

  it('an eligible man of 60 handed forms with no screening section draws neither', () => {
    const rec = man(60);
    expect(named(rec).filter(id => SCREENING_IDS.includes(id))).toEqual(BOTH); // the rule would draw both
    expect(screeningsDrawn(rec, { ...formsOf(rec), screenings: [] })).toEqual([]);
  });

  it('an ineligible man of 20 handed both sections draws both', () => {
    const rec = man(20);
    expect(named(rec).filter(id => SCREENING_IDS.includes(id))).toEqual([]); // the rule would draw neither
    expect(screeningsDrawn(rec, { ...formsOf(rec), screenings: screeningForm(60, 'male', {}), screeningNote: null })).toEqual(BOTH);
  });
});
