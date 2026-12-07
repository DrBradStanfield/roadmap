// @vitest-environment jsdom
/**
 * US-30 AC17 (characterisation, written on main's code before the change): Cancer screening's questions as the
 * web draws them, through InputPanel with the forms HealthTool builds (health-core planForms), so the real month
 * pickers and the PSA row are in. The clock is frozen: the month lists depend on today. Every age where a group or
 * its questions open or close, by sex and with no sex, with no answers and with every chain answered; each group's
 * answer chain (each answer, an off-list answer, a later answer left without the one before it); the notes with a
 * suggestion covering them; the PSA row with and without a value and a saved PSA. For each it pins the card's
 * whole HTML (titles, notes, labels, options, values, order, ids, wrappers and where a suggestion sits), every
 * select's value, and the writes each control sends: each option of a choice, a month picker's blank, first and
 * last month, and a pack-years number and its clear. One file snapshot, by hash per state.
 */
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { screeningsToInputs, type ApiMeasurement, type ApiScreening } from '@roadmap/health-core/mappings';
import { planForms } from '@roadmap/health-core/plan-forms';
import { SCREENING_RULES } from '@roadmap/health-core/screening-rules';
import type { FormSection } from '@roadmap/health-core/input-form';
import { useState } from 'react';
import { InputPanel } from './InputPanel';
import type { FormSlots, Placement } from './MyHealth';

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

/** Suggestions placed in every group, so their place is pinned; `covered`: a suggestion's text covers each note. */
const placeOf = (covered: boolean): Placement => ({ on: () => null, in: (id: string) => <i data-in={id}/>, noteShown: () => !covered });

/** `section`: forms holding this Cancer screening section in place of the one planForms builds. */
interface Extra { covered?: boolean; psa?: number; history?: ApiMeasurement[]; section?: FormSection }

/** Cancer screening drawn through InputPanel's slot, as My health draws it, with HealthTool's forms. */
function CancerCard({ age, sex, screenings, onScreeningChange, extra = {} }: {
  age: number | undefined; sex: Sex; screenings: ApiScreening[]; onScreeningChange: (key: string, value: string) => void; extra?: Extra;
}) {
  const planBasis = age === undefined ? null : { screeningAge: age };
  const built = planForms({ hasLipidInput: false, hasWeightInput: false, medications: {}, screenings: screeningsToInputs(screenings), planBasis, sex, unitFor: () => 'si' });
  const forms = extra.section ? { ...built, screenings: [extra.section] } : built;
  const place = placeOf(extra.covered ?? false);
  const props = {
    children: (form: FormSlots) => <div data-card="cancer-screening">{form.screening(place)}</div>,
    inputs: { sex, psa: extra.psa }, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: extra.history ?? [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: [], onMedicationChange: vi.fn(), screenings, onScreeningChange,
    psaDate: null, onPsaDateChange: vi.fn(), onPsaCommit: vi.fn(),
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true },
    planBasis, forms, grading: {},
  };
  return <InputPanel {...(props as unknown as Parameters<typeof InputPanel>[0])}/>;
}

/** The card's HTML and select values, then the picks: each choice's options, a month picker's blank, first and
 *  last, and pack-years typed then cleared. */
function drawn(age: number | undefined, sex: Sex, answers: Answers, extra?: Extra): string {
  const writes: string[] = [];
  const { container } = render(<CancerCard age={age} sex={sex} screenings={rows(answers)} extra={extra} onScreeningChange={(k, v) => writes.push(`${k}=${v}`)}/>);
  const card = container.querySelector('[data-card="cancer-screening"]')!;
  const html = [card.innerHTML, ...[...card.querySelectorAll('select')].map(s => `${s.id}=${s.value}`)].join('\n');
  for (const select of card.querySelectorAll('select')) {
    const options = [...select.options];
    const picked = select.classList.contains('month-select') ? [options[0], options[1], options[options.length - 1]] : options;
    for (const option of picked) {
      writes.push(`pick ${select.id} ${option.value}`);
      fireEvent.change(select, { target: { value: option.value } });
    }
  }
  const packYears = card.querySelector<HTMLInputElement>('#lung-pack-years');
  if (packYears) for (const value of ['25', '']) {
    writes.push(`type lung-pack-years ${value}`);
    fireEvent.change(packYears, { target: { value } });
  }
  cleanup();
  return createHash('sha256').update(`${html}\n${writes.join('\n')}`).digest('hex').slice(0, 16);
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
  // A suggestion covering each by-age note (breast and prostate hide theirs; the fixed notes stay).
  for (const [age, sex] of [[42, 'female'], [50, 'female'], [60, 'female'], [70, 'female'], [40, 'male'], [46, 'male'], [55, 'male'], [80, 'male']] as const) {
    for (const answers of [{}, EVERY]) table[`covered ${sex} ${age}: ${answers === EVERY ? 'every answer' : 'nothing'}`] = drawn(age, sex, answers, { covered: true });
  }
  // The PSA row: a typed value, one over a saved PSA that day, and a saved PSA from before.
  for (const [label, extra] of [['typed', { psa: 2.1 }], ['typed over today\'s', { psa: 2.1, history: [psaRow(PSA_DAY, 1.4)] }],
    ['saved before', { history: [psaRow(PSA_OLD, 3.2)] }], ['saved today, none typed', { history: [psaRow(PSA_DAY, 1.4)] }]] as Array<[string, Extra]>) {
    table[`psa ${label}`] = drawn(55, 'male', { prostate_discussion: 'will_screen' }, extra);
  }
  table['no age'] = drawn(undefined, 'male', EVERY);
  expect(Object.keys(table)).toHaveLength(909);
  await expect(JSON.stringify(table, null, 1)).toMatchFileSnapshot('./__snapshots__/screening-fields.json');
});

/** One state in full, readable, so a reviewer sees what the hashes stand for. */
it('US-30 AC17: every chain drawn in full, as on main', async () => {
  const { container } = render(<CancerCard age={50} sex="female" screenings={rows(EVERY)} onScreeningChange={vi.fn()}/>);
  const card = container.querySelector('[data-card="cancer-screening"]')!;
  const html = [card.innerHTML, ...[...card.querySelectorAll('select')].map(s => `<!-- ${s.id}=${s.value} -->`)].join('\n');
  await expect(html.replace(/></g, '>\n<')).toMatchFileSnapshot('./__snapshots__/screening-fields-full.html');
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
  expect(card.querySelector('.health-section-desc')!.textContent).toBe('Section intro');
  expect([...card.querySelectorAll('.screening-group')].map(g => [...g.children].map(e => e.querySelector('label')?.textContent ?? e.textContent)))
    .toEqual([['Group one', '', 'Note shown', 'Number label', 'Month label', 'Choice label'], ['Group two', '', 'Instead of questions']]);
  const box = card.querySelector<HTMLInputElement>('#lung-pack-years')!;
  expect([box.value, box.min, box.max, box.closest('.health-field')!.querySelector('.field-hint')!.textContent]).toEqual(['7', '1', '9', 'Number hint']);
  // The month picker lists from the descriptor's min, in the future.
  const month = card.querySelector<HTMLSelectElement>('#lung_followup_date')!;
  expect([...month.options].slice(1, 2).map(o => o.value)).toEqual(['2027-01']);
  const select = card.querySelector<HTMLSelectElement>('#lung-result')!;
  expect([select.value, [...select.options].map(o => [o.textContent, o.disabled])]).toEqual(['a', [['B', false], ['A', true]]]);
  fireEvent.change(select, { target: { value: 'b' } });
  expect(writes).toEqual(['lung_result=b']);
});
