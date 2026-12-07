// @vitest-environment jsdom
/**
 * US-25 AC8, US-06 — the web form and the iPhone app ask the same questions.
 * The iPhone app renders health-core's medicationForm and screeningForm; the
 * web form (InputPanel) takes its words, options and write rules from the same
 * module. For a handful of states this renders the web form and checks that
 * its visible labels, intros, notes, hints and select options are exactly the
 * descriptions' for the same state, so the two clients cannot drift.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { LIPID_MEDS_IN_STEPS, type LipidMarker } from '@roadmap/health-core/suggestions';
import { screeningForm, screeningMonths, type FormSection } from '@roadmap/health-core/input-form';
import { medicationForm } from '@roadmap/health-core/medication-form';
import { localDay } from '@roadmap/health-core/merge';
import { medicationsToInputs, screeningsToInputs, type ApiMedication, type ApiScreening } from '@roadmap/health-core/mappings';
import type { HealthInputs } from '@roadmap/health-core/types';
import { InputPanel } from './InputPanel';
import { withForms } from '../testing/panel-forms';
import type { PlanBasis } from '@roadmap/health-core/plan-basis';
import { MY_HEALTH_PROPS } from '../testing/my-health-props';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

afterEach(cleanup);
// InputPanel reads the phone breakpoint (US-62 AC8); jsdom has no matchMedia. Desktop unless a test sets `phone`.
let phone = false;
vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width') ? phone : !phone, media: q, addEventListener() {}, removeEventListener() {} }));
afterEach(() => { phone = false; });

interface State {
  sex?: 'male' | 'female';
  inputs?: Partial<HealthInputs>;
  basis: Partial<PlanBasis>;
  screenings?: Record<string, string>;
  medications?: [string, string, number?][];
}

const screeningRows = (s: Record<string, string> = {}): ApiScreening[] =>
  Object.entries(s).map(([screeningKey, value], i) => ({ id: `s${i}`, screeningKey, value, updatedAt: '' }));
const medicationRows = (m: [string, string, number?][] = []): ApiMedication[] =>
  m.map(([medicationKey, drugName, dose], i) => ({ id: `m${i}`, medicationKey, drugName, doseValue: dose ?? null, doseUnit: dose ? 'mg' : null, updatedAt: '' }));

function renderPanel(state: State): HTMLElement {
  const inputs = { sex: state.sex, heightCm: 178, birthYear: 1970, birthMonth: 1, ...state.inputs };
  const props = {
    ...MY_HEALTH_PROPS,
    inputs, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: medicationRows(state.medications), onMedicationChange: vi.fn(),
    screenings: screeningRows(state.screenings), onScreeningChange: vi.fn(),
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true }, planBasis: { screeningAge: state.basis.age, ...state.basis }, grading: {},
  };
  return render(<InputPanel {...(withForms(props) as unknown as Parameters<typeof InputPanel>[0])} />).container;
}

/** The web's select id for a field key. */
const selectId = (key: string) => ({
  statin: 'statin-name', glp1: 'glp1-name', sglt2i: 'sglt2i-name', endometrial_abnormal_bleeding: 'endometrial-bleeding',
}[key] ?? key.replace(/_/g, '-'));
const texts = (root: Element, selector: string) => [...root.querySelectorAll(selector)].map(el => el.textContent);

/** The web card for each described section matches it: title, intro, notes, labels, hints, options, values. */
function expectParity(container: HTMLElement, sections: FormSection[]) {
  const cards = [...container.querySelectorAll('.section-card')];
  for (const section of sections) {
    // Cancer screening's card has no title of its own: My health's topic heading names it (US-62 AC17).
    // A group's plain label under its topic (US-62 AC20) or a card's own title.
    const card = cards.find(c => c.querySelector('h3.health-section-title, h4.mh-group-label')?.textContent === section.title
      || (section.id === 'cancer-screening' && c.querySelector('.health-section-desc')?.textContent?.trim() === section.intro));
    expect(card, section.title).toBeDefined();
    expect(card!.querySelector('.health-section-desc')!.textContent!.trim()).toBe(section.intro);
    expect(texts(card!, 'h4:not(.mh-group-label)')).toEqual(section.groups.filter(g => g.title).map(g => g.title));
    expect(texts(card!, '.screening-notice, .screening-age-message').map(t => t!.trim())).toEqual(section.groups.flatMap(g => g.notes));
    const fields = section.groups.flatMap(g => g.fields);
    // A dose select sits beside its drug under the drug's one label.
    expect(texts(card!, 'label')).toEqual(fields.filter(f => !('key' in f && f.key.endsWith('_dose'))).map(f => f.label));
    expect(texts(card!, '.med-step-hint, .field-hint')).toEqual(fields.flatMap(f => ('hint' in f && f.hint ? [f.hint] : [])));
    for (const field of fields) {
      if (field.kind === 'month') {
        // One select of the months the iPhone offers (US-06 AC16), holding the record's month.
        const month = card!.querySelector<HTMLSelectElement>(`select#${field.key}`);
        expect(month, field.key).not.toBeNull();
        expect(month!.value, field.key).toBe(field.value);
        expect([...month!.querySelectorAll('optgroup option')].map(o => (o as HTMLOptionElement).value).sort(), field.key)
          .toEqual(screeningMonths(field.when, localDay(new Date())));
      }
      if (field.kind !== 'choice') continue;
      const select = card!.querySelector<HTMLSelectElement>(`#${selectId(field.key)}`);
      expect(select, field.key).not.toBeNull();
      // An answer off the list sits under a fixed key on the web, never its own text (US-09 AC7l): it stands for the field's value.
      const answer = (key: string) => (key === 'recorded-off-list' ? field.value : key);
      expect([...select!.options].map(o => ({ value: answer(o.value), label: o.textContent, ...(o.disabled ? { disabled: true } : null) })), field.key)
        .toEqual(field.options);
      expect(answer(select!.value), field.key).toBe(field.value);
    }
  }
}

