// @vitest-environment jsdom
// AC29 — the screening sheets draw the supplied fields and options.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { screeningForm, screeningMonths, type FormSection } from '@roadmap/health-core/input-form';
import { localDay } from '@roadmap/health-core/merge';
import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import type { HealthInputs } from '@roadmap/health-core/types';
import { InputPanel } from './InputPanel';
import type { PlanBasis } from '@roadmap/health-core/plan-basis';
import { fieldProps } from '../testing/my-health-props';


vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

afterEach(cleanup);
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));

interface State {
  sex?: 'male' | 'female';
  inputs?: Partial<HealthInputs>;
  basis: Partial<PlanBasis>;
  screenings?: Record<string, string>;
}

const screeningRows = (s: Record<string, string> = {}): ApiScreening[] =>
  Object.entries(s).map(([screeningKey, value], i) => ({ id: `s${i}`, screeningKey, value, updatedAt: '' }));
function renderPanel(state: State): HTMLElement {
  const inputs = { sex: state.sex, heightCm: 178, birthYear: 1970, birthMonth: 1, ...state.inputs };
  const props = {

    inputs, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: [], onMedicationChange: vi.fn(),
    screenings: screeningRows(state.screenings), onScreeningChange: vi.fn(),
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true }, planBasis: { screeningAge: state.basis.age, ...state.basis },
  };
  return render(<InputPanel {...(fieldProps(props) as unknown as Parameters<typeof InputPanel>[0])} />).container;
}

/** The web's select id for a field key. */
const selectId = (key: string) => ({
  endometrial_abnormal_bleeding: 'endometrial-bleeding',
}[key] ?? key.replace(/_/g, '-'));
const texts = (root: Element, selector: string) => [...root.querySelectorAll(selector)].map(el => el.textContent);

/** The web card for each described section matches it: title, intro, notes, labels, hints, options, values. */
function expectParity(container: HTMLElement, sections: FormSection[]) {
  for (const section of sections) {
    const card = container.querySelector(`[data-section="${section.id}"]`);
    expect(card?.querySelectorAll('.screening-group')).toHaveLength(section.groups.length);
    expect(texts(card!, '.screening-notice, .screening-age-message').map(t => t!.trim())).toEqual(section.groups.flatMap(g => g.notes));
    const fields = section.groups.flatMap(g => g.fields);
    // A dose select sits beside its drug under the drug's one label.
    expect(texts(card!, 'label')).toEqual(fields.filter(f => !('key' in f && f.key.endsWith('_dose'))).map(f => f.label));
    expect(texts(card!, '.field-hint')).toEqual(fields.flatMap(f => ('hint' in f && f.hint ? [f.hint] : [])));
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

// US-77 AC7, AC48 and US-79 AC29. Keep the expectation independent of the panel fixture.
function recordSections(age: number, sex: State['sex'], answers: Record<string, string>) {
  const sections = screeningForm(age, sex, screeningsToInputs(screeningRows(answers)), 'record');
  for (const group of sections.flatMap(section => section.groups)) {
    if (group.id !== 'prostate') continue;
    if (age >= 70 && age < 80) group.notes = [];
    for (const field of group.fields) if (field.kind === 'measurement') field.hint = undefined;
  }
  return sections;
}

describe('US-25 AC8, US-06 — the web screening cards match the record form', () => {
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
    ['US-07 AC1g: man of 86, colorectal result awaited', 86, 'male', { colorectal_method: 'fit_annual', colorectal_last_date: '2025-03', colorectal_result: 'awaiting' }],
    ['US-07 AC1g: woman of 66, cervical "Not yet started"', 66, 'female', { cervical_method: 'not_yet_started' }],
    ['man of 55 who will screen', 55, 'male', { prostate_discussion: 'will_screen' }],
    ['man of 72, DEXA osteoporosis', 72, 'male', {
      dexa_screening: 'dexa_scan', dexa_last_date: '2024-06', dexa_result: 'osteoporosis', dexa_followup_status: 'completed',
    }],
  ];
  it.each(cases)('%s', (_name, age, sex, screenings) => {
    const container = renderPanel({ sex, basis: { age }, screenings });
    const sections = recordSections(age, sex, screenings);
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

  it.each([['colorectal', 76, 'fit_annual'], ['cervical', 66, 'hpv_every_5yr']] as const)('US-07 AC1g: %s at %i: the web asks the result for a stored answer, and nothing without one', (id, age, method) => {
    const draw = (screenings: Record<string, string>) => renderPanel({ sex: 'female', basis: { age }, screenings });
    for (const result of ['awaiting', 'normal']) {
      const select = draw({ [`${id}_method`]: method, [`${id}_last_date`]: '2025-03', [`${id}_result`]: result }).querySelector<HTMLSelectElement>(`#${id}-result`);
      expect(select?.value).toBe(result);
      cleanup();
    }
    expect(draw({}).querySelector(`#${id}-method`)).toBeNull();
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
    expectParity(renderPanel({ basis: { age: 86 }, screenings: lung }), recordSections(86, undefined, lung));
    cleanup();
    expect(renderPanel({ basis: { age: 85 } }).querySelector('.screening-group')).toBeTruthy();
    cleanup();
    expect(renderPanel({ basis: { age: 86 } }).querySelector('.screening-group')).toBeNull();
  });
});
