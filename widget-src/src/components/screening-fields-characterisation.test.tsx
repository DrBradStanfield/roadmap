// @vitest-environment jsdom
// US-79 AC29: exercise the real screening fields and compare each pick with the expected writes.
import { panelForms } from '../testing/panel-forms';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { readScreening } from '@roadmap/health-core/input-form';
import { screeningsToInputs, type ApiMeasurement, type ApiScreening } from '@roadmap/health-core/mappings';
import { SCREENING_RULES } from '@roadmap/health-core/screening-rules';
import type { FormSection } from '@roadmap/health-core/input-form';
import { useState } from 'react';
import { InputPanel } from './InputPanel';
import type { FormSlots } from './MyHealth';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));

// Local noon: the PSA row's date is today's local day, so the same instant everywhere would draw another day east of UTC.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 10, 15, 12)); });
afterAll(() => { vi.useRealTimers(); });
afterEach(cleanup);

type Answers = Record<string, string>;
type Sex = 'male' | 'female' | undefined;
const rows = (answers: Answers): ApiScreening[] =>
  Object.entries(answers).filter(([, value]) => value !== '').map(([screeningKey, value], i) => ({ id: `s${i}`, screeningKey, value, updatedAt: '' }));

/** `section`: forms holding this Cancer screening section in place of the one the record builds. */
interface Extra { psa?: number; history?: ApiMeasurement[]; section?: FormSection }

/** Cancer screening drawn through InputPanel's slot, as My health draws it, with HealthTool's forms. */
function CancerCard({ age, sex, screenings, onScreeningChange, extra = {} }: {
  age: number | undefined; sex: Sex; screenings: ApiScreening[]; onScreeningChange: (key: string, value: string) => void; extra?: Extra;
}) {
  const planBasis = age === undefined ? null : { screeningAge: age };
  const built = panelForms(age, sex, screenings);
  const forms = extra.section ? { ...built, screenings: [extra.section] } : built;
  const section = forms.screenings.find(s => s.id === 'cancer-screening');
  const props = {
    children: (form: FormSlots) => <div data-card="cancer-screening">{section && form.screening(section)}</div>,
    inputs: { sex, psa: extra.psa }, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: extra.history ?? [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: [], onMedicationChange: vi.fn(), screenings, onScreeningChange,
    psaDate: null, onPsaDateChange: vi.fn(), onPsaCommit: vi.fn(),
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true },
    planBasis, forms,
  };
  return <InputPanel {...(props as unknown as Parameters<typeof InputPanel>[0])}/>;
}

const interval = { colorectal_followup_interval_years: '' };
const colon = { colorectal_followup_status: '', colorectal_followup_date: '', ...interval };
const lung = { lung_last_date: '', lung_result: '', lung_followup_status: '', lung_followup_date: '' };
const clears: Record<string, Record<string, string>> = {
  colorectal_method: { colorectal_last_date: '', colorectal_result: '', ...colon },
  colorectal_result: colon,
  colorectal_followup_status: { colorectal_followup_date: '', ...interval },
  breast_frequency: { breast_last_date: '', breast_result: '', breast_followup_status: '', breast_followup_date: '' },
  breast_result: { breast_followup_status: '', breast_followup_date: '' },
  breast_followup_status: { breast_followup_date: '' },
  cervical_method: { cervical_last_date: '', cervical_result: '', cervical_followup_status: '', cervical_followup_date: '' },
  cervical_result: { cervical_followup_status: '', cervical_followup_date: '' },
  cervical_followup_status: { cervical_followup_date: '' },
  lung_smoking_history: { lung_pack_years: '', lung_screening: '', ...lung },
  lung_screening: lung,
  lung_result: { lung_followup_status: '', lung_followup_date: '' },
  lung_followup_status: { lung_followup_date: '' },
};

function expectedPick(key: string, value: string, answers: Answers) {
  if (!value || value === 'not_yet_started' || value === 'never_smoked' || value === 'not_organized' || value === 'agreed_not_having') return clears[key] ?? {};
  if (key.endsWith('_result') && value !== 'abnormal') return clears[key];
  if (key === 'colorectal_method' && answers[key] !== value) return interval;
  if (key === 'colorectal_followup_status' && (value !== 'completed' || answers[key] !== value)) return interval;
  return {};
}

/** The card's HTML and select values, then the picks: each choice's options, a month picker's blank, first and
 *  last, and pack-years typed then cleared. */