describe('US-25 AC8, US-06 — the web screening cards are screeningForm', () => {
  const cases: Array<[string, number, 'male' | 'female', Record<string, string>]> = [
    ['woman of 30', 30, 'female', {}],
    ['woman of 50, FIT, dated, abnormal, follow-up scheduled', 50, 'female', {
      colorectal_method: 'fit_annual', colorectal_last_date: '2025-03', colorectal_result: 'abnormal', colorectal_followup_status: 'scheduled',
    }],
    ['man of 60, former smoker, 25 pack-years, annual LDCT', 60, 'male', {
      lung_smoking_history: 'former_smoker', lung_pack_years: '25', lung_screening: 'annual_ldct',
    }],
    ['US-07 AC1f: man of 60, 15 pack-years, abnormal LDCT recorded', 60, 'male', {
      lung_smoking_history: 'former_smoker', lung_pack_years: '15', lung_screening: 'annual_ldct', lung_last_date: '2025-01', lung_result: 'abnormal',
    }],
    ['US-07 AC1g: man of 81, abnormal LDCT recorded', 81, 'male', {
      lung_smoking_history: 'former_smoker', lung_pack_years: '25', lung_screening: 'annual_ldct', lung_last_date: '2025-01', lung_result: 'abnormal',
    }],
    ['US-07 AC1g: man of 81, normal LDCT recorded', 81, 'male', {
      lung_smoking_history: 'former_smoker', lung_pack_years: '25', lung_screening: 'annual_ldct', lung_last_date: '2025-01', lung_result: 'normal',
    }],
    ['man of 55 who will screen', 55, 'male', { prostate_discussion: 'will_screen' }],
    ['man of 72, DEXA osteoporosis', 72, 'male', {
      dexa_screening: 'dexa_scan', dexa_last_date: '2024-06', dexa_result: 'osteoporosis', dexa_followup_status: 'completed',
    }],
  ];
  it.each(cases)('%s', (_name, age, sex, screenings) => {
    const container = renderPanel({ sex, basis: { age }, screenings });
    const sections = screeningForm(age, sex, screeningsToInputs(screeningRows(screenings)));
    expect(sections.length).toBeGreaterThan(0);
    expectParity(container, sections);
  });

  it('US-07 AC1g: at 81 the web shows an abnormal LDCT\'s follow-up, keeps the group for any LDCT answer, and none without one', () => {
    const lung = { lung_smoking_history: 'former_smoker', lung_pack_years: '25', lung_screening: 'annual_ldct', lung_last_date: '2025-01' };
    expect(renderPanel({ sex: 'male', basis: { age: 81 }, screenings: { ...lung, lung_result: 'abnormal' } }).querySelector('#lung-followup-status')).not.toBeNull();
    cleanup();
    // Review of commit 5, R2: a stored LDCT answer keeps the group past 80, so the result can be put back.
    expect(renderPanel({ sex: 'male', basis: { age: 81 }, screenings: { ...lung, lung_result: 'normal' } }).querySelector('#lung-result')).not.toBeNull();
    cleanup();
    expect(renderPanel({ sex: 'male', basis: { age: 81 }, screenings: { lung_smoking_history: 'former_smoker', lung_pack_years: '25' } }).querySelector('#lung-smoking-history')).toBeNull();
  });

  it('US-07 AC1f: below 20 pack-years the web still shows a recorded abnormal LDCT\'s follow-up', () => {
    const container = renderPanel({ sex: 'male', basis: { age: 60 }, screenings: {
      lung_smoking_history: 'former_smoker', lung_pack_years: '15', lung_screening: 'annual_ldct', lung_last_date: '2025-01', lung_result: 'abnormal',
    } });
    expect(container.querySelector('#lung-followup-status')).not.toBeNull();
    cleanup();
    const none = renderPanel({ sex: 'male', basis: { age: 60 }, screenings: { lung_smoking_history: 'former_smoker', lung_pack_years: '15' } });
    expect(none.querySelector('#lung-screening')).toBeNull();
    cleanup();
    // Review R4: after "Not yet started" the question stays, so LDCT can be picked again.
    const notYet = renderPanel({ sex: 'male', basis: { age: 60 }, screenings: { lung_smoking_history: 'former_smoker', lung_pack_years: '15', lung_screening: 'not_yet_started' } });
    expect(notYet.querySelector('#lung-screening')).not.toBeNull();
  });

  it('US-07 AC1k: with no sex at 86, the web draws the cancer card only while a group shows, as screeningForm does', () => {
    const lung = { lung_smoking_history: 'former_smoker', lung_pack_years: '25', lung_screening: 'annual_ldct' };
    expectParity(renderPanel({ basis: { age: 86 }, screenings: lung }), screeningForm(86, undefined, screeningsToInputs(screeningRows(lung))));
    cleanup();
    const intro = screeningForm(85, undefined, {})[0].intro;
    expect(renderPanel({ basis: { age: 85 } }).textContent).toContain(intro);
    cleanup();
    expect(renderPanel({ basis: { age: 86 } }).textContent).not.toContain(intro);
  });
});

