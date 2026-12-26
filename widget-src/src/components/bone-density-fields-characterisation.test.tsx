// @vitest-environment jsdom
import { useState } from 'react';
// US-79 AC29: exercise the real screening fields and compare each pick with the expected writes.
import { panelForms } from '../testing/panel-forms';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { readScreening } from '@roadmap/health-core/input-form';
import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import type { FormSection } from '@roadmap/health-core/input-form';
import { BoneDensity } from './BoneDensity';
import { InputPanel } from './InputPanel';
import type { FormSlots } from './MyHealth';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-15T12:00:00Z')); });
afterAll(() => { vi.useRealTimers(); });
afterEach(cleanup);

type Answers = Record<string, string>;
const rows = (answers: Answers): ApiScreening[] =>
  Object.entries(answers).filter(([, value]) => value !== '').map(([screeningKey, value], i) => ({ id: `s${i}`, screeningKey, value, updatedAt: '' }));

/** Bone density drawn through InputPanel's slot, as My health draws it, with HealthTool's forms. */
function BoneDensityCard({ age, sex, screenings, onScreeningChange }: {
  age: number | undefined; sex: 'male' | 'female' | undefined; screenings: ApiScreening[]; onScreeningChange: (key: string, value: string) => void;
}) {
  const forms = panelForms(age, sex, screenings);
  const section = forms.screenings.find(s => s.id === 'bone-density');
  const props = {
    children: (form: FormSlots) => <div data-card="bone-density">{section && form.screening(section)}</div>,
    inputs: { sex }, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: [], onMedicationChange: vi.fn(), screenings, onScreeningChange,
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true },
    planBasis: age === undefined ? null : { screeningAge: age }, forms,
  };
  return <InputPanel {...(props as unknown as Parameters<typeof InputPanel>[0])}/>;
}

const followup = { dexa_followup_status: '', dexa_followup_date: '' };
const clears: Record<string, Record<string, string>> = {
  dexa_screening: { dexa_last_date: '', dexa_result: '', ...followup },
  dexa_result: followup,
  dexa_followup_status: { dexa_followup_date: '' },
};

function expectedPick(key: string, value: string) {
  if (key === 'dexa_screening' && value === 'dexa_scan') return {};
  if (key === 'dexa_result' && value === 'osteoporosis') return {};
  if (key === 'dexa_followup_status' && value && !['not_organized', 'agreed_not_having'].includes(value)) return {};
  return clears[key] ?? {};
}

/** The card's HTML and select values, then the picks: each choice's options, a month picker's blank, first and last. */
function drawn(age: number | undefined, sex: 'male' | 'female' | undefined, answers: Answers): string {
  const writes: Array<{ key: string; value: string }> = [];
  const { container } = render(<BoneDensityCard age={age} sex={sex} screenings={rows(answers)} onScreeningChange={(k, v) => writes.push({ key: k, value: v })}/>);
  const card = container.querySelector('[data-card="bone-density"]')!;
  const scr = screeningsToInputs(rows(answers));
  const fields = panelForms(age, sex, rows(answers)).screenings.find(s => s.id === 'bone-density')?.groups.flatMap(g => g.fields) ?? [];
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
      const extra = expectedPick(key, value);
      const expected = Object.entries(extra).filter(([k]) => readScreening(scr, k)).map(([key, value]) => ({ key, value }));
      expect(writes, JSON.stringify({ answers, key, value })).toEqual(value === 'recorded-off-list' ? [] : [{ key, value }, ...expected]);
    }
  }
  cleanup();
  return selects.map(f => f.key).join(' ');
}

const MATRIX = {
  dexa_screening: ['', 'not_yet_started', 'dexa_scan', 'tier_1'],
  dexa_last_date: ['', '2024-06'],
  dexa_result: ['', 'normal', 'osteopenia', 'osteoporosis', 'awaiting'],
  dexa_followup_status: ['', 'not_organized', 'scheduled', 'completed'],
  dexa_followup_date: ['', '2027-03'],
};
const product = (lists: Record<string, string[]>): Answers[] =>
  Object.entries(lists).reduce<Answers[]>((acc, [key, values]) => acc.flatMap(a => values.map(v => ({ ...a, [key]: v }))), [{}]);
const name = (answers: Answers) => Object.entries(answers).filter(([, v]) => v !== '').map(([k, v]) => `${k}=${v}`).join(' ') || 'nothing';

/** A full chain, and a past follow-up date, read at the ages and sexes the matrix does not cover. */
const FULL: Answers = { dexa_screening: 'dexa_scan', dexa_last_date: '2024-06', dexa_result: 'osteoporosis', dexa_followup_status: 'completed', dexa_followup_date: '2025-02' };
const EDGES: Array<[string, number | undefined, 'male' | 'female' | undefined]> = [
  ['woman 49', 49, 'female'], ['woman 50', 50, 'female'], ['man 59', 59, 'male'], ['man 60', 60, 'male'],
  ['no sex 66', 66, undefined], ['no age woman', undefined, 'female'], ['no age man', undefined, 'male'],
];