function drawn(age: number | undefined, sex: Sex, answers: Answers, extra?: Extra): string {
  const writes: Array<{ key: string; value: string }> = [];
  const { container } = render(<CancerCard age={age} sex={sex} screenings={rows(answers)} extra={extra} onScreeningChange={(k, v) => writes.push({ key: k, value: v })}/>);
  const card = container.querySelector('[data-card="cancer-screening"]')!;
  const scr = screeningsToInputs(rows(answers));
  const fields = panelForms(age, sex, rows(answers)).screenings.find(s => s.id === 'cancer-screening')?.groups.flatMap(g => g.fields) ?? [];
  const selects = fields.filter(field => field.kind === 'month' || field.kind === 'choice');
  expect(card.querySelectorAll('select')).toHaveLength(selects.length);
  let index = 0;
  for (const select of card.querySelectorAll('select')) {
    const field = selects[index++];
    expect(select.labels?.[0].textContent).toBe(field.label);
    const options = [...select.options];
    const picked = select.classList.contains('month-select') ? [options[0], options[1], options[options.length - 1]] : options;
    for (const option of picked) {
      writes.length = 0;
      fireEvent.change(select, { target: { value: option.value } });
      const value = option.value;
      const key = field.key;
      const extra = expectedPick(key, value, answers);
      const expected = Object.entries(extra).filter(([k]) => readScreening(scr, k)).map(([key, value]) => ({ key, value }));
      // The earlier follow-up in this fixture reopens the chain, including a blank interval. An earlier booking reads as blank instead (US-07 AC1j (xi)).
      if (key === 'colorectal_result' && value === 'abnormal' && answers.colorectal_followup_date === '2023-01'
        && !(answers.colorectal_result === 'abnormal' && answers.colorectal_followup_status === 'scheduled')) {
        expected.push({ key: 'colorectal_followup_status', value: '' }, { key: 'colorectal_followup_date', value: '' },
          { key: 'colorectal_followup_interval_years', value: '' });
      }
      // A new follow-up answer blanks a month an earlier one left (US-07 AC1j).
      if (/^(breast|cervical|lung)_followup_status$/.test(key) && /^(scheduled|completed)$/.test(value) && !/^(scheduled|completed)$/.test(readScreening(scr, key))) expected.push({ key: key.replace('_status', '_date'), value: '' });
      expect(writes, JSON.stringify({ answers, key, value })).toEqual(value === 'recorded-off-list' ? [] : [{ key, value }, ...expected]);
    }
  }
  const packYears = card.querySelector<HTMLInputElement>('#lung-pack-years');
  if (packYears) for (const value of ['25', '']) {
    writes.length = 0;
    const changed = packYears.value !== value;
    fireEvent.change(packYears, { target: { value } });
    fireEvent.blur(packYears);
    expect(writes).toEqual(changed ? [{ key: 'lung_pack_years', value }] : []);
  }
  cleanup();
  return selects.map(f => f.key).join(' ');
}

const OFF_LIST = 'tier_9';
const choices = (id: string) => ['', ...SCREENING_RULES.find(r => r.id === id)!.choice.options.map(o => o.value), OFF_LIST];
/** Each list's values in turn, every later answer blank once one is blank. */
const chain = (lists: Array<[string, string[]]>): Answers[] => {
  if (!lists.length) return [{}];
  const [[key, values], ...rest] = lists;
  return values.flatMap(v => (v === '' ? [{ [key]: '' }] : chain(rest).map(a => ({ [key]: v, ...a }))));
};
const name = (answers: Answers) => Object.entries(answers).filter(([, v]) => v !== '').map(([k, v]) => `${k}=${v}`).join(' ') || 'nothing';

const RESULTS = ['', 'normal', 'abnormal', 'awaiting', OFF_LIST];
const STATUSES = ['', 'not_organized', 'scheduled', 'completed', OFF_LIST];
/** A result chain after a last screening: result, follow-up status, its date, then (colorectal) the repeat time. */
const resultChain = (type: string, dates: string[], interval?: string[]): Array<[string, string[]]> => [
  [`${type}_last_date`, ['', '2024-06']], [`${type}_result`, RESULTS], [`${type}_followup_status`, STATUSES],
  [`${type}_followup_date`, dates], ...(interval ? [[`${type}_followup_interval_years`, interval] as [string, string[]]] : []),
];