describe('US-25 AC8, US-06 — the web medication cards are medicationForm', () => {
  const ldl: LipidMarker = { kind: 'ldl', label: 'LDL-c', value: 3.5, target: 2.6, elevated: true };
  const off = { on: false, reasons: [] };
  const cases: Array<[string, State]> = [
    ['flat cholesterol card with a lipid value', { sex: 'male', inputs: { ldlC: 2 }, basis: { age: 56, lipidMarker: null, weightMedTrigger: off } }],
    ['lipid cascade with a statin recorded', {
      sex: 'male', inputs: { ldlC: 3.5 }, basis: { age: 56, lipidMarker: ldl, weightMedTrigger: off }, medications: [['statin', 'atorvastatin', 20]],
    }],
    ['lipid cascade with a legacy answer and no dose', {
      sex: 'male', inputs: { ldlC: 3.5 }, basis: { age: 56, lipidMarker: ldl, weightMedTrigger: off },
      medications: [['statin', 'rosuvastatin'], ['ezetimibe', 'tier_1'], ['statin_escalation', 'not_tolerated']],
    }],
    ['weight cascade on', {
      sex: 'male', inputs: { weightKg: 100, hba1c: 45 },
      basis: { age: 56, bmi: 31.6, lipidMarker: null, weightMedTrigger: { on: true, reasons: ['an HbA1c of 45 mmol/mol'] } },
      medications: [['glp1', 'tirzepatide', 5], ['glp1_escalation', 'not_yet']],
    }],
  ];
  it.each(cases)('%s', (_name, state) => {
    const container = renderPanel(state);
    const inputs = { heightCm: 178, ...state.inputs };
    const sections = medicationForm(medicationsToInputs(medicationRows(state.medications)), {
      lipidMarker: state.basis.lipidMarker ?? null,
      weightMedTrigger: state.basis.weightMedTrigger!,
      bmi: state.basis.bmi,
      hasLipidInput: inputs.ldlC !== undefined,
      hasWeightInput: inputs.hba1c !== undefined || inputs.weightKg !== undefined,
      unitFor: () => 'si',
    });
    expect(sections.length).toBeGreaterThan(0);
    expectParity(container, sections);
  });
});

// US-73 AC6: the web card says Brad's medicines sentence, no food list (Brad 2026-11-05).
it('the cholesterol medicines intro ends with the medicines sentence on the web', () => {
  const ldl: LipidMarker = { kind: 'ldl', label: 'LDL-c', value: 3.5, target: 2.6, elevated: true };
  const container = renderPanel({ sex: 'male', inputs: { ldlC: 3.5 }, basis: { age: 56, lipidMarker: ldl, weightMedTrigger: { on: false, reasons: [] } } });
  const card = [...container.querySelectorAll('.section-card')].find(c => c.querySelector('.mh-group-label')?.textContent === 'Your cholesterol medications');
  const intro = card!.querySelector('.health-section-desc')!.textContent!.trim();
  expect(intro.endsWith(`. ${LIPID_MEDS_IN_STEPS}`)).toBe(true);
  expect(intro).not.toMatch(/oats|walnuts|psyllium/i);
});

// US-62 AC12: the phone layout shows the same cards.
it('on a phone too, a medication card is medicationForm', () => {
  phone = true;
  const off = { on: false, reasons: [] };
  const state: State = { sex: 'male', inputs: { ldlC: 2 }, basis: { age: 56, lipidMarker: null, weightMedTrigger: off } };
  const container = renderPanel(state);
  expect(container.querySelector('.md-row')).not.toBeNull();
  const sections = medicationForm(medicationsToInputs(medicationRows(state.medications)), {
    lipidMarker: null, weightMedTrigger: off, bmi: undefined, hasLipidInput: true, hasWeightInput: false, unitFor: () => 'si',
  });
  expectParity(container, sections);
});