it('US-30 AC16: every Bone density field drawn, and every write it sends, is as on main', async () => {
  const table: Record<string, string> = {};
  for (const [who, age, sex] of [['woman 66', 66, 'female'], ['man 72', 72, 'male']] as const) {
    for (const answers of product(MATRIX)) table[`${who}: ${name(answers)}`] = drawn(age, sex, answers);
  }
  for (const [who, age, sex] of EDGES) {
    for (const answers of [{}, { dexa_screening: 'dexa_scan' }, FULL]) table[`${who}: ${name(answers)}`] = drawn(age, sex, answers);
  }
  // Off-list answers further down the chain, and a past follow-up date while scheduled.
  for (const extra of [{ dexa_result: 'abnormal' }, { dexa_followup_status: 'tier_2' }, { dexa_followup_status: 'scheduled' }, { dexa_last_date: '2027-01' }] as Answers[]) {
    const answers = { ...FULL, ...extra };
    table[`woman 66 extra: ${name(answers)}`] = drawn(66, 'female', answers);
  }
  expect(Object.keys(table)).toHaveLength(2 * 4 * 2 * 5 * 4 * 2 + EDGES.length * 3 + 4);
  expect(Object.values(table).some(keys => keys.includes('dexa_screening'))).toBe(true);
});

/** The card over a record that takes each pick's writes, as HealthTool's store does. */
function Record({ start }: { start: Answers }) {
  const [answers, setAnswers] = useState(start);
  return <BoneDensityCard age={66} sex="female" screenings={rows(answers)} onScreeningChange={(k, v) => setAnswers(prev => ({ ...prev, [k]: v }))}/>;
}

it('US-30 AC16: a pick keeps the focus on its select while the questions after it change', () => {
  const { container } = render(<Record start={{ dexa_screening: 'dexa_scan', dexa_last_date: '2024-06', dexa_result: 'normal' }}/>);
  const result = container.querySelector<HTMLSelectElement>('#dexa-result')!;
  result.focus();
  const before = [...container.querySelectorAll('select')].map(s => s.id);
  fireEvent.change(result, { target: { value: 'osteoporosis' } });
  const after = [...container.querySelectorAll('select')].map(s => s.id);
  expect(after).toEqual([...before, 'dexa-followup-status']);
  expect(document.activeElement).toBe(result);
  expect(container.querySelector('#dexa-result')).toBe(result);
  expect(result.value).toBe('osteoporosis');
  // The status opens its date, and the status select stays the one focused.
  const status = container.querySelector<HTMLSelectElement>('#dexa-followup-status')!;
  status.focus();
  fireEvent.change(status, { target: { value: 'scheduled' } });
  expect([...container.querySelectorAll('select')].map(s => s.id)).toEqual([...after, 'dexa_followup_date']);
  expect(document.activeElement).toBe(status);
  expect(container.querySelector('#dexa-followup-status')).toBe(status);
});

// The read: a section unlike any the plan builds draws exactly as it is described, so the words, options, order
// and which questions show come from the descriptor, not from the component.
it('US-30 AC16: draws the questions, words, options and order the section holds', () => {
  const section: FormSection = { id: 'bone-density', title: 'Section title', intro: 'Section intro', groups: [{ id: 'dexa', title: '', notes: [], fields: [
    { kind: 'month', key: 'dexa_followup_date', label: 'Month label', value: '', when: 'future', min: '2027-01' },
    { kind: 'choice', key: 'dexa_result', label: 'Choice label', options: [{ value: 'b', label: 'B' }, { value: 'a', label: 'A', disabled: true }], value: 'a' },
  ] }] };
  const write = vi.fn(), dates = vi.fn((_scr: unknown, key: string, label: string) => <p data-month={key}>{label}</p>);
  const { container } = render(<BoneDensity screenings={[]} section={section} writeScreening={write} renderScreeningDateInput={dates}/>);
  expect(dates.mock.calls.map(c => c.slice(1))).toEqual([['dexa_followup_date', 'Month label', { futureOnly: true, min: '2027-01' }]]);
  expect([...container.querySelectorAll('.screening-group > *')].map(e => e.getAttribute('data-month') ?? e.querySelector('label')!.textContent))
    .toEqual(['dexa_followup_date', 'Choice label']);
  const select = container.querySelector<HTMLSelectElement>('#dexa-result')!;
  expect([select.value, [...select.options].map(o => [o.textContent, o.disabled])]).toEqual(['a', [['B', false], ['A', true]]]);
  fireEvent.change(select, { target: { value: 'b' } });
  expect(write.mock.calls.map(c => c.slice(1))).toEqual([['dexa_result', 'b']]);
  // A suggestion sits in the group's first question only; here that is the month picker, which places none.
  expect(container.querySelector('[data-in]')).toBeNull();
});

it.each([
  ['dexa-screening', 'not_yet_started', { dexa_screening: 'not_yet_started', dexa_last_date: '', dexa_result: '', dexa_followup_status: '', dexa_followup_date: '' }],
  ['dexa-result', 'normal', { dexa_result: 'normal', dexa_followup_status: '', dexa_followup_date: '' }],
  ['dexa-followup-status', 'not_organized', { dexa_followup_status: 'not_organized', dexa_followup_date: '' }],
  ['dexa_followup_date', '2025-03', { dexa_followup_date: '2025-03' }],
] as const)('US-79 AC29 writes the exact answers for %s', (id, value, expected) => {
  const write = vi.fn();
  const { container } = render(<BoneDensityCard age={66} sex="female" screenings={rows(FULL)} onScreeningChange={write}/>);
  const select = container.querySelector<HTMLSelectElement>('#' + id)!;
  expect([...select.options].map(o => o.value)).toContain(value);
  fireEvent.change(select, { target: { value } });
  expect(write.mock.calls).toEqual(Object.entries(expected));
});