/** Every chain answered as deep as it goes. */
const EVERY: Answers = {
  colorectal_method: 'colonoscopy_10yr', colorectal_last_date: '2024-06', colorectal_result: 'abnormal',
  colorectal_followup_status: 'completed', colorectal_followup_date: '2025-02', colorectal_followup_interval_years: '5',
  breast_frequency: 'annual', breast_last_date: '2024-06', breast_result: 'abnormal', breast_followup_status: 'scheduled', breast_followup_date: '2027-03',
  cervical_method: 'hpv_every_5yr', cervical_last_date: '2024-06', cervical_result: 'abnormal', cervical_followup_status: 'completed', cervical_followup_date: '2025-02',
  lung_smoking_history: 'former_smoker', lung_pack_years: '30', lung_screening: 'annual_ldct', lung_last_date: '2024-06',
  lung_result: 'abnormal', lung_followup_status: 'scheduled', lung_followup_date: '2027-03',
  prostate_discussion: 'will_screen', endometrial_discussion: 'discussed', endometrial_abnormal_bleeding: 'yes_reported',
};
const AGES = [24, 25, 34, 35, 39, 40, 44, 45, 49, 50, 54, 55, 64, 65, 66, 74, 75, 76, 79, 80, 81, 85, 86];
const SEXES: Sex[] = ['female', 'male', undefined];

/** Each group's answer chain, at an age and sex where the group asks it. */
const CHAINS: Array<[string, number, Sex, Answers[]]> = [
  ['colorectal', 50, 'male', [
    ...['fit_annual', 'colonoscopy_10yr'].flatMap(method => chain([['colorectal_method', [method]],
      ...resultChain('colorectal', ['', '2023-01', '2025-02', '2027-03'], ['', '3', '10', '12'])])),
    ...choices('colorectal').flatMap(method => [{ colorectal_method: method }, { ...pick(EVERY, 'colorectal'), colorectal_method: method }]),
  ]],
  ['breast', 50, 'female', [
    ...['annual', 'biennial'].flatMap(f => chain([['breast_frequency', [f]], ...resultChain('breast', ['', '2025-02', '2027-03'])])),
    ...choices('breast').flatMap(f => [{ breast_frequency: f }, { ...pick(EVERY, 'breast'), breast_frequency: f }]),
  ]],
  ['cervical', 40, 'female', [
    ...chain([['cervical_method', ['hpv_every_5yr']], ...resultChain('cervical', ['', '2025-02', '2027-03'])]),
    ...choices('cervical').flatMap(m => [{ cervical_method: m }, { ...pick(EVERY, 'cervical'), cervical_method: m }]),
  ]],
  ['lung', 60, 'male', [
    ...['', 'never_smoked', 'former_smoker', 'current_smoker', OFF_LIST].flatMap(s => ['', '10', '20', '30', '250'].map(p => ({ lung_smoking_history: s, lung_pack_years: p }))),
    ...chain([['lung_smoking_history', ['former_smoker']], ['lung_pack_years', ['30']], ['lung_screening', ['annual_ldct']],
      ['lung_last_date', ['', '2024-06']], ['lung_result', RESULTS], ['lung_followup_status', STATUSES], ['lung_followup_date', ['', '2025-02', '2027-03']]]),
    ...['', 'never_smoked', 'current_smoker'].flatMap(s => ['', '10'].flatMap(p => choices('lung').map(l => ({ lung_smoking_history: s, lung_pack_years: p, lung_screening: l })))),
    // Lung's "data present, so ask" branches (US-07 AC1f): the LDCT question below 20 pack-years from a date or result alone.
    { lung_smoking_history: 'former_smoker', lung_pack_years: '15', lung_last_date: '2024-06' },
    { lung_smoking_history: 'former_smoker', lung_pack_years: '15', lung_result: 'normal' },
  ]],
  ['prostate', 50, 'male', choices('prostate').map(d => ({ prostate_discussion: d }))],
  ['endometrial', 50, 'female', choices('endometrial').flatMap(d => ['', 'no', 'yes_reported', 'yes_need_to_report', OFF_LIST]
    .map(b => ({ endometrial_discussion: d, endometrial_abnormal_bleeding: b })))],
];
function pick(answers: Answers, type: string): Answers {
  return Object.fromEntries(Object.entries(answers).filter(([k]) => k.startsWith(`${type}_`)));
}

/** Later answers held without the ones before them, and other answers off the form's path. */
const ODD: Array<[string, number, Sex, Answers]> = [
  ['result, no date', 50, 'male', { colorectal_method: 'fit_annual', colorectal_result: 'abnormal' }],
  ['follow-up date, no status', 50, 'male', { colorectal_method: 'fit_annual', colorectal_last_date: '2024-06', colorectal_result: 'abnormal', colorectal_followup_date: '2025-02' }],
  ['follow-up status, normal result', 50, 'female', { breast_frequency: 'annual', breast_last_date: '2024-06', breast_result: 'normal', breast_followup_status: 'scheduled' }],
  ['repeat time while scheduled', 50, 'male', { ...pick(EVERY, 'colorectal'), colorectal_followup_status: 'scheduled' }],
  ['date, no method', 50, 'male', { colorectal_last_date: '2024-06', colorectal_result: 'abnormal' }],
  ['lung 81, nothing', 81, 'male', {}],
  ['lung 81, not yet started', 81, 'male', { lung_screening: 'not_yet_started' }],
  ['lung 82, abnormal result, no LDCT answer', 82, 'male', { lung_smoking_history: 'former_smoker', lung_pack_years: '15', lung_result: 'abnormal' }],
  ['lung 86, every lung answer', 86, 'male', pick(EVERY, 'lung')],
  ['lung 81, normal result only', 81, 'female', { lung_result: 'normal' }],
];

const PSA_DAY = '2026-11-15T09:00:00Z', PSA_OLD = '2025-03-01T09:00:00Z';
const psaRow = (recordedAt: string, value: number): ApiMeasurement => ({ id: `p${value}`, metricType: 'psa', value, recordedAt, createdAt: recordedAt });

it('US-30 AC17: every Cancer screening field drawn, and every write it sends, is as on main', async () => {
  const table: Record<string, string> = {};
  for (const sex of SEXES) for (const age of AGES) for (const answers of [{}, EVERY]) {
    table[`${sex ?? 'no sex'} ${age}: ${answers === EVERY ? 'every answer' : 'nothing'}`] = drawn(age, sex, answers);
  }
  for (const [group, age, sex, states] of CHAINS) for (const answers of states) table[`${group} ${sex} ${age}: ${name(answers)}`] = drawn(age, sex, answers);
  for (const [label, age, sex, answers] of ODD) table[`odd ${label}`] = drawn(age, sex, answers);
  // The PSA row: a typed value, one over a saved PSA that day, and a saved PSA from before.
  for (const [label, extra] of [['typed', { psa: 2.1 }], ['typed over today\'s', { psa: 2.1, history: [psaRow(PSA_DAY, 1.4)] }],
    ['saved before', { history: [psaRow(PSA_OLD, 3.2)] }], ['saved today, none typed', { history: [psaRow(PSA_DAY, 1.4)] }]] as Array<[string, Extra]>) {
    table[`psa ${label}`] = drawn(55, 'male', { prostate_discussion: 'will_screen' }, extra);
  }
  table['no age'] = drawn(undefined, 'male', EVERY);
  expect(Object.keys(table)).toHaveLength(893);
  expect(Object.values(table).some(keys => keys.includes('colorectal_method'))).toBe(true);
});

/** The card over a record that takes each pick's writes, as HealthTool's store does. */
function RecordedCard({ start }: { start: Answers }) {
  const [answers, setAnswers] = useState(start);
  return <CancerCard age={50} sex="male" screenings={rows(answers)} onScreeningChange={(k, v) => setAnswers(prev => ({ ...prev, [k]: v }))}/>;
}

it('US-30 AC17: a pick keeps the focus on its select while the questions after it change', () => {
  const { container } = render(<RecordedCard start={{ colorectal_method: 'fit_annual', colorectal_last_date: '2024-06', colorectal_result: 'normal' }}/>);
  const ids = () => [...container.querySelector('.screening-group')!.querySelectorAll('select')].map(s => s.id);
  const result = container.querySelector<HTMLSelectElement>('#colorectal-result')!;
  result.focus();
  const before = ids();
  fireEvent.change(result, { target: { value: 'abnormal' } });
  expect(ids()).toEqual([...before, 'colorectal-followup-status']);
  expect(document.activeElement).toBe(result);
  expect(container.querySelector('#colorectal-result')).toBe(result);
  // The method closes the chain after it, and stays the one focused.
  const method = container.querySelector<HTMLSelectElement>('#colorectal-method')!;
  method.focus();
  fireEvent.change(method, { target: { value: 'not_yet_started' } });
  expect(ids()).toEqual(['colorectal-method']);
  expect(document.activeElement).toBe(method);
  expect(container.querySelector('#colorectal-method')).toBe(method);
});

// The read: a section unlike any the plan builds draws exactly as it is described, so the groups, their titles and
// notes, the words, options, order and which questions show come from the descriptor, not from the component.
it('US-30 AC17: draws the groups, notes, questions, words, options and order the section holds', () => {
  const section: FormSection = { id: 'cancer-screening', title: 'Section title', intro: 'Section intro', groups: [
    { id: 'lung', title: 'Group one', notes: ['Note shown'], fields: [
      { kind: 'number', key: 'lung_pack_years', label: 'Number label', hint: 'Number hint', value: '7', min: 1, max: 9 },
      { kind: 'month', key: 'lung_followup_date', label: 'Month label', value: '', when: 'future', min: '2027-01' },
      { kind: 'choice', key: 'lung_result', label: 'Choice label', options: [{ value: 'b', label: 'B' }, { value: 'a', label: 'A', disabled: true }], value: 'a' },
    ] },
    { id: 'colorectal', title: 'Group two', notes: ['Instead of questions'], fields: [] },
  ] };
  const writes: string[] = [];
  const { container } = render(<CancerCard age={50} sex="male" screenings={[]} extra={{ section }} onScreeningChange={(k, v) => writes.push(`${k}=${v}`)}/>);
  const card = container.querySelector('[data-card="cancer-screening"]')!;
  expect([...card.querySelectorAll('.screening-group')].map(g => [...g.children].map(e => e.querySelector('label')?.textContent ?? e.textContent)))
    .toEqual([['Note shown', 'Number label', 'Month label', 'Choice label'], ['Instead of questions']]);
  const box = card.querySelector<HTMLInputElement>('#lung-pack-years')!;
  expect([box.value, box.closest('.health-field')!.querySelector('.field-hint')!.textContent]).toEqual(['7', 'Number hint']);
  fireEvent.change(box, { target: { value: '9.5' } });
  expect(box.getAttribute('aria-invalid')).toBe('true');
  // The month picker lists from the descriptor's min, in the future.
  const month = card.querySelector<HTMLSelectElement>('#lung_followup_date')!;
  expect([...month.options].slice(1, 2).map(o => o.value)).toEqual(['2027-01']);
  const select = card.querySelector<HTMLSelectElement>('#lung-result')!;
  expect([select.value, [...select.options].map(o => [o.textContent, o.disabled])]).toEqual(['a', [['B', false], ['A', true]]]);
  fireEvent.change(select, { target: { value: 'b' } });
  expect(writes).toEqual(['lung_result=b']);
});

it.each([
  ['colorectal-method', 'fit_annual', { colorectal_method: 'fit_annual', colorectal_followup_interval_years: '' }],
  ['colorectal-result', 'normal', { colorectal_result: 'normal', colorectal_followup_status: '', colorectal_followup_date: '', colorectal_followup_interval_years: '' }],
  ['breast-result', 'normal', { breast_result: 'normal', breast_followup_status: '', breast_followup_date: '' }],
  ['cervical-result', 'normal', { cervical_result: 'normal', cervical_followup_status: '', cervical_followup_date: '' }],
  ['lung-smoking-history', 'never_smoked', { lung_smoking_history: 'never_smoked', lung_pack_years: '', lung_screening: '', lung_last_date: '', lung_result: '', lung_followup_status: '', lung_followup_date: '' }],
  ['endometrial-bleeding', 'no', { endometrial_abnormal_bleeding: 'no' }],
  ['prostate-discussion', 'not_yet', { prostate_discussion: 'not_yet' }],
] as const)('US-79 AC29 writes the exact answers for %s', (id, value, expected) => {
  const write = vi.fn();
  const { container } = render(<CancerCard age={55} sex={id.startsWith('prostate') ? 'male' : 'female'} screenings={rows(EVERY)} onScreeningChange={write}/>);
  const select = container.querySelector<HTMLSelectElement>('#' + id)!;
  expect([...select.options].map(o => o.value)).toContain(value);
  fireEvent.change(select, { target: { value } });
  expect(write.mock.calls).toEqual(Object.entries(expected));
});
